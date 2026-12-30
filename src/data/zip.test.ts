import assert from 'node:assert/strict'
import { crc32 as nodeCrc32, deflateRawSync } from 'node:zlib'
import test from 'node:test'
import { isZip, MAX_ZIP_BYTES, readZip } from './zip.ts'

const LIMITS = { fileBytes: 60000, files: 20 }
const encode = (text: string) => new Uint8Array(new TextEncoder().encode(text))

interface Part {
  path: string
  data: Uint8Array
  /** Changes to what the zip says of the file, to make it lie. */
  packed?: Uint8Array
  method?: number
  flags?: number
  size?: number
  crc?: number
  localPath?: string
}

/** A zip written by hand, so that a test can make each of its fields wrong. */
function zip(parts: Part[], comment = ''): Uint8Array {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const part of parts) {
    const method = part.method ?? 8
    const packed = Buffer.from(part.packed ?? (method === 8 ? deflateRawSync(part.data) : part.data))
    const path = Buffer.from(part.path)
    const localPath = Buffer.from(part.localPath ?? part.path)
    const about = Buffer.alloc(20)
    about.writeUInt16LE(part.flags ?? 0, 0)
    about.writeUInt16LE(method, 2)
    about.writeUInt32LE(part.crc ?? nodeCrc32(part.data), 8)
    about.writeUInt32LE(packed.length, 12)
    about.writeUInt32LE(part.size ?? part.data.length, 16)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    about.copy(head, 6)
    head.writeUInt16LE(localPath.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 6)
    about.copy(entry, 8)
    entry.writeUInt16LE(path.length, 28)
    entry.writeUInt32LE(offset, 42)
    local.push(head, localPath, packed)
    central.push(entry, path)
    offset += head.length + localPath.length + packed.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(parts.length, 8)
  end.writeUInt16LE(parts.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(Buffer.byteLength(comment), 20)
  return new Uint8Array(Buffer.concat([...local, directory, end, Buffer.from(comment)]))
}

const preset = (name: string, text = `{"name":"${name}"}`): Part => ({ path: `${name}.eq.preset.suhina`, data: encode(text) })
async function refused(bytes: Uint8Array, message: RegExp) {
  const read = await readZip(bytes, LIMITS)
  assert.equal(read.ok, false)
  if (!read.ok) assert.match(read.message, message)
}

test('presets come out of folders, packed or not, and other files are named', async () => {
  const bytes = zip([
    { path: 'My presets/', data: encode(''), method: 0 },
    preset('One'),
    { ...preset('Two'), path: 'My presets/Two.eq.preset.suhina', method: 0 },
    { path: 'three.JSON', data: encode('{}') },
    { path: 'My presets/readme.txt', data: encode('hello') },
    { path: 'inner.zip', data: zip([preset('Hidden')]) },
    { path: '__MACOSX/My presets/._Two.eq.preset.suhina', data: encode('x') },
    { path: 'My presets/.DS_Store', data: encode('x') },
  ], 'made by a test')
  assert.equal(isZip(bytes), true)
  const read = await readZip(bytes, LIMITS)
  assert.ok(read.ok)
  assert.deepEqual(read.files.map(file => file.name), ['One.eq.preset.suhina', 'Two.eq.preset.suhina', 'three.JSON'])
  assert.deepEqual(read.files.map(file => new TextDecoder().decode(file.bytes!)), ['{"name":"One"}', '{"name":"Two"}', '{}'])
  assert.deepEqual(read.skipped, ['readme.txt', 'inner.zip'])
})

test('a path out of the folder gives only its last part', async () => {
  const read = await readZip(zip([
    { path: '../../../etc/One.eq.preset.suhina', data: encode('{}') },
    { path: 'C:\\Windows\\notes.txt', data: encode('x') },
  ]), LIMITS)
  assert.ok(read.ok)
  assert.equal(read.files[0]!.name, 'One.eq.preset.suhina')
  assert.deepEqual(read.skipped, ['notes.txt'])
})

test('a zip bomb is stopped at the limit, whatever size it claims', async () => {
  // 100 MB of zeros pack into about 100 KB.
  const bomb = deflateRawSync(Buffer.alloc(100 * 1024 * 1024))
  for (const size of [100, 60000, 100 * 1024 * 1024]) {
    let given = 0
    const Original = globalThis.DecompressionStream
    // Counts what the unpacker gives out, to show that it stops and does not only hide the rest.
    globalThis.DecompressionStream = class {
      readable: ReadableStream<Uint8Array>
      writable: WritableStream<BufferSource>
      constructor(format: CompressionFormat) {
        const inner = new Original(format)
        this.writable = inner.writable
        this.readable = inner.readable.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            given += chunk.length
            controller.enqueue(chunk)
          },
        }))
      }
    } as unknown as typeof DecompressionStream
    try {
      const read = await readZip(zip([{ ...preset('Bomb'), packed: bomb, size }, preset('Good')]), LIMITS)
      assert.ok(read.ok)
      assert.deepEqual(read.files.map(file => file.bytes === null), [true, false])
    } finally {
      globalThis.DecompressionStream = Original
    }
    assert.ok(given < 3 * 1024 * 1024, `unpacked ${given} bytes`)
  }
})

test('a file of exactly the largest size is taken, one byte more is not', async () => {
  const read = await readZip(zip([preset('Most', 'a'.repeat(60000)), preset('More', 'a'.repeat(60001)),
    { ...preset('Plain', 'a'.repeat(60001)), method: 0 }]), LIMITS)
  assert.ok(read.ok)
  assert.deepEqual(read.files.map(file => file.bytes?.length ?? null), [60000, null, null])
})

test('a zip that lies about itself or is cut short is refused', async () => {
  const good = zip([preset('One'), preset('Two')])
  assert.ok((await readZip(good, LIMITS)).ok)
  await refused(zip([{ ...preset('One'), size: 5 }]), /damaged/)
  await refused(zip([{ ...preset('One'), crc: 1 }]), /damaged/)
  await refused(zip([{ ...preset('One'), localPath: 'Other.eq.preset.suhina' }]), /damaged/)
  await refused(zip([{ ...preset('One'), packed: encode('not deflate data') }]), /damaged/)
  await refused(zip([{ ...preset('One'), packed: new Uint8Array() }]), /damaged/)
  await refused(encode('PK and then nothing of a zip'), /damaged/)
  for (let length = 2; length < good.length; length += 1) await refused(good.slice(0, length), /damaged/)
})

test('no single changed byte gets another content through or breaks the reader', async () => {
  const good = zip([preset('One')])
  for (let at = 0; at < good.length; at += 1) {
    for (const change of [0x01, 0x80, 0xff]) {
      const bytes = good.slice()
      bytes[at]! ^= change
      const read = await readZip(bytes, LIMITS)
      if (read.ok) for (const file of read.files) assert.equal(new TextDecoder().decode(file.bytes!), '{"name":"One"}')
    }
  }
})

test('passwords, unknown packing, too many files and too large zips are refused with the reason', async () => {
  await refused(zip([{ ...preset('One'), flags: 1 }]), /password/)
  await refused(zip([{ ...preset('One'), method: 12 }]), /cannot open/)
  await refused(zip(Array.from({ length: 21 }, (_, index) => preset(`P${index}`))), /21 presets/)
  await refused(zip(Array.from({ length: 501 }, (_, index) => ({ path: `${index}.txt`, data: encode('') }))), /more than 500/)
  await refused(new Uint8Array(MAX_ZIP_BYTES + 1), /too large/)
})
