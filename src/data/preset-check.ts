// Checks one Suhina preset file against the rules Suhina exports, and writes it back as a clean file.
//
// The form on this site and the server that receives it both run this file, so that they cannot give
// different answers. It imports nothing and uses nothing of the browser or the server, only standard
// JavaScript, and it never runs or renders anything a file holds. Change it here first: the server
// keeps an exact copy, and its tests fail when the two differ.

export type PresetRole = 'effect' | 'midi_effect' | 'instrument'

export interface PresetParamRule {
  id: string
  min: number
  max: number
}

export interface PresetDeviceRule {
  id: string
  name: string
  role: PresetRole
  /** The files that ship with the device, as `builtin:<device>/<file>`. No other file is accepted. */
  files: string[]
  /** The names of the presets Suhina already has for the device. Its rules file may leave them out. */
  presets: string[]
  params: PresetParamRule[]
}

export interface PresetRules {
  schema: 1
  presetVersions: number[]
  maxFileBytes: number
  maxFiles: number
  text: { name: number; author: number; artist: number; description: number; tag: number; tags: number }
  devices: PresetDeviceRule[]
}

/** What the server and a GitHub comment can take. Rules that ask for more are refused as a whole. */
export const HARD_LIMITS = { fileBytes: 60000, files: 20 } as const

export type PresetTextField = 'name' | 'author' | 'artist' | 'description' | 'tags'
export const TEXT_FIELDS: readonly PresetTextField[] = ['name', 'author', 'artist', 'description', 'tags']

export type FaultCode =
  | 'empty' | 'too-large' | 'zip' | 'not-json' | 'duplicate-key' | 'too-deep' | 'not-a-preset' | 'drum-kit'
  | 'version' | 'device' | 'role' | 'instrument' | 'unknown-field' | 'field-type'
  | 'params-missing' | 'params-unknown' | 'param-number' | 'param-range'
  | 'file-path' | 'file-address' | 'file-unknown'
  | 'text-missing' | 'text-long' | 'text-hidden' | 'text-address' | 'text-path'
  | 'name-characters' | 'name-letters' | 'name-device' | 'name-taken'
  | 'name-twice' | 'tags-many' | 'tag-twice'

export interface PresetFault {
  code: FaultCode
  /** The field of the file the fault is in, or `file` for the file as a whole. */
  field: string
  message: string
}

export interface PresetDraft {
  version: number
  device: string
  role: string
  name: string
  author: string
  artist: string
  description: string
  tags: string[]
  /** The values as the file writes them, so that writing the file back changes none of them. */
  params: { id: string; value: string }[]
  file: string | null
}

export type PresetTexts = Pick<PresetDraft, PresetTextField>

export interface PresetReading {
  /** The preset, when only its texts can still be at fault; `null` when the file itself is. */
  draft: PresetDraft | null
  faults: PresetFault[]
}

// ---------------------------------------------------------------------------------------------
// The rules

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function limit(value: unknown, most: number, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > most) {
    throw new Error(`Preset rules: ${what} must be a whole number from 1 to ${most}.`)
  }
  return value
}

function list(value: unknown, most: number, what: string): unknown[] {
  if (!Array.isArray(value) || value.length > most) {
    throw new Error(`Preset rules: ${what} must be a list of at most ${most}.`)
  }
  return value
}

function ruleText(value: unknown, pattern: RegExp, what: string): string {
  if (typeof value !== 'string' || !pattern.test(value) || hasHidden(value)) {
    throw new Error(`Preset rules: ${what} is missing or has characters it cannot have.`)
  }
  return value
}

function unique(values: readonly string[], what: string): void {
  if (new Set(values).size !== values.length) throw new Error(`Preset rules: ${what} are listed twice.`)
}

