import assert from 'node:assert/strict'
import test from 'node:test'
import { downloads, macNightly, repository } from './home.ts'

const archive = { name: 'suhina-nightly-macos-universal.tar.gz', state: 'uploaded' }
const build = { tag_name: 'nightly-20261228', draft: false, assets: [archive] }

test('a missing Mac build falls back to the previous archive, even on the same day', () => {
  const mac = macNightly([
    { ...build, tag_name: 'nightly', assets: [] },
    { ...build, tag_name: 'nightly-20261228-2', assets: [{ ...archive, name: archive.name + '.sha256' }] },
    build,
    { ...build, tag_name: 'nightly-20261227' },
  ])
  assert.equal(mac?.notes, `${repository}/releases/tag/nightly-20261228`)
  assert.equal(downloads(mac)[1].href, `${repository}/releases/download/nightly-20261228/${archive.name}`)
  assert.match(downloads(mac)[1].detail, /2026-12-28/)
})

test('the newest dated Mac build wins once uploaded, even when the rolling tag also has it', () => {
  const mac = macNightly([{ ...build, tag_name: 'nightly' }, { ...build, tag_name: 'nightly-20261228-2' }, build])
  assert.equal(mac?.href, `${repository}/releases/download/nightly-20261228-2/${archive.name}`)
})

test('unverified builds leave a link to the nightly notes and preserve the other downloads', () => {
  for (const releases of [null, {}, [], [
    null, { ...build, tag_name: '../other' }, { ...build, tag_name: 'v1' }, { ...build, draft: true },
    { ...build, assets: {} }, { ...build, assets: [null, { ...archive, state: 'starter' }] },
  ]]) {
    const [windows, mac, linux] = downloads(macNightly(releases))
    assert.equal(mac.href, `${repository}/releases/tag/nightly`)
    assert.equal(mac.action, 'View builds')
    assert.equal(windows.href, `${repository}/releases/download/nightly/suhina-nightly-windows-x86_64.zip`)
    assert.equal(linux.href, `${repository}/releases/download/nightly/suhina-nightly-linux-x86_64.tar.gz`)
  }
})
