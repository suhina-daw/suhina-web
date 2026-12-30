// Good and bad preset files, and what the checker must say of each. The site's tests and the
// server's tests both run every case here, so the form and the server give the same answer.

/** Rules of the shape Suhina exports, for tests only: two made-up devices, not Suhina's own list. */
export const FIXTURE_RULES = {
  schema: 1,
  presetVersions: [3, 4],
  maxFileBytes: 60000,
  maxFiles: 20,
  text: { name: 64, author: 64, artist: 64, description: 500, tag: 32, tags: 8 },
  devices: [
    {
      id: 'test-filter', name: 'Test Filter', role: 'effect', files: [], presets: ['Soft Start'],
      params: [{ id: 'cutoff', min: 20, max: 20000 }, { id: 'env.decay', min: 0, max: 1 }, { id: 'gain', min: -24, max: 24 }],
    },
    {
      id: 'test-cabinet', name: 'Test Cabinet', role: 'effect',
      files: ['builtin:test-cabinet/Small Room.wav'], presets: [],
      params: [{ id: 'mix', min: 0, max: 1 }],
    },
    {
      id: 'test-synth', name: 'Test Synth', role: 'instrument', files: [], presets: [],
      params: [{ id: 'volume', min: -60, max: 6 }],
    },
  ],
} as const

export interface PresetCase {
  name: string
  file: Uint8Array
  /** The codes of the faults the checker must find, in order. None means the file is accepted. */
  faults: readonly string[]
}

const GOOD = {
  format: 'suhina-preset',
  version: 3,
  device: 'test-filter',
  role: 'effect',
  name: 'Warm Room',
  author: 'Test Author',
  artist: 'Test Artist',
  description: 'For soft pads.',
  tags: ['warm', 'pad'],
  params: { cutoff: 1800, 'env.decay': 0.25, gain: -3.5 },
}
const CABINET = {
  ...GOOD, device: 'test-cabinet', params: { mix: 0.5 }, file: 'builtin:test-cabinet/Small Room.wav',
}

const encoder = new TextEncoder()
const json = (value: unknown) => encoder.encode(JSON.stringify(value))
const raw = (text: string) => encoder.encode(text)
const bytes = (...values: number[]) => new Uint8Array(values)
const good = (change: Record<string, unknown>) => json({ ...GOOD, ...change })
const without = (...fields: string[]) => json(Object.fromEntries(Object.entries(GOOD).filter(([key]) => !fields.includes(key))))
const GOOD_TEXT = JSON.stringify(GOOD)

/** A character by its number, so that no unseen character stands in this source file. */
const char = (codePoint: number) => String.fromCodePoint(codePoint)
/** JSON with the character written as itself and not as an escape. */
const literal = (text: string) => raw(GOOD_TEXT.replace('For soft pads.', text))

