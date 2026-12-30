// Takes the preset files out of a zip file in the sender's own browser.
//
// The server never sees a zip: the form sends the files taken out here, one by one, and the server
// checks each as if it had been chosen by itself. So a zip made to fill the memory of whoever opens
// it can only reach the browser it was chosen in, and this reader stops it there too: it believes
// none of the sizes the zip claims, unpacks in small pieces, and stops at the first byte over the
// limit. No folder or path in the zip is used for anything but telling the sender what was left out.
import { withoutHidden } from './preset-check.ts'

export interface ZipLimits {
  /** The most bytes one unpacked file can have. */
  fileBytes: number
  /** The most presets one zip can hold. */
  files: number
}

export interface ZipFile {
  name: string
  /** The unpacked file, or `null` when it is larger than a preset can be. */
  bytes: Uint8Array<ArrayBuffer> | null
}

export type ZipReading =
  | { ok: true; files: ZipFile[]; skipped: string[] }
  | { ok: false; message: string }

export const MAX_ZIP_BYTES = 2 * 1024 * 1024
/** Everything a zip lists, folders and left-out files included. */
const MAX_ENTRIES = 500
/** How much packed data goes into the browser's unpacker at a time: 512 bytes give at most 528 KB. */
const PIECE = 512

const LOCAL_FILE = 0x04034b50
const CENTRAL_FILE = 0x02014b50
const END_OF_DIRECTORY = 0x06054b50

export function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b
}

class ZipFault extends Error {}
const DAMAGED = 'The zip file is damaged. Please make it again, or choose the preset files themselves.'

interface Entry {
  path: string
  method: number
  crc: number
  packed: number
  unpacked: number
  offset: number
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function readDirectory(bytes: Uint8Array): Entry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // The directory's end is the last thing in the file, before a comment of at most 65535 bytes.
  let end = bytes.length - 22
  const first = Math.max(0, end - 0xffff)
  while (end >= first && !(view.getUint32(end, true) === END_OF_DIRECTORY && end + 22 + view.getUint16(end + 20, true) === bytes.length)) end -= 1
  if (end < first) throw new ZipFault(DAMAGED)
  const count = view.getUint16(end + 10, true)
  const size = view.getUint32(end + 12, true)
  const start = view.getUint32(end + 16, true)
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 8, true) !== count || start + size !== end) throw new ZipFault(DAMAGED)
  if (count > MAX_ENTRIES) throw new ZipFault(`The zip file has more than ${MAX_ENTRIES} files in it. Please choose the preset files themselves.`)

  const entries: Entry[] = []
  let at = start
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > end || view.getUint32(at, true) !== CENTRAL_FILE) throw new ZipFault(DAMAGED)
    const flags = view.getUint16(at + 8, true)
    const nameLength = view.getUint16(at + 28, true)
    const next = at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    if (next > end) throw new ZipFault(DAMAGED)
    if (flags & 0x2041) throw new ZipFault('The zip file is protected with a password. Please make it again without one.')
    entries.push({
      path: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      method: view.getUint16(at + 10, true),
      crc: view.getUint32(at + 16, true),
      packed: view.getUint32(at + 20, true),
      unpacked: view.getUint32(at + 24, true),
      offset: view.getUint32(at + 42, true),
    })
    at = next
  }
  if (at !== end) throw new ZipFault(DAMAGED)
  return entries
}

/** The packed bytes of an entry. The two places a zip describes a file in must agree. */
function packedBytes(bytes: Uint8Array, entry: Entry): Uint8Array<ArrayBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const { offset } = entry
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== LOCAL_FILE) throw new ZipFault(DAMAGED)
  const nameLength = view.getUint16(offset + 26, true)
  const start = offset + 30 + nameLength + view.getUint16(offset + 28, true)
  const path = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength))
  if (path !== entry.path || view.getUint16(offset + 8, true) !== entry.method || start + entry.packed > bytes.length) {
    throw new ZipFault(DAMAGED)
  }
  return bytes.slice(start, start + entry.packed)
}

/** Unpacks at most `most` bytes, or gives `null` as soon as there would be more. */
async function inflate(packed: Uint8Array<ArrayBuffer>, most: number): Promise<Uint8Array<ArrayBuffer> | null> {
  let sent = 0
  // Pulled a piece at a time: the unpacker gets the next one only once this one's output is read.
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (sent >= packed.length) controller.close()
      else controller.enqueue(packed.slice(sent, sent += PIECE))
    },
  }, { highWaterMark: 0 })
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const out = new Uint8Array(most)
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return out.slice(0, length)
      if (length + value.length > most) {
        await reader.cancel().catch(() => {})
        return null
      }
      out.set(value, length)
      length += value.length
    }
  } catch {
    throw new ZipFault(DAMAGED)
  }
}

async function unpack(bytes: Uint8Array, entry: Entry, limits: ZipLimits): Promise<ZipFile> {
  const name = baseName(entry.path)
  const packed = packedBytes(bytes, entry)
  let unpacked: Uint8Array<ArrayBuffer> | null
  if (entry.method === 0) unpacked = packed.length > limits.fileBytes ? null : packed
  else if (entry.method === 8) unpacked = await inflate(packed, limits.fileBytes)
  else throw new ZipFault('The zip file is packed in a way this form cannot open. Please choose the preset files themselves.')
  if (unpacked && (unpacked.length !== entry.unpacked || crc32(unpacked) !== entry.crc)) throw new ZipFault(DAMAGED)
  return { name, bytes: unpacked }
}

/** The last part of a path, short enough to show and without hidden characters. */
function baseName(path: string): string {
  const name = withoutHidden(path.split(/[/\\]/).pop() ?? '')
  return name.length > 80 ? `${name.slice(0, 80)}...` : name
}

/** Files that macOS and Windows put into a zip by themselves: left out without a word. */
function isSystemFile(path: string): boolean {
  return /(^|\/)__MACOSX\//.test(path) || /(^|\/)(\._[^/]*|\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(path)
}

/** The preset files of a zip, by their ending, and the names of the other files it has. */
export async function readZip(bytes: Uint8Array, limits: ZipLimits): Promise<ZipReading> {
  if (bytes.length > MAX_ZIP_BYTES) return { ok: false, message: 'The zip file is too large. It can be at most 2 MB.' }
  if (typeof DecompressionStream === 'undefined') {
    return { ok: false, message: 'This browser cannot open zip files here. Please choose the preset files themselves.' }
  }
  try {
    const entries = readDirectory(bytes).filter(entry => !/[/\\]$/.test(entry.path) && !isSystemFile(entry.path))
    const presets = entries.filter(entry => /\.(preset\.suhina|json)$/i.test(entry.path))
    if (presets.length > limits.files) {
      return { ok: false, message: `The zip file has ${presets.length} presets. At most ${limits.files} can be sent at once.` }
    }
    const files: ZipFile[] = []
    for (const entry of presets) files.push(await unpack(bytes, entry, limits))
    return { ok: true, files, skipped: entries.filter(entry => !presets.includes(entry)).map(entry => baseName(entry.path)) }
  } catch (cause) {
    if (cause instanceof ZipFault || cause instanceof RangeError) {
      return { ok: false, message: cause instanceof ZipFault ? cause.message : DAMAGED }
    }
    throw cause
  }
}
