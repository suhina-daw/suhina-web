/** The part of Cloudflare Turnstile's browser API the report form uses. */
export interface TurnstileApi<Host = HTMLElement> {
  render(
    container: Host,
    options: {
      sitekey: string
      action: string
      callback: (token: string) => void
      'expired-callback'?: () => void
      'error-callback'?: () => void
    },
  ): string
  reset(widgetId: string): void
  remove(widgetId: string): void
}

/**
 * Keeps one verification widget in the element the form shows it in. A widget belongs to its
 * element: when the form leaves the page (a sent report, the question tab) the widget goes with
 * it, and the form that comes back gets a new one.
 */
export function turnstileWidget<Host = HTMLElement>(options: {
  sitekey: string
  api: () => TurnstileApi<Host> | undefined
  onToken: (token: string) => void
}) {
  let shown: { host: Host; id: string } | null = null

  function hide() {
    if (shown === null) return
    options.api()?.remove(shown.id)
    shown = null
    options.onToken('')
  }

  return {
    /** Shows the widget in `host`; `null` while the form is not on the page. */
    showIn(host: Host | null) {
      if (shown !== null && shown.host === host) return
      hide()
      const api = options.api()
      if (!options.sitekey || host === null || !api) return
      const id = api.render(host, {
        sitekey: options.sitekey,
        action: 'report',
        callback: options.onToken,
        'expired-callback': () => options.onToken(''),
        'error-callback': () => options.onToken(''),
      })
      shown = { host, id }
    },
    /** Asks for a new verification in the widget shown: a token is good for one report. */
    renew() {
      if (shown === null) return
      options.onToken('')
      options.api()?.reset(shown.id)
    },
  }
}
