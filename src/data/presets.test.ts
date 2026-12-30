import assert from 'node:assert/strict'
import test from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { FIXTURE_RULES, PRESET_CASES } from './preset-cases.ts'
import { checkPreset, parsePresetRules } from './preset-check.ts'
import {
  RulesNotPublished, allFaults, loadPresetRules, presetSubmitError, presetTexts, readChosenFiles, splitTags,
} from './presets.ts'
import type { ChosenFile } from './presets.ts'

const rules = parsePresetRules(FIXTURE_RULES)
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const good = JSON.parse(text(PRESET_CASES[0]!.file)) as Record<string, unknown>
const bytesOf = (change: Record<string, unknown> = {}) => new TextEncoder().encode(JSON.stringify({ ...good, ...change }))

function chosen(name: string, bytes: Uint8Array, size = bytes.length): ChosenFile {
  return { name, size, arrayBuffer: async () => new Uint8Array(bytes).buffer }
}

test('each chosen file becomes a row with its own faults', async () => {
  const { rows, notices } = await readChosenFiles([
    chosen('a.preset.suhina', bytesOf()),
    chosen('b.preset.suhina', bytesOf({ name: 'Other', author: undefined, tags: [] })),
    chosen('c.txt', new TextEncoder().encode('hello')),
  ], 20, rules)
  assert.deepEqual(notices, [])
  assert.deepEqual(allFaults(rows, rules).map(faults => faults.map(fault => fault.field)), [[], ['author', 'tags'], ['file']])
  assert.equal(rows[0]!.tagText, 'warm, pad')
  assert.equal(rows[2]!.draft, null)
  assert.equal(new Set(rows.map(row => row.key)).size, 3)
})

test('presets that do not fit are named and not added', async () => {
  const files = Array.from({ length: 22 }, (_, index) => chosen(`${index}.json`, bytesOf({ name: `Sound ${index}` })))
  const { rows, notices } = await readChosenFiles(files, 20, rules)
  assert.equal(rows.length, 20)
  assert.match(notices[0]!.message, /At most 20 presets.*20\.json, 21\.json/)
})

test('a file larger than any zip is refused without being read', async () => {
  const never: ChosenFile = { name: 'huge.json', size: 3_000_000_000, arrayBuffer: () => { throw new Error('read') } }
  const { rows } = await readChosenFiles([never], 20, rules)
  assert.match(allFaults(rows, rules)[0]![0]!.message, /too large/)
  const { rows: none, notices } = await readChosenFiles([{ ...never, name: 'huge.zip' }], 20, rules)
  assert.equal(none.length, 0)
  assert.match(notices[0]!.message, /at most 2 MB/)
})

test('a file the browser cannot read is told and stops nothing else', async () => {
  const gone: ChosenFile = { name: 'gone.json', size: 10, arrayBuffer: () => Promise.reject(new Error('NotReadableError')) }
  const { rows, notices } = await readChosenFiles([gone, chosen('a.json', bytesOf())], 20, rules)
  assert.equal(rows.length, 1)
  assert.match(notices[0]!.message, /could not read/)
})

test('a zip is known by its content, not its name, and a broken one is told', async () => {
  const { rows, notices } = await readChosenFiles([chosen('sound.preset.suhina', new Uint8Array([0x50, 0x4b, 3, 4]))], 20, rules)
  assert.equal(rows.length, 0)
  assert.match(notices[0]!.message, /damaged/)
  // Deflated data on its own is no zip and no preset.
  const packed = await readChosenFiles([chosen('x.zip', new Uint8Array(deflateRawSync(bytesOf())))], 20, rules)
  assert.equal(packed.rows[0]!.draft, null)
})