export const PRESET_CASES: readonly PresetCase[] = [
  // Accepted
  { name: 'a full preset', file: json(GOOD), faults: [] },
  { name: 'the preset with line breaks and spaces', file: raw(`${JSON.stringify(GOOD, null, 2)}\r\n`), faults: [] },
  { name: 'no artist name and no description', file: without('artist', 'description'), faults: [] },
  { name: 'the newest version', file: good({ version: 4 }), faults: [] },
  { name: 'values at both ends of the range', file: good({ params: { cutoff: 20, 'env.decay': 1, gain: 24 } }), faults: [] },
  { name: 'numbers with a decimal zero and an exponent', file: raw(GOOD_TEXT.replace('1800', '1.8e3').replace('0.25', '0.0')), faults: [] },
  { name: 'a file that ships with the device', file: json(CABINET), faults: [] },
  { name: 'letters outside English', file: good({ name: 'Yön ääni 夜', author: 'Åsa Öberg', tags: ['lämmin'] }), faults: [] },
  { name: 'an emoji of one character', file: good({ description: `Bright ${char(0x1f31e)}` }), faults: [] },
  { name: 'HTML in a text, which stays text', file: good({ description: '<img src=x onerror=alert(1)>' }), faults: [] },
  { name: 'backticks and mentions in a name, which stay text', file: good({ name: '``` @someone #1' }), faults: [] },
  { name: 'escaped characters that are ordinary', file: raw(GOOD_TEXT.replace('For soft', '\\u0046or \\"soft\\"')), faults: [] },
  { name: "a device's name with more after it", file: good({ name: 'Test Synth Wash' }), faults: [] },
  { name: 'slashes and periods in ordinary words', file: good({ description: 'Mid/side, 24/7, and/or No.2 at 1:2. Back\\slash / alone, /pad and /No.2', tags: ['mid/side'] }), faults: [] },
  { name: 'exactly as many characters as a name can have', file: good({ name: 'ä'.repeat(63) + 'a' }), faults: [] },

  // Not a preset file at all
  { name: 'an empty file', file: bytes(), faults: ['empty'] },
  { name: 'a zip file', file: bytes(0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0), faults: ['zip'] },
  { name: 'a file one byte too large', file: raw(GOOD_TEXT + ' '.repeat(60001 - GOOD_TEXT.length)), faults: ['too-large'] },
  { name: 'bytes that are not UTF-8', file: bytes(0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d), faults: ['not-json'] },
  { name: 'a byte order mark', file: bytes(0xef, 0xbb, 0xbf, ...json(GOOD)), faults: ['not-json'] },
  { name: 'a picture', file: bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), faults: ['not-json'] },
  { name: 'HTML', file: raw('<!doctype html><script>alert(1)</script>'), faults: ['not-json'] },
  { name: 'JSON cut short', file: raw(GOOD_TEXT.slice(0, -10)), faults: ['not-json'] },
  { name: 'text after the JSON', file: raw(`${GOOD_TEXT}{}`), faults: ['not-json'] },
  { name: 'a comma after the last field', file: raw(`${GOOD_TEXT.slice(0, -1)},}`), faults: ['not-json'] },
  { name: 'a comment', file: raw(`/* note */${GOOD_TEXT}`), faults: ['not-json'] },
  { name: 'a number JSON does not have', file: raw(GOOD_TEXT.replace('1800', '01800')), faults: ['not-json'] },
  { name: 'NaN', file: raw(GOOD_TEXT.replace('1800', 'NaN')), faults: ['not-json'] },
  { name: 'a raw line break in a text', file: literal('two\nlines'), faults: ['not-json'] },
  { name: 'an escape JSON does not have', file: literal('\\x41'), faults: ['not-json'] },
  { name: 'a list', file: raw(`[${GOOD_TEXT}]`), faults: ['not-a-preset'] },
  { name: 'another kind of JSON', file: json({ name: 'package', version: 1 }), faults: ['not-a-preset'] },
  { name: 'a project file', file: json({ format: 'suhina', version: 3, project: {} }), faults: ['not-a-preset'] },
  { name: 'a drum kit', file: json({ format: 'suhina-device-group', version: 1, device: { devices: [[{ params: [] }]] } }), faults: ['drum-kit'] },

  // JSON made to be read in two ways or to use up the reader
  { name: 'a field given twice', file: raw(GOOD_TEXT.replace('"role"', '"name":"Other","role"')), faults: ['duplicate-key'] },
  { name: 'a field given twice, once escaped', file: raw(GOOD_TEXT.replace('"role"', '"n\\u0061me":"Other","role"')), faults: ['duplicate-key'] },
  { name: 'a value given twice', file: raw(GOOD_TEXT.replace('"gain"', '"cutoff":20,"gain"')), faults: ['duplicate-key'] },
  { name: 'lists inside each other, thousands deep', file: raw(`{"format":${'['.repeat(20000)}${']'.repeat(20000)}}`), faults: ['too-deep'] },
  { name: 'objects inside each other, thousands deep', file: raw('{"a":'.repeat(9000)), faults: ['too-deep'] },
  { name: 'a __proto__ field', file: raw(GOOD_TEXT.replace('"role"', '"__proto__":{"device":"x"},"role"')), faults: ['unknown-field'] },
  { name: 'a __proto__ value', file: raw(GOOD_TEXT.replace('"gain"', '"__proto__":1,"gain"')), faults: ['params-unknown'] },

  // Fields
  { name: 'an unknown field', file: good({ script: 'alert(1)' }), faults: ['unknown-field'] },
  { name: 'a version whose values meant something else', file: good({ version: 2 }), faults: ['version'] },
  { name: 'a version from the future', file: good({ version: 99 }), faults: ['version'] },
  { name: 'a version that is a text', file: good({ version: '3' }), faults: ['version'] },
  { name: 'a version with a decimal part', file: raw(GOOD_TEXT.replace('"version":3', '"version":3.0')), faults: ['version'] },
  { name: 'no version', file: without('version'), faults: ['version'] },
  { name: 'an unknown device', file: good({ device: 'other-device' }), faults: ['device'] },
  { name: 'a device named like a field every object has', file: good({ device: 'constructor' }), faults: ['device'] },
  { name: 'no device', file: without('device'), faults: ['device'] },
  { name: 'the role of another device', file: good({ role: 'instrument' }), faults: ['role'] },
  { name: "an Instrument's state on another device", file: good({ instrument: { samples: ['a.wav'] } }), faults: ['unknown-field'] },
  { name: 'an Instrument preset', file: good({ device: 'instrument', role: 'instrument' }), faults: ['instrument'] },
  { name: 'an Instrument preset with samples, of an old version', file: good({ version: 1, device: 'instrument', instrument: { sample: {} } }), faults: ['instrument'] },
  { name: 'a name that is a number', file: good({ name: 7 }), faults: ['field-type'] },
  { name: 'a description that is null', file: good({ description: null }), faults: ['field-type'] },
  { name: 'tags that are one text', file: good({ tags: 'warm' }), faults: ['field-type'] },
  { name: 'a tag that is an object', file: good({ tags: ['warm', {}] }), faults: ['field-type'] },
  { name: 'values that are a list', file: good({ params: [1, 2, 3] }), faults: ['field-type'] },
  { name: 'no values', file: without('params'), faults: ['field-type'] },
  { name: 'several faults, each told', file: good({ role: 'instrument', extra: 1, params: { cutoff: 1, 'env.decay': 0, gain: 0 } }), faults: ['unknown-field', 'role', 'param-range'] },

  // Values
  { name: 'an unknown value', file: good({ params: { ...GOOD.params, drive: 1 } }), faults: ['params-unknown'] },
  { name: 'a missing value', file: good({ params: { cutoff: 1800, gain: 0 } }), faults: ['params-missing'] },
  { name: 'a value under its range', file: good({ params: { ...GOOD.params, cutoff: 19.9 } }), faults: ['param-range'] },
  { name: 'a value over its range', file: good({ params: { ...GOOD.params, gain: 24.000001 } }), faults: ['param-range'] },
  { name: 'a value too large for a number', file: raw(GOOD_TEXT.replace('1800', '1e999')), faults: ['param-range'] },
  { name: 'a value that is a text', file: good({ params: { ...GOOD.params, gain: '0' } }), faults: ['param-number'] },
  { name: 'a value that is true', file: good({ params: { ...GOOD.params, gain: true } }), faults: ['param-number'] },
  { name: 'a value with hundreds of digits', file: raw(GOOD_TEXT.replace('1800', `1800.${'0'.repeat(500)}`)), faults: ['param-number'] },

  // The file field
  { name: 'a file of a device that uses none', file: good({ file: 'builtin:test-cabinet/Small Room.wav' }), faults: ['file-unknown'] },
  { name: 'a file that does not ship', file: json({ ...CABINET, file: 'builtin:test-cabinet/Other.wav' }), faults: ['file-unknown'] },
  { name: 'a way out of the shipped files', file: json({ ...CABINET, file: 'builtin:test-cabinet/../../secret' }), faults: ['file-unknown'] },
  { name: 'a file in the library', file: json({ ...CABINET, file: 'Sounds/Cabinets/Mine.wav' }), faults: ['file-path'] },
  { name: 'a full path on Linux', file: json({ ...CABINET, file: '/etc/passwd' }), faults: ['file-path'] },
  { name: 'a full path on Windows', file: json({ ...CABINET, file: 'C:\\Users\\me\\Mine.wav' }), faults: ['file-path'] },
  { name: 'a network share', file: json({ ...CABINET, file: '\\\\server\\share\\Mine.wav' }), faults: ['file-path'] },
  { name: 'a web address', file: json({ ...CABINET, file: 'https://example.com/Mine.wav' }), faults: ['file-address'] },
  { name: 'a file address', file: json({ ...CABINET, file: 'file:///etc/passwd' }), faults: ['file-address'] },
  { name: 'an empty file field', file: json({ ...CABINET, file: '' }), faults: ['file-path'] },
  { name: 'a file field that is a list', file: json({ ...CABINET, file: [] }), faults: ['field-type'] },

  // Texts
  { name: 'no author', file: without('author'), faults: ['text-missing'] },
  { name: 'a name of spaces', file: good({ name: '   ' }), faults: ['text-missing'] },
  { name: 'no tags', file: without('tags'), faults: ['text-missing'] },
  { name: 'an empty tag', file: good({ tags: ['warm', ' '] }), faults: ['text-missing'] },
  { name: 'a name one character too long', file: good({ name: 'a'.repeat(65) }), faults: ['text-long'] },
  { name: 'a name too long for a file name', file: good({ name: `a${char(0x1f31e).repeat(63)}` }), faults: ['text-long'] },
  { name: 'a description one character too long', file: good({ description: 'a'.repeat(501) }), faults: ['text-long'] },
  { name: 'a tag one character too long', file: good({ tags: ['a'.repeat(33)] }), faults: ['text-long'] },
  { name: 'nine tags', file: good({ tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] }), faults: ['tags-many'] },
  { name: 'the same tag twice', file: good({ tags: ['Warm', 'warm'] }), faults: ['tag-twice'] },
  { name: 'a control character', file: literal('bell \\u0007'), faults: ['text-hidden'] },
  { name: 'an escaped line break', file: literal('two\\nlines'), faults: ['text-hidden'] },
  { name: 'a character that turns the text around', file: literal(`abc${char(0x202e)}fdp.exe`), faults: ['text-hidden'] },
  { name: 'a direction mark in a name', file: good({ name: `Warm${char(0x2067)}Room` }), faults: ['text-hidden'] },
  { name: 'a space with no width', file: good({ author: `Test${char(0x200b)}Author` }), faults: ['text-hidden'] },
  { name: 'a hidden character in a tag', file: good({ tags: [`warm${char(0xfeff)}`] }), faults: ['text-hidden'] },
  { name: 'letters hidden in tag characters', file: literal(`Pad${char(0xe0068)}${char(0xe0069)}`), faults: ['text-hidden'] },
  { name: 'data hidden in variation selectors', file: literal(`Pad${char(0xe0100)}${char(0xe01ef)}`), faults: ['text-hidden'] },
  { name: 'half of a character', file: literal('\\ud83c'), faults: ['text-hidden'] },
  { name: 'a slash in the name', file: good({ name: 'Warm/Cold' }), faults: ['name-characters'] },
  { name: 'a path as the name', file: good({ name: '../Warm' }), faults: ['text-path'] },
  { name: "a device's name", file: good({ name: 'test synth' }), faults: ['name-device'] },
  { name: 'a web address in the description', file: literal('More at https://example.com'), faults: ['text-address'] },
  { name: 'a web address without its start, in brackets', file: literal('For pads (WWW.example.com)'), faults: ['text-address'] },
  { name: 'a mail address as a link', file: good({ author: 'mailto:me@example.com' }), faults: ['text-address'] },
  { name: 'a web address in a tag', file: good({ tags: ['warm', 'ftp://example.com'] }), faults: ['text-address'] },
  { name: 'a Windows path', file: good({ description: 'From C:\\Sounds\\a.wav' }), faults: ['text-path'] },
  { name: 'a path from the home folder', file: good({ artist: '~/Music' }), faults: ['text-path'] },
  { name: 'a path from the root', file: good({ description: 'See /etc/passwd' }), faults: ['text-path'] },
  { name: 'a file at the root', file: good({ description: 'Cut from (/take.wav' }), faults: ['text-path'] },
  { name: 'a path in a tag', file: good({ tags: ['./sounds'] }), faults: ['text-path'] },
  { name: 'a name Windows keeps', file: good({ name: 'con.warm' }), faults: ['name-characters'] },
  { name: 'a name Windows keeps, with a raised digit', file: good({ name: 'com\u00b9' }), faults: ['name-characters'] },
  { name: 'a name that ends in a period', file: good({ name: 'Warm.' }), faults: ['name-characters'] },
  { name: 'a name with nothing for a key', file: good({ name: '夜' }), faults: ['name-letters'] },
  { name: 'a name Suhina already has', file: good({ name: 'soft  start' }), faults: ['name-taken'] },
]