/** Reads Suhina's exported rules, and throws when they are not what this checker knows. */
export function parsePresetRules(value: unknown): PresetRules {
  if (!isRecord(value) || value['schema'] !== 1) throw new Error('Preset rules: expected schema 1.')
  const text = value['text']
  if (!isRecord(text)) throw new Error('Preset rules: the text limits are missing.')
  const presetVersions = list(value['presetVersions'], 100, 'presetVersions')
    .map(version => limit(version, 1000, 'a preset version'))
  if (!presetVersions.length) throw new Error('Preset rules: no preset version is accepted.')
  const devices = list(value['devices'], 500, 'devices').map((device): PresetDeviceRule => {
    if (!isRecord(device)) throw new Error('Preset rules: a device is not an object.')
    const id = ruleText(device['id'], /^[a-z0-9][a-z0-9_-]{0,63}$/, 'a device id')
    const role = device['role']
    if (role !== 'effect' && role !== 'midi_effect' && role !== 'instrument') {
      throw new Error(`Preset rules: ${id} has a role this site does not know.`)
    }
    const files = list(device['files'], 1000, `the files of ${id}`)
      .map(file => ruleText(file, /^builtin:[^/\\]{1,64}\/[^/\\]{1,200}$/, `a file of ${id}`))
    if (files.some(file => !file.startsWith(`builtin:${id}/`))) {
      throw new Error(`Preset rules: ${id} lists a file of another device.`)
    }
    const presets = list(device['presets'] ?? [], 5000, `the presets of ${id}`)
      .map(name => ruleText(name, /^.{1,200}$/, `a preset name of ${id}`))
    const params = list(device['params'], 5000, `the parameters of ${id}`).map((param): PresetParamRule => {
      if (!isRecord(param)) throw new Error(`Preset rules: a parameter of ${id} is not an object.`)
      const { min, max } = param
      if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max) || min > max) {
        throw new Error(`Preset rules: a parameter of ${id} has no range.`)
      }
      return { id: ruleText(param['id'], /^[A-Za-z0-9_.-]{1,64}$/, `a parameter id of ${id}`), min, max }
    })
    unique(params.map(param => param.id), `parameters of ${id}`)
    return { id, name: ruleText(device['name'], /^.{1,64}$/, `the name of ${id}`), role, files, presets, params }
  })
  if (!devices.length) throw new Error('Preset rules: no device is listed.')
  unique(devices.map(device => device.id), 'devices')
  return {
    schema: 1,
    presetVersions,
    maxFileBytes: limit(value['maxFileBytes'], HARD_LIMITS.fileBytes, 'maxFileBytes'),
    maxFiles: limit(value['maxFiles'], HARD_LIMITS.files, 'maxFiles'),
    text: {
      name: limit(text['name'], 100, 'text.name'),
      author: limit(text['author'], 200, 'text.author'),
      artist: limit(text['artist'], 200, 'text.artist'),
      description: limit(text['description'], 2000, 'text.description'),
      tag: limit(text['tag'], 100, 'text.tag'),
      tags: limit(text['tags'], 50, 'text.tags'),
    },
    devices,
  }
}

// ---------------------------------------------------------------------------------------------
// Characters

/**
 * The code points no text may hold: control characters, characters that show nothing or change the
 * direction or look of the text around them, private-use characters and half surrogate pairs. Listed
 * by number, since a runtime's own Unicode tables differ between browsers, servers and Suhina.
 */
export const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  [0x0000, 0x001f], [0x007f, 0x009f], [0x00ad, 0x00ad], [0x034f, 0x034f], [0x061c, 0x061c],
  [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x200b, 0x200f], [0x2028, 0x202e],
  [0x2060, 0x206f], [0x2800, 0x2800], [0x3164, 0x3164], [0xd800, 0xf8ff], [0xfdd0, 0xfdef],
  [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xffff], [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a], [0xe0000, 0x10ffff],
]

function isHidden(codePoint: number): boolean {
  return HIDDEN_RANGES.some(([first, last]) => codePoint >= first && codePoint <= last)
}

export function hasHidden(text: string): boolean {
  for (const character of text) if (isHidden(character.codePointAt(0) ?? 0)) return true
  return false
}

export function withoutHidden(text: string): string {
  let kept = ''
  for (const character of text) if (!isHidden(character.codePointAt(0) ?? 0)) kept += character
  return kept
}

/** The length Suhina counts: Unicode characters, not bytes or UTF-16 units. */
export function textLength(text: string): number {
  let length = 0
  for (const _ of text) length += 1
  return length
}

/** A piece of the file for use in a message: short and without hidden characters. */
function shown(text: string): string {
  const clean = withoutHidden(text)
  const characters = Array.from(clean)
  return characters.length > 40 ? `${characters.slice(0, 40).join('')}...` : clean
}