test('edits clear their faults, and what is sent passes the whole check', async () => {
  const { rows } = await readChosenFiles([
    chosen('a.json', bytesOf({ author: undefined })), chosen('b.json', bytesOf()),
  ], 20, rules)
  assert.deepEqual(allFaults(rows, rules).map(faults => faults.map(fault => fault.code)), [['text-missing', 'name-twice'], ['name-twice']])
  rows[0]!.draft!.author = 'New Author'
  rows[0]!.draft!.name = 'Cold Room'
  rows[0]!.draft!.tags = splitTags(' cold,  pad ,,')
  assert.deepEqual(allFaults(rows, rules), [[], []])
  const sent = presetTexts(rows).map(file => checkPreset(new TextEncoder().encode(file), rules))
  assert.ok(sent.every(check => check.ok))
  assert.deepEqual(sent[0]!.ok && sent[0]!.draft.tags, ['cold', 'pad'])
})

test('a preset is ready only when the file it becomes fits', async () => {
  const file = bytesOf()
  const written = checkPreset(file, rules)
  assert.ok(written.ok)
  const size = new TextEncoder().encode(written.text).length
  assert.ok(size > file.length)
  const codes = (found: ReturnType<typeof allFaults>) => found.map(faults => faults.map(fault => fault.code))
  // The chosen file fits, and the one written from it does not.
  const tight = { ...rules, maxFileBytes: size - 1 }
  const { rows } = await readChosenFiles([chosen('a.json', file)], 20, tight)
  assert.deepEqual(codes(allFaults(rows, tight)), [['too-large']])
  // An edit can make a preset too large, and another one can make it fit again.
  const exact = { ...rules, maxFileBytes: size }
  assert.deepEqual(codes(allFaults(rows, exact)), [[]])
  rows[0]!.draft!.description += ' Ää'
  assert.deepEqual(codes(allFaults(rows, exact)), [['too-large']])
  rows[0]!.draft!.description = ''
  assert.deepEqual(codes(allFaults(rows, exact)), [[]])
})

test('texts are checked as the file will have them, with ordinary spaces', async () => {
  const wide = String.fromCodePoint(0xa0)
  for (const [change, code] of [
    [{ tags: ['warm pad', `warm${wide}pad`] }, 'tag-twice'],
    [{ name: `Test${wide}Synth` }, 'name-device'],
  ] as const) {
    const { rows } = await readChosenFiles([chosen('a.json', bytesOf(change))], 20, rules)
    assert.deepEqual(allFaults(rows, rules)[0]!.map(fault => fault.code), [code])
    const sent = checkPreset(new TextEncoder().encode(presetTexts(rows)[0]!), rules)
    assert.deepEqual(sent.ok ? [] : sent.faults.map(fault => fault.code), [code])
  }
})

test('the server\'s answers become plain messages beside the right preset', () => {
  const refused = presetSubmitError(400, { error: 'x', fields: { cc0: ['Please agree.', 7] }, presets: [
    { index: 1, faults: [{ field: 'name', message: 'Taken.' }, { field: 'params', message: 'Out of range.' }, { message: 5 }] },
    { index: 'x', faults: [] }, null,
  ] })
  assert.deepEqual(refused.fields, { cc0: ['Please agree.'] })
  assert.deepEqual(refused.presets.get(1)!.map(fault => [fault.field, fault.message]), [['name', 'Taken.'], ['file', 'Out of range.']])
  assert.equal(refused.presets.size, 1)
  assert.match(presetSubmitError(403, null).message, /verification/)
  assert.match(presetSubmitError(413, null).message, /too large/)
  assert.match(presetSubmitError(429, null).message, /Too many/)
  assert.match(presetSubmitError(503, '<html>').message, /try again later/)
})

test('rules that are not published yet are told apart from a failed request', async () => {
  const answer = (status: number, body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status })
  assert.deepEqual(await loadPresetRules('/r', answer(200, FIXTURE_RULES)), rules)
  await assert.rejects(loadPresetRules('/r', answer(404, {})), RulesNotPublished)
  await assert.rejects(loadPresetRules('/r', answer(500, {})), /500/)
  await assert.rejects(loadPresetRules('/r', answer(200, { schema: 9 })), /schema/)
})
