import assert from 'node:assert/strict'
import test from 'node:test'
import { turnstileWidget, type TurnstileApi } from './turnstile.ts'

/** A stand-in for Cloudflare's script: which widgets are on the page, and in which element. */
function fakeTurnstile() {
  const widgets = new Map<string, { host: string; solve: (token: string) => void }>()
  const resets: string[] = []
  let next = 0
  const api: TurnstileApi<string> = {
    render(host, options) {
      const id = `widget-${++next}`
      widgets.set(id, { host, solve: options.callback })
      return id
    },
    reset(id) {
      resets.push(id)
    },
    remove(id) {
      widgets.delete(id)
    },
  }
  return { api, widgets, resets }
}

function form(loaded = true) {
  const fake = fakeTurnstile()
  const state = { token: '', loaded }
  const widget = turnstileWidget<string>({
    sitekey: 'key',
    action: 'report',
    api: () => (state.loaded ? fake.api : undefined),
    onToken: (token) => {
      state.token = token
    },
  })
  return { ...fake, state, widget }
}

test('a form shown again after a sent report gets a new widget that can be completed', () => {
  const { widget, widgets, state } = form()
  widget.showIn('first form')
  widgets.get('widget-1')?.solve('first token')
  assert.equal(state.token, 'first token')

  widget.showIn(null)
  assert.equal(widgets.size, 0, 'the widget leaves with its form')
  assert.equal(state.token, '', 'a used token is not kept')

  widget.showIn('second form')
  assert.deepEqual([...widgets.values()].map((w) => w.host), ['second form'])
  widgets.get('widget-2')?.solve('second token')
  assert.equal(state.token, 'second token')
})

test('the same form keeps its widget and its token', () => {
  const { widget, widgets, state } = form()
  widget.showIn('form')
  widgets.get('widget-1')?.solve('token')
  widget.showIn('form')
  assert.deepEqual([...widgets.keys()], ['widget-1'])
  assert.equal(state.token, 'token')
})

test('the widget is shown once the script has loaded', () => {
  const { widget, widgets, state } = form(false)
  widget.showIn('form')
  assert.equal(widgets.size, 0)
  state.loaded = true
  widget.showIn('form')
  assert.equal(widgets.size, 1)
})

test('a refused verification is asked for again in the same widget', () => {
  const { widget, widgets, resets, state } = form()
  widget.showIn('form')
  widgets.get('widget-1')?.solve('token')
  widget.renew()
  assert.deepEqual(resets, ['widget-1'])
  assert.equal(state.token, '')
})