function some(names: readonly string[]): string {
  const first = names.slice(0, 3).map(shown).join(', ')
  return names.length > 3 ? `${first} and ${names.length - 3} more` : first
}

// ---------------------------------------------------------------------------------------------
// JSON, read strictly: a key given twice and deep nesting are faults, and numbers keep their text

type Json =
  | { kind: 'object'; entries: Map<string, Json> }
  | { kind: 'list'; items: Json[] }
  | { kind: 'string'; text: string }
  | { kind: 'number'; text: string }
  | { kind: 'other' }

/** A preset needs two levels: the file, and its tags or values. More are read only to say what is wrong. */
const MAX_DEPTH = 32

class JsonFault extends Error {
  code: 'not-json' | 'duplicate-key' | 'too-deep'
  constructor(code: 'not-json' | 'duplicate-key' | 'too-deep', detail = '') {
    super(detail)
    this.code = code
  }
}

function parseStrictJson(source: string): Json {
  let at = 0
  const space = /[ \t\n\r]*/y
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y
  const word = /true|false|null/y

  function match(pattern: RegExp): string | null {
    pattern.lastIndex = at
    const found = pattern.exec(source)
    if (!found) return null
    at += found[0].length
    return found[0]
  }
  function take(character: string): boolean {
    match(space)
    if (source[at] !== character) return false
    at += 1
    return true
  }
  function need(character: string): void {
    if (!take(character)) throw new JsonFault('not-json')
  }
  function string(): string {
    let text = ''
    let from = at
    for (;;) {
      const code = source.charCodeAt(at)
      if (Number.isNaN(code) || code < 0x20) throw new JsonFault('not-json')
      if (code === 0x22) {
        text += source.slice(from, at)
        at += 1
        return text
      }
      if (code !== 0x5c) {
        at += 1
        continue
      }
      text += source.slice(from, at)
      const escape = source[at + 1] ?? ''
      const plain: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
      if (escape === 'u') {
        const digits = source.slice(at + 2, at + 6)
        if (!/^[0-9a-fA-F]{4}$/.test(digits)) throw new JsonFault('not-json')
        text += String.fromCharCode(Number.parseInt(digits, 16))
        at += 6
      } else {
        const character = Object.hasOwn(plain, escape) ? plain[escape] : undefined
        if (character === undefined) throw new JsonFault('not-json')
        text += character
        at += 2
      }
      from = at
    }
  }
  function value(depth: number): Json {
    if (depth > MAX_DEPTH) throw new JsonFault('too-deep')
    if (take('{')) {
      const entries = new Map<string, Json>()
      if (take('}')) return { kind: 'object', entries }
      do {
        need('"')
        const key = string()
        if (entries.has(key)) throw new JsonFault('duplicate-key', key)
        need(':')
        entries.set(key, value(depth + 1))
      } while (take(','))
      need('}')
      return { kind: 'object', entries }
    }
    if (take('[')) {
      const items: Json[] = []
      if (take(']')) return { kind: 'list', items }
      do items.push(value(depth + 1))
      while (take(','))
      need(']')
      return { kind: 'list', items }
    }
    if (take('"')) return { kind: 'string', text: string() }
    const digits = match(number)
    if (digits !== null) return { kind: 'number', text: digits }
    if (match(word) !== null) return { kind: 'other' }
    throw new JsonFault('not-json')
  }

  const root = value(1)
  match(space)
  if (at !== source.length) throw new JsonFault('not-json')
  return root
}

// ---------------------------------------------------------------------------------------------
// Texts

const RESERVED_FILE_NAMES = new Set(['CON', 'PRN', 'AUX', 'NUL',
  // Windows reads a raised digit as the digit.
  ...Array.from('123456789\u00b9\u00b2\u00b3').flatMap(digit => [`COM${digit}`, `LPT${digit}`])])

/** The part of a stock preset's key its name gives: "Warm FM Bass" is `warm-fm-bass`. */
export function presetKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

/** The name the preset's file gets in Suhina's collection. */
export function presetFileName(preset: Pick<PresetDraft, 'name' | 'device'>): string {
  return `${preset.name}.${preset.device}.preset.suhina`
}

