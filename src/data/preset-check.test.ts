import assert from 'node:assert/strict'
import test from 'node:test'
import { FIXTURE_RULES, PRESET_CASES } from './preset-cases.ts'
import {
  checkPreset, hasHidden, nameClashes, parsePresetRules, presetFileName, readPreset, readWritten, textFaults, withoutHidden, writePreset,
} from './preset-check.ts'

const rules = parsePresetRules(FIXTURE_RULES)
const encode = (text: string) => new TextEncoder().encode(text)
const good = PRESET_CASES[0]!.file

for (const { name, file, faults } of PRESET_CASES) {
  test(`preset file: ${name}`, () => {
    const checked = checkPreset(file, rules)
    assert.deepEqual(checked.ok ? [] : checked.faults.map(fault => fault.code), faults)
    if (!checked.ok) {
      // What a sender reads is one plain line, whatever the file held.
      for (const fault of checked.faults) {
        assert.ok(fault.message.length < 400 && !hasHidden(fault.message), fault.message)
      }
    }
  })
}

test('an accepted file is written back with the same values and reads the same again', () => {
  for (const { name, file, faults } of PRESET_CASES) {
    if (faults.length) continue
    const checked = checkPreset(file, rules)
    assert.ok(checked.ok, name)
    const before = JSON.parse(new TextDecoder().decode(file)) as Record<string, unknown>
    assert.deepEqual(JSON.parse(checked.text), before, name)
    const again = checkPreset(encode(checked.text), rules)
    assert.ok(again.ok && again.text === checked.text, name)
    assert.deepEqual(readWritten(checked.text), checked.draft, name)
  }
})

test('numbers keep the way they were written', () => {
  const text = new TextDecoder().decode(good).replace('1800', '1.8e3').replace('0.25', '0.0')
  const checked = checkPreset(encode(text), rules)
  assert.ok(checked.ok)
  assert.match(checked.text, /"cutoff": 1\.8e3,/)
  assert.match(checked.text, /"env\.decay": 0\.0,/)
})

test('spaces of other widths become ordinary ones in the file', () => {
  const text = new TextDecoder().decode(good).replace('Warm Room', 'Warm\u00a0Room\u3000Two')
  const checked = checkPreset(encode(text), rules)
  assert.ok(checked.ok)
  assert.equal(checked.draft.name, 'Warm Room Two')
})

test('a file whose texts are at fault can still be corrected', () => {
  const file = JSON.parse(new TextDecoder().decode(good)) as Record<string, unknown>
  delete file['author']
  delete file['tags']
  const reading = readPreset(encode(JSON.stringify(file)), rules)
  assert.ok(reading.draft)
  assert.deepEqual(reading.faults.map(fault => fault.field), ['author', 'tags'])
  const corrected = { ...reading.draft, author: ' New Author ', tags: ['pad'] }
  assert.deepEqual(textFaults(corrected, corrected.device, rules), [])
  const checked = checkPreset(encode(writePreset(corrected)), rules)
  assert.ok(checked.ok)
  assert.equal(checked.draft.author, 'New Author')
})

test('two presets of one device cannot share a name, whatever its letters look like', () => {
  const clashes = nameClashes([
    { name: 'Warm Room', device: 'a' }, { name: 'Other', device: 'a' }, null,
    { name: 'warm-room', device: 'a' }, { name: 'Warm Room', device: 'b' },
  ])
  assert.deepEqual([...clashes].sort(), [0, 3])
})

test('hidden characters can be taken out of a text', () => {
  const text = `Warm${String.fromCodePoint(0x202e)} pad${String.fromCodePoint(0xe0041)}`
  assert.equal(hasHidden(text), true)
  assert.equal(withoutHidden(text), 'Warm pad')
})

test('the file name follows Suhina: preset name, device, ending', () => {
  assert.equal(presetFileName({ name: 'Warm Room', device: 'test-filter' }), 'Warm Room.test-filter.preset.suhina')
})

test('rules are read strictly, and fields they gain later are left out', () => {
  assert.deepEqual(parsePresetRules({ ...FIXTURE_RULES, later: true }), rules)
  const device = FIXTURE_RULES.devices[0]
  const { presets: _, ...unnamed } = device
  assert.deepEqual(parsePresetRules({ ...FIXTURE_RULES, devices: [unnamed] }).devices[0]!.presets, [])
  const bad: [string, unknown][] = [
    ['another schema', { ...FIXTURE_RULES, schema: 2 }],
    ['larger files than the server takes', { ...FIXTURE_RULES, maxFileBytes: 60001 }],
    ['more files than the server takes', { ...FIXTURE_RULES, maxFiles: 21 }],
    ['no devices', { ...FIXTURE_RULES, devices: [] }],
    ['a device twice', { ...FIXTURE_RULES, devices: [device, device] }],
    ['a device id that is a path', { ...FIXTURE_RULES, devices: [{ ...device, id: '../eq' }] }],
    ['an unknown role', { ...FIXTURE_RULES, devices: [{ ...device, role: 'plugin' }] }],
    ['a file outside the device', { ...FIXTURE_RULES, devices: [{ ...device, files: ['builtin:other/a.wav'] }] }],
    ['a range upside down', { ...FIXTURE_RULES, devices: [{ ...device, params: [{ id: 'a', min: 1, max: 0 }] }] }],
    ['a range without an end', { ...FIXTURE_RULES, devices: [{ ...device, params: [{ id: 'a', min: 1 }] }] }],
    ['no text limits', { ...FIXTURE_RULES, text: undefined }],
    ['not an object', null],
  ]
  for (const [name, value] of bad) assert.throws(() => parsePresetRules(value), /Preset rules/, name)
})
