import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BUILD_LINE_REGEX,
  contactError,
  formApiUrl,
  inferOsFromBuild,
  mapSubmitError,
  parsePrefillBuild,
  reportApiUrl,
} from './report.ts'

test('parsePrefillBuild accepts only valid Suhina build lines', () => {
  const valid = 'Suhina 0.0.1 build 20261130+a15ad35 (windows x86_64)'
  assert.equal(parsePrefillBuild(`?build=${encodeURIComponent(valid)}`), valid)
  assert.equal(parsePrefillBuild('?build=not-a-valid-build'), '')
  assert.equal(parsePrefillBuild('?build='), '')
  assert.equal(parsePrefillBuild(''), '')
  assert.equal(BUILD_LINE_REGEX.test(valid), true)
})

test('inferOsFromBuild extracts platform from valid build lines', () => {
  assert.equal(
    inferOsFromBuild('Suhina 0.0.1 build 20261130+a15ad35 (windows x86_64)'),
    'windows',
  )
  assert.equal(
    inferOsFromBuild('Suhina 0.0.1 build 20261130+a15ad35 (linux aarch64)'),
    'linux',
  )
  assert.equal(
    inferOsFromBuild('Suhina 0.0.1 build 20261130+a15ad35 (freebsd x86_64)'),
    'other',
  )
  assert.equal(inferOsFromBuild('invalid'), null)
})

test('reportApiUrl strips trailing slashes, falls back on empty string, and appends /api/report', () => {
  assert.equal(reportApiUrl(), 'https://report.suhina.org/api/report')
  assert.equal(reportApiUrl(''), 'https://report.suhina.org/api/report')
  assert.equal(reportApiUrl('   '), 'https://report.suhina.org/api/report')
  assert.equal(
    reportApiUrl('https://report.suhina.org/'),
    'https://report.suhina.org/api/report',
  )
})

test('mapSubmitError returns clear messages for 400, 403, 413, and 429', () => {
  const e400 = mapSubmitError(400, { fields: { title: ['Too short'] } })
  assert.deepEqual(e400.fields, { title: ['Too short'] })
  assert.match(e400.message, /highlighted fields/i)

  assert.match(mapSubmitError(403, null).message, /verification/i)
  assert.match(mapSubmitError(413, null).message, /too large/i)
  assert.match(mapSubmitError(429, null).message, /try again later/i)
})

test('a contact is checked only when one is given', () => {
  assert.equal(contactError('none', 'anything'), null)
  assert.equal(contactError('email', ' me@example.com '), null)
  assert.match(contactError('email', 'me at example') ?? '', /email address/)
  assert.equal(contactError('discord', 'some.name_1'), null)
  assert.match(contactError('discord', 'Some..Name') ?? '', /Discord username/)
})

test('both forms send to the same server', () => {
  assert.equal(formApiUrl('presets', 'https://forms.example/'), 'https://forms.example/api/presets')
  assert.equal(formApiUrl('report'), reportApiUrl())
})