/** The words of a text, each without the brackets and quotes it may start with. */
function words(text: string): string[] {
  return text.split(/\s+/).map(word => word.replace(/^[([<"']+/, ''))
}

/** Whether a text has a web address in it. A name with a period in it ("No.2") is not one. */
export function hasAddress(text: string): boolean {
  return words(text.toLowerCase()).some(word => word.includes('://') || word.startsWith('www.') || word.startsWith('mailto:'))
}

/** Whether a part of a path ends as a file's name does: "take.wav" but not "No.2". */
function namesFile(part: string): boolean {
  return /[^]\.[A-Za-z][^.]*$/.test(part)
}

/**
 * Whether a text has a file's path in it. A slash alone makes none: "mid/side", "24/7" and "/pad"
 * are words, and "/take.wav" is a file.
 */
export function hasPath(text: string): boolean {
  return words(text).some((word) => {
    const parts = word.split(/[/\\]/)
    return /^[A-Za-z]:[/\\]/.test(word)
      || word.split('\\').length > 2
      || (parts.length > 1 && (parts.includes('..') || parts[0] === '.' || parts[0] === '~'))
      || (word.startsWith('/') && (parts.filter(Boolean).length > 1 || parts.some(namesFile)))
  })
}

const FIELD_NAMES: Record<PresetTextField, string> = {
  name: 'name', author: 'author', artist: 'artist name', description: 'description', tags: 'tags',
}

/** The longest file name Linux and macOS take, in bytes. */
const MAX_FILE_NAME_BYTES = 255

function nameFaults(name: string, device: PresetDeviceRule | undefined, rules: PresetRules): PresetFault[] {
  const fault = (code: FaultCode, message: string): PresetFault => ({ code, field: 'name', message })
  // The name is also the file's name, so what a file name cannot have on Windows is refused here.
  if (/[/\\:*?"<>|]/.test(name) || name.startsWith('.') || name.endsWith('.')) {
    return [fault('name-characters', 'The name cannot have any of / \\ : * ? " < > | in it, or start or end with a period.')]
  }
  if (RESERVED_FILE_NAMES.has((name.split('.')[0] ?? '').toUpperCase())) {
    return [fault('name-characters', 'Windows keeps this name for itself. Please choose another.')]
  }
  const fileName = presetFileName({ name, device: device?.id ?? '' })
  if (new TextEncoder().encode(fileName).length > MAX_FILE_NAME_BYTES) {
    return [fault('text-long', 'The name is too long for a file name.')]
  }
  const key = presetKey(name)
  if (!key) return [fault('name-letters', 'The name needs at least one letter from a to z or a digit.')]
  // In a list, a preset called Reverb and the device Reverb would look the same.
  if (rules.devices.some(known => known.name.toLowerCase() === name.toLowerCase())) {
    return [fault('name-device', "This is the name of one of Suhina's devices. Please choose another name.")]
  }
  if (device?.presets.some(taken => presetKey(taken) === key)) {
    return [fault('name-taken', `Suhina already has a ${device.name} preset with this name.`)]
  }
  return []
}

/**
 * A text as the file has it. Spaces of other widths, which some keyboards give, look the same as
 * ordinary ones and are not taken in a file's name.
 */
function withPlainSpaces(text: string): string {
  return text.replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
}

/** What is wrong with a preset's texts, the part a sender or a maintainer can correct. */
export function textFaults(given: PresetTexts, deviceId: string, rules: PresetRules): PresetFault[] {
  // Checked as the file will have them, so that nothing new is wrong once it is written.
  const texts: PresetTexts = {
    name: withPlainSpaces(given.name),
    author: withPlainSpaces(given.author),
    artist: withPlainSpaces(given.artist),
    description: withPlainSpaces(given.description),
    tags: given.tags.map(withPlainSpaces),
  }
  const faults: PresetFault[] = []
  const check = (field: Exclude<PresetTextField, 'tags'>, required: boolean) => {
    const text = texts[field]
    const most = rules.text[field]
    if (!text.trim()) {
      if (required) faults.push({ code: 'text-missing', field, message: `The preset needs ${field === 'author' ? 'an author' : 'a name'}.` })
    } else if (hasHidden(text)) {
      faults.push({ code: 'text-hidden', field, message: `The ${FIELD_NAMES[field]} has a character that cannot be seen. Some emoji have them too.` })
    } else if (textLength(text.trim()) > most) {
      faults.push({ code: 'text-long', field, message: `The ${FIELD_NAMES[field]} can have at most ${most} characters.` })
    } else if (hasAddress(text)) {
      faults.push({ code: 'text-address', field, message: `The ${FIELD_NAMES[field]} has a web address in it. Please take it out.` })
    } else if (hasPath(text)) {
      faults.push({ code: 'text-path', field, message: `The ${FIELD_NAMES[field]} has a path to a file in it. Please take it out.` })
    } else if (field === 'name') {
      faults.push(...nameFaults(text.trim(), rules.devices.find(device => device.id === deviceId), rules))
    }
  }
  check('name', true)
  check('author', true)
  check('artist', false)
  check('description', false)

  const tag = (code: FaultCode, message: string) => faults.push({ code, field: 'tags', message })
  const { tags } = texts
  if (!tags.length) tag('text-missing', 'The preset needs at least one tag.')
  else if (tags.length > rules.text.tags) tag('tags-many', `A preset can have at most ${rules.text.tags} tags.`)
  else if (tags.some(hasHidden)) tag('text-hidden', 'A tag has a character that cannot be seen. Some emoji have them too.')
  else if (tags.some(text => !text.trim())) tag('text-missing', 'A tag is empty.')
  else if (tags.some(text => textLength(text.trim()) > rules.text.tag)) tag('text-long', `A tag can have at most ${rules.text.tag} characters.`)
  else if (tags.some(hasAddress)) tag('text-address', 'A tag has a web address in it. Please take it out.')
  else if (tags.some(hasPath)) tag('text-path', 'A tag has a path to a file in it. Please take it out.')
  else if (new Set(tags.map(text => text.trim().toLowerCase())).size !== tags.length) tag('tag-twice', 'The same tag is there twice.')
  return faults
}

/**
 * What is wrong with a preset that can still be edited: its texts, and the size of the file it
 * becomes. That file can be larger than the one it came from, since it is written with line breaks
 * and with the texts as they are now.
 */
export function draftFaults(draft: PresetDraft, rules: PresetRules): PresetFault[] {
  const faults = textFaults(draft, draft.device, rules)
  if (new TextEncoder().encode(writePreset(draft)).length > rules.maxFileBytes) {
    faults.push({ code: 'too-large', field: 'file', message: `The preset is too large. It can be at most ${rules.maxFileBytes} bytes.` })
  }
  return faults
}

/** The presets of one submission whose names collide, by their place in `drafts`. */
export function nameClashes(drafts: readonly (Pick<PresetDraft, 'name' | 'device'> | null)[]): Set<number> {
  const seen = new Map<string, number>()
  const clashes = new Set<number>()
  drafts.forEach((draft, index) => {
    const key = draft ? presetKey(draft.name) : ''
    if (!draft || !key) return
    const id = `${draft.device}/${key}`
    const first = seen.get(id)
    if (first === undefined) seen.set(id, index)
    else clashes.add(first).add(index)
  })
  return clashes
}

export const NAME_TWICE: PresetFault = {
  code: 'name-twice', field: 'name', message: 'Another preset here has the same name and device.',
}

// ---------------------------------------------------------------------------------------------
// The file

const FIELDS = new Set(['format', 'version', 'device', 'role', 'name', 'author', 'artist', 'description', 'tags', 'params', 'file'])

function decode(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

function fileFault(file: string, device: PresetDeviceRule): PresetFault | null {
  if (device.files.includes(file)) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(file) || /^www\./i.test(file)) {
    return { code: 'file-address', field: 'file', message: 'The preset names a web address. A preset can only use a file that comes with Suhina.' }
  }
  if (file.startsWith('builtin:')) {
    return { code: 'file-unknown', field: 'file', message: `The preset names a file that does not come with ${device.name}.` }
  }
  return { code: 'file-path', field: 'file', message: 'The preset uses a file from your computer. For now only presets that use the files that come with Suhina can be sent.' }
}

function paramFaults(params: Map<string, Json>, device: PresetDeviceRule): PresetFault[] {
  const faults: PresetFault[] = []
  const fault = (code: FaultCode, message: string) => faults.push({ code, field: 'params', message })
  const known = new Map(device.params.map(param => [param.id, param]))
  const unknown = [...params.keys()].filter(id => !known.has(id))
  const missing = device.params.filter(param => !params.has(param.id)).map(param => param.id)
  const again = 'Open the preset in the newest Suhina, save it again and choose the new file.'
  if (unknown.length) fault('params-unknown', `${device.name} has no such values: ${some(unknown)}. ${again}`)
  if (missing.length) fault('params-missing', `Values of ${device.name} are missing: ${some(missing)}. ${again}`)
  const notNumbers: string[] = []
  const outside: string[] = []
  for (const [id, value] of params) {
    const rule = known.get(id)
    if (!rule) continue
    if (value.kind !== 'number' || value.text.length > 32) notNumbers.push(id)
    else {
      const read = Number(value.text)
      if (!(read >= rule.min && read <= rule.max)) outside.push(`${id} is ${shown(value.text)} (allowed: ${rule.min} to ${rule.max})`)
    }
  }
  if (notNumbers.length) fault('param-number', `These values are not numbers: ${some(notNumbers)}.`)
  if (outside.length) {
    const more = outside.length > 3 ? ` and ${outside.length - 3} more` : ''
    fault('param-range', `Outside the allowed range: ${outside.slice(0, 3).join(', ')}${more}.`)
  }
  return faults
}

/** Reads a preset file. Nothing in it is trusted, and every fault found is told. */
export function readPreset(bytes: Uint8Array, rules: PresetRules): PresetReading {
  const refuse = (code: FaultCode, message: string, field = 'file'): PresetReading =>
    ({ draft: null, faults: [{ code, field, message }] })

  if (!bytes.length) return refuse('empty', 'The file is empty.')
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return refuse('zip', 'This is a zip file, not a preset.')
  if (bytes.length > rules.maxFileBytes) {
    return refuse('too-large', `The file is too large. A preset can be at most ${rules.maxFileBytes} bytes.`)
  }
  const source = decode(bytes)
  if (source === null) return refuse('not-json', 'This is not a preset file from Suhina.')
  let root: Json
  try {
    root = parseStrictJson(source)
  } catch (cause) {
    if (!(cause instanceof JsonFault)) throw cause
    if (cause.code === 'duplicate-key') return refuse('duplicate-key', `The file has the same field twice: ${shown(cause.message)}.`)
    if (cause.code === 'too-deep') return refuse('too-deep', 'The file has more levels inside each other than a preset has.')
    return refuse('not-json', 'This is not a preset file from Suhina, or it is damaged.')
  }
  if (root.kind !== 'object') return refuse('not-a-preset', 'This is not a preset file from Suhina.')
  const fields = root.entries
  const text = (field: string): string | null => {
    const value = fields.get(field)
    return value?.kind === 'string' ? value.text : null
  }
  const format = text('format')
  if (format === 'suhina-device-group') {
    return refuse('drum-kit', 'This is a drum kit preset. For now only presets of one device can be sent.')
  }
  if (format !== 'suhina-preset') return refuse('not-a-preset', 'This is not a preset file from Suhina.')

  const deviceId = text('device')
  // Told before anything that saving again could correct, since that would not help.
  if (deviceId === 'instrument') return refuse('instrument', 'Instrument presets cannot be sent yet.', 'device')
  const versionField = fields.get('version')
  const version = versionField?.kind === 'number' && /^[0-9]{1,9}$/.test(versionField.text) ? Number(versionField.text) : null
  if (version === null || !rules.presetVersions.includes(version)) {
    return refuse('version', 'This preset is from an older or newer Suhina. Open it in the newest Suhina, save it again and choose the new file.', 'version')
  }
  const device = rules.devices.find(rule => rule.id === deviceId)
  if (!device) {
    return refuse('device', deviceId === null ? 'The preset does not say which device it is for.'
      : `Suhina has no device called ${shown(deviceId)}.`, 'device')
  }

  const faults: PresetFault[] = []
  const wrong = (field: string) => faults.push({ code: 'field-type', field, message: `The field ${field} is not what a preset has there.` })
  const unknown = [...fields.keys()].filter(field => !FIELDS.has(field))
  if (unknown.length) {
    faults.push({ code: 'unknown-field', field: 'file', message: `The file has fields a preset does not have: ${some(unknown)}.` })
  }
  if (text('role') !== device.role) {
    faults.push({ code: 'role', field: 'role', message: `The preset does not have the role of ${device.name}.` })
  }
  for (const field of ['name', 'author', 'artist', 'description', 'file']) {
    if (fields.has(field) && text(field) === null) wrong(field)
  }
  const tags: string[] = []
  const tagField = fields.get('tags')
  if (tagField !== undefined) {
    if (tagField.kind !== 'list' || tagField.items.some(item => item.kind !== 'string')) wrong('tags')
    else for (const item of tagField.items) if (item.kind === 'string') tags.push(item.text)
  }
  const params = fields.get('params')
  if (params?.kind !== 'object') wrong('params')
  else faults.push(...paramFaults(params.entries, device))
  const file = text('file')
  const badFile = file === null ? null : fileFault(file, device)
  if (badFile) faults.push(badFile)
  if (faults.length || params?.kind !== 'object') return { draft: null, faults }

  const draft: PresetDraft = {
    version,
    device: device.id,
    role: device.role,
    name: text('name') ?? '',
    author: text('author') ?? '',
    artist: text('artist') ?? '',
    description: text('description') ?? '',
    tags,
    params: [...params.entries].map(([id, value]) => ({ id, value: value.kind === 'number' ? value.text : '' })),
    file,
  }
  return { draft, faults: draftFaults(draft, rules) }
}

/** Reads back a file `writePreset` wrote. For files that passed the check once: it checks nothing. */
export function readWritten(file: string): PresetDraft {
  const root = parseStrictJson(file)
  const fields = root.kind === 'object' ? root.entries : new Map<string, Json>()
  const text = (field: string): string => {
    const value = fields.get(field)
    return value?.kind === 'string' || value?.kind === 'number' ? value.text : ''
  }
  const tags = fields.get('tags')
  const params = fields.get('params')
  return {
    version: Number(text('version')),
    device: text('device'),
    role: text('role'),
    name: text('name'),
    author: text('author'),
    artist: text('artist'),
    description: text('description'),
    tags: tags?.kind === 'list' ? tags.items.flatMap(tag => (tag.kind === 'string' ? [tag.text] : [])) : [],
    params: params?.kind === 'object'
      ? [...params.entries].map(([id, value]) => ({ id, value: value.kind === 'number' ? value.text : '' })) : [],
    file: fields.has('file') ? text('file') : null,
  }
}

/** The preset as a file: the known fields only, in one order, with the values as they were given. */
export function writePreset(draft: PresetDraft): string {
  const quote = (text: string) => JSON.stringify(withPlainSpaces(text).trim())
  const lines = [
    '  "format": "suhina-preset"',
    `  "version": ${draft.version}`,
    `  "device": ${quote(draft.device)}`,
    `  "role": ${quote(draft.role)}`,
    `  "name": ${quote(draft.name)}`,
    `  "author": ${quote(draft.author)}`,
  ]
  if (draft.artist.trim()) lines.push(`  "artist": ${quote(draft.artist)}`)
  if (draft.description.trim()) lines.push(`  "description": ${quote(draft.description)}`)
  lines.push(`  "tags": [${draft.tags.map(tag => `\n    ${quote(tag)}`).join(',')}\n  ]`)
  lines.push(`  "params": {${draft.params.map(({ id, value }) => `\n    ${JSON.stringify(id)}: ${value}`).join(',')}\n  }`)
  if (draft.file !== null) lines.push(`  "file": ${JSON.stringify(draft.file)}`)
  return `{\n${lines.join(',\n')}\n}\n`
}

export type PresetCheck =
  | { ok: true; draft: PresetDraft; text: string }
  | { ok: false; faults: PresetFault[] }

/** The whole check: the file reads without a fault, and so does the clean file written from it. */
export function checkPreset(bytes: Uint8Array, rules: PresetRules): PresetCheck {
  const first = readPreset(bytes, rules)
  if (!first.draft || first.faults.length) return { ok: false, faults: first.faults }
  const text = writePreset(first.draft)
  const second = readPreset(new TextEncoder().encode(text), rules)
  if (!second.draft || second.faults.length) return { ok: false, faults: second.faults }
  return { ok: true, draft: second.draft, text }
}
