// What the preset form does with the files a sender chooses, apart from showing them.
import {
  NAME_TWICE, TEXT_FIELDS, nameClashes, parsePresetRules, readPreset, textFaults, writePreset,
} from './preset-check.ts'
import type { PresetDraft, PresetFault, PresetRules } from './preset-check.ts'
import { MAX_ZIP_BYTES, isZip, readZip } from './zip.ts'

/** One chosen preset. `draft` is `null` when the file itself is at fault and can only be removed. */
export interface PresetRow {
  key: number
  fileName: string
  draft: PresetDraft | null
  /** The faults of the file. Those of the texts are found again after each edit, by `rowFaults`. */
  fileFaults: PresetFault[]
  /** The tags as the sender types them, separated by commas. */
  tagText: string
  /** What the server said of this preset, until it is edited. */
  serverFaults: PresetFault[]
}

/** Something about a chosen file as a whole: a zip that did not open, or files that were left out. */
export interface FileNotice {
  fileName: string
  message: string
  /** Whether nothing of the file was added. */
  refused: boolean
}

/** The parts of a browser's `File` this needs. */
export interface ChosenFile {
  name: string
  size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface AddedFiles {
  rows: PresetRow[]
  notices: FileNotice[]
}

export class RulesNotPublished extends Error {}

/** Loads the rules the site follows from Suhina. They are not there before Suhina exports them. */
export async function loadPresetRules(url: string, fetchFn: typeof fetch = fetch): Promise<PresetRules> {
  const response = await fetchFn(url)
  if (response.status === 404) throw new RulesNotPublished()
  if (!response.ok) throw new Error(`Preset rules request failed: ${response.status}`)
  return parsePresetRules(await response.json())
}

let nextKey = 1

export function presetRow(fileName: string, bytes: Uint8Array | null, rules: PresetRules): PresetRow {
  const reading = bytes === null
    ? {
        draft: null,
        faults: [{ code: 'too-large' as const, field: 'file', message: `The file is too large. A preset can be at most ${rules.maxFileBytes} bytes.` }],
      }
    : readPreset(bytes, rules)
  return {
    key: nextKey++,
    fileName,
    draft: reading.draft,
    fileFaults: reading.draft ? [] : reading.faults,
    tagText: reading.draft?.tags.join(', ') ?? '',
    serverFaults: [],
  }
}

function names(files: readonly string[]): string {
  const first = files.slice(0, 5).join(', ')
  return files.length > 5 ? `${first} and ${files.length - 5} more` : first
}

/** Reads the chosen files, zips among them, and checks each preset. `room` is how many more fit. */
export async function readChosenFiles(files: readonly ChosenFile[], room: number, rules: PresetRules): Promise<AddedFiles> {
  const rows: PresetRow[] = []
  const notices: FileNotice[] = []
  const left: string[] = []
  const add = (name: string, bytes: Uint8Array | null) => {
    if (rows.length < room) rows.push(presetRow(name, bytes, rules))
    else left.push(name)
  }
  for (const file of files) {
    // Nothing larger than the largest zip is even read into memory.
    if (file.size > MAX_ZIP_BYTES) {
      const zip = /\.zip$/i.test(file.name)
      if (zip) notices.push({ fileName: file.name, message: 'The zip file is too large. It can be at most 2 MB.', refused: true })
      else add(file.name, null)
      continue
    }
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      notices.push({ fileName: file.name, message: 'The browser could not read this file. Please choose it again.', refused: true })
      continue
    }
    if (!isZip(bytes)) {
      add(file.name, bytes)
      continue
    }
    const zip = await readZip(bytes, { fileBytes: rules.maxFileBytes, files: rules.maxFiles })
    if (!zip.ok) {
      notices.push({ fileName: file.name, message: zip.message, refused: true })
    } else if (!zip.files.length) {
      notices.push({ fileName: file.name, message: 'There are no presets in this zip file.', refused: true })
    } else {
      for (const entry of zip.files) add(entry.name, entry.bytes)
      if (zip.skipped.length) {
        notices.push({ fileName: file.name, message: `These files are not presets and were left out: ${names(zip.skipped)}.`, refused: false })
      }
    }
  }
  if (left.length) {
    notices.push({ fileName: '', message: `At most ${rules.maxFiles} presets can be sent at once. These were left out: ${names(left)}.`, refused: true })
  }
  return { rows, notices }
}

/** The tags in a text with commas between them. */
export function splitTags(text: string): string[] {
  return text.split(',').map(tag => tag.trim()).filter(Boolean)
}

/** Every fault of every row, in the rows' order. */
export function allFaults(rows: readonly PresetRow[], rules: PresetRules): PresetFault[][] {
  const clashes = nameClashes(rows.map(row => row.draft))
  return rows.map((row, index) => {
    if (!row.draft) return row.fileFaults
    const faults = [...textFaults(row.draft, row.draft.device, rules), ...(clashes.has(index) ? [NAME_TWICE] : [])]
    const known = new Set(faults.map(fault => fault.message))
    return [...faults, ...row.serverFaults.filter(fault => !known.has(fault.message))]
  })
}

/** The files to send, as they are after the sender's edits. */
export function presetTexts(rows: readonly PresetRow[]): string[] {
  return rows.flatMap(row => (row.draft ? [writePreset(row.draft)] : []))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export interface PresetSubmitError {
  message: string
  fields: Record<string, string[]>
  /** The faults the server found, by the preset's place in the submission. */
  presets: Map<number, PresetFault[]>
}

/** What to tell the sender when the server did not take the presets. */
export function presetSubmitError(status: number, body: unknown): PresetSubmitError {
  const fields: Record<string, string[]> = {}
  const presets = new Map<number, PresetFault[]>()
  if (isRecord(body) && isRecord(body['fields'])) {
    for (const [field, messages] of Object.entries(body['fields'])) {
      if (Array.isArray(messages)) fields[field] = messages.filter((message): message is string => typeof message === 'string')
    }
  }
  if (isRecord(body) && Array.isArray(body['presets'])) {
    for (const entry of body['presets']) {
      if (!isRecord(entry) || typeof entry['index'] !== 'number' || !Array.isArray(entry['faults'])) continue
      presets.set(entry['index'], entry['faults'].flatMap((fault): PresetFault[] => {
        if (!isRecord(fault) || typeof fault['message'] !== 'string') return []
        const field = TEXT_FIELDS.find(name => name === fault['field']) ?? 'file'
        return [{ code: 'field-type', field, message: fault['message'] }]
      }))
    }
  }
  const messages: Record<number, string> = {
    400: 'Some of the presets or fields need a change. Please look at the notes beside them.',
    403: 'Human verification failed or expired. Please complete the check again.',
    413: 'The presets are too large to send together. Please send them in two parts.',
    429: 'Too many presets were sent recently. Please try again later.',
  }
  return { message: messages[status] ?? 'Could not send your presets right now. Please try again later.', fields, presets }
}
