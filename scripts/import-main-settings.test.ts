import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FIXTURE_RULES } from '../src/data/preset-cases.ts'
import { importMainSettings, validateExport } from './import-main-settings.ts'

const entries = JSON.parse(readFileSync(new URL('../public/settings.json', import.meta.url), 'utf8'))
test('native contract requires a supported schema and complete source-reviewed help', () => {
  assert.equal(validateExport({ schemaVersion: 1, entries }).length, entries.length)
  assert.throws(() => validateExport(entries), /schemaVersion/)
  assert.throws(() => validateExport({ schemaVersion: 2, entries }), /schemaVersion/)
  assert.throws(() => validateExport({ schemaVersion: 1, entries: [] }), /empty/)
  for (const patch of [{ helpStatus: 'needs-review' }, { description: '' }, { whenToChange: '' }, { sourceFingerprint: 'invalid' }]) {
    assert.throws(() => validateExport({ schemaVersion: 1, entries: [{ ...entries[0], ...patch }] }), /incomplete/)
  }
})

test('import uses only committed official main data and rejects another revision or repository', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'suhina-main-export-'))
  try {
    const source = join(temporary, 'native')
    const target = join(temporary, 'public')
    mkdirSync(source)
    mkdirSync(target)
    const git = (...args: string[]) => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim()
    git('init', '-b', 'main')
    git('config', 'user.name', 'Export tests')
    git('config', 'user.email', 'export-tests@example.invalid')
    git('remote', 'add', 'origin', 'https://github.com/suhina-daw/suhina-daw.git')
    mkdirSync(join(source, 'docs/guide-data'), { recursive: true })
    const nativeFile = join(source, 'docs/guide-data/settings.json')
    writeFileSync(nativeFile, JSON.stringify({ schemaVersion: 1, entries }))
    git('add', '.')
    git('commit', '-m', 'Source-reviewed export fixture')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    writeFileSync(join(target, 'settings.json'), '[]\n')
    // Uncommitted source edits are never imported.
    writeFileSync(nativeFile, '{"uncommitted":true}')
    assert.equal(importMainSettings(source, target), true)
    assert.equal(JSON.parse(readFileSync(join(target, 'settings.json'), 'utf8')).length, entries.length)
    const provenance = JSON.parse(readFileSync(join(target, 'settings-source.json'), 'utf8'))
    assert.equal(provenance.branch, 'main')
    assert.equal(provenance.commit, git('rev-parse', 'HEAD'))
    assert.equal(importMainSettings(source, target), false)
    const shortcutFile = join(source, 'docs/guide-data/shortcuts.json')
    const shortcutExport = { schemaVersion: 1, scope: 'default-and-window-actions', entries: [{
      id: 'test.action', name: 'Fixture action', category: 'Edit', description: 'Test description.',
      context: 'Test focus.', whenToUse: 'Test case.', platformNotes: 'Test platforms.',
      sourceFingerprint: 'a'.repeat(64), helpStatus: 'reviewed', bindings: Object.fromEntries(
        ['Select-first', 'Draw-first', 'Mouse-first'].map(preset => [preset, {
          windows: [['Ctrl', 'B']], linux: [['Ctrl', 'B']], macos: [['Cmd', 'B']],
        }])) }] }
    writeFileSync(shortcutFile, JSON.stringify(shortcutExport))
    git('add', 'docs/guide-data/shortcuts.json')
    git('commit', '-m', 'Add source-owned shortcut fixture')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    writeFileSync(shortcutFile, '{"dirty":true}')
    assert.equal(importMainSettings(source, target), true)
    assert.equal(JSON.parse(readFileSync(join(target, 'shortcuts.json'), 'utf8')).entries[0].id, 'test.action')
    assert.equal(JSON.parse(readFileSync(join(target, 'shortcuts-source.json'), 'utf8')).commit, git('rev-parse', 'HEAD'))
    assert.equal(importMainSettings(source, target), false)
    // The preset rules join once Suhina exports them, without the fields the site does not know.
    assert.equal(existsSync(join(target, 'preset-rules.json')), false)
    const presetFile = join(source, 'docs/guide-data/preset-rules.json')
    writeFileSync(presetFile, JSON.stringify({ ...FIXTURE_RULES, later: true }))
    git('add', 'docs/guide-data/preset-rules.json')
    git('commit', '-m', 'Add source-owned preset rules fixture')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    writeFileSync(presetFile, '{"dirty":true}')
    assert.equal(importMainSettings(source, target), true)
    assert.deepEqual(JSON.parse(readFileSync(join(target, 'preset-rules.json'), 'utf8')), FIXTURE_RULES)
    assert.equal(JSON.parse(readFileSync(join(target, 'preset-rules-source.json'), 'utf8')).commit, git('rev-parse', 'HEAD'))
    assert.equal(importMainSettings(source, target), false)
    const oldPresets = readFileSync(join(target, 'preset-rules.json'), 'utf8')
    writeFileSync(presetFile, JSON.stringify({ ...FIXTURE_RULES, maxFileBytes: 1_000_000 }))
    git('add', 'docs/guide-data/preset-rules.json')
    git('commit', '-m', 'Preset rules the server cannot take')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    assert.throws(() => importMainSettings(source, target), /maxFileBytes/)
    git('rm', 'docs/guide-data/preset-rules.json')
    git('commit', '-m', 'Source unexpectedly removes the preset rules')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    assert.throws(() => importMainSettings(source, target), /preset rules disappeared/)
    assert.equal(readFileSync(join(target, 'preset-rules.json'), 'utf8'), oldPresets)
    mkdirSync(join(source, 'docs/guide-data'), { recursive: true })
    writeFileSync(presetFile, JSON.stringify(FIXTURE_RULES))
    git('add', 'docs/guide-data/preset-rules.json')
    git('commit', '-m', 'Preset rules return')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    const oldSettings = readFileSync(join(target, 'settings.json'), 'utf8')
    const oldShortcuts = readFileSync(join(target, 'shortcuts.json'), 'utf8')
    writeFileSync(nativeFile, JSON.stringify({ schemaVersion: 1, entries: entries.map((row: object) => ({ ...row, note: 'Changed fixture' })) }))
    writeFileSync(shortcutFile, JSON.stringify({ ...shortcutExport, schemaVersion: 9 }))
    git('add', '.')
    git('commit', '-m', 'Invalid shortcut schema with changed settings')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    assert.throws(() => importMainSettings(source, target), /Unsupported/)
    assert.equal(readFileSync(join(target, 'settings.json'), 'utf8'), oldSettings)
    assert.equal(readFileSync(join(target, 'shortcuts.json'), 'utf8'), oldShortcuts)
    git('rm', 'docs/guide-data/shortcuts.json')
    git('commit', '-m', 'Source unexpectedly removes shortcut export')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    assert.throws(() => importMainSettings(source, target), /disappeared/)
    assert.equal(readFileSync(join(target, 'settings.json'), 'utf8'), oldSettings)
    git('commit', '--allow-empty', '-m', 'Unmerged revision')
    assert.throws(() => importMainSettings(source, target), /origin\/main/)
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('remote', 'set-url', 'origin', 'https://github.com/example/fork.git')
    assert.throws(() => importMainSettings(source, target), /official/)
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
})
