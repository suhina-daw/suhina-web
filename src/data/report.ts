export const BUILD_LINE_REGEX =
  /^Suhina \S+ build \S+ \([a-z0-9_]+ [a-z0-9_]+\)$/

export const DISCORD_USERNAME_REGEX = /^(?!.*\.\.)[a-z0-9_.]{2,32}$/
export const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const MAX_SCREENSHOT_COUNT = 3
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024
export const ALLOWED_SCREENSHOT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
])

export type RequestMode = 'bug' | 'feature' | 'question'
export type ReportOs = 'windows' | 'macos' | 'linux' | 'other'
export type ContactChoice = 'none' | 'email' | 'discord'

export function validateScreenshotSelection(files: readonly File[]): string | null {
  if (files.length > MAX_SCREENSHOT_COUNT) {
    return `You can attach at most ${MAX_SCREENSHOT_COUNT} screenshots.`
  }
  for (const file of files) {
    if (file.size === 0) {
      return 'Empty image files cannot be attached.'
    }
    if (file.size > MAX_SCREENSHOT_BYTES) {
      return 'Each screenshot must be at most 5 MB.'
    }
    if (file.type && !ALLOWED_SCREENSHOT_TYPES.has(file.type)) {
      return 'Only PNG, JPEG, and WebP screenshots are allowed.'
    }
  }
  return null
}

export function parsePrefillBuild(search: string): string {
  const raw = new URLSearchParams(search).get('build')
  if (!raw) return ''
  const trimmed = raw.trim()
  if (trimmed.length > 200) return ''
  return BUILD_LINE_REGEX.test(trimmed) ? trimmed : ''
}

export function inferOsFromBuild(buildLine: string): ReportOs | null {
  const match = buildLine.match(/\(([a-z0-9_]+)\s+[a-z0-9_]+\)$/)
  if (!match) return null
  const os = match[1]
  if (os === 'windows' || os === 'macos' || os === 'linux') return os
  return 'other'
}

/** The address of one of the form server's routes. */
export function formApiUrl(route: 'report' | 'presets', base?: string): string {
  const trimmed = (base ?? '').trim().replace(/\/+$/, '')
  const cleaned = trimmed.length > 0 ? trimmed : 'https://report.suhina.org'
  return `${cleaned}/api/${route}`
}

export function reportApiUrl(base?: string): string {
  return formApiUrl('report', base)
}

/** What is wrong with the contact a sender gave, or `null`. */
export function contactError(choice: ContactChoice, value: string): string | null {
  const contact = value.trim()
  if (choice === 'email' && (!contact || contact.length > 254 || !SIMPLE_EMAIL_REGEX.test(contact))) {
    return 'Please enter a valid email address.'
  }
  if (choice === 'discord' && !DISCORD_USERNAME_REGEX.test(contact)) {
    return 'Discord username must be 2–32 lowercase letters, digits, _ or . (no consecutive dots).'
  }
  return null
}

export function mapSubmitError(
  status: number,
  body: unknown,
): { message: string; fields: Record<string, string[]> } {
  const fields: Record<string, string[]> = {}
  if (
    body &&
    typeof body === 'object' &&
    'fields' in body &&
    body.fields &&
    typeof body.fields === 'object'
  ) {
    for (const [key, val] of Object.entries(body.fields as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        const msgs = val.filter((v): v is string => typeof v === 'string')
        if (msgs.length > 0) fields[key] = msgs
      }
    }
  }

  if (status === 400) {
    return {
      message: 'Please check the highlighted fields and try again.',
      fields,
    }
  }
  if (status === 403) {
    return {
      message: 'Human verification failed or expired. Please complete the check again.',
      fields,
    }
  }
  if (status === 413) {
    return {
      message: 'Your report is too large (maximum 32 KB). Please shorten the description or steps.',
      fields,
    }
  }
  if (status === 429) {
    return {
      message: 'Too many bug reports were sent recently. Please try again later.',
      fields,
    }
  }
  return {
    message: 'Could not send your report right now. Please try again later.',
    fields,
  }
}
