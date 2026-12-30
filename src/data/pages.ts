export type SitePage = 'home' | 'guide' | 'settings' | 'shortcuts' | 'report' | 'presets'

/** Every page the site publishes: each one is a build entry and is prerendered. */
export const sitePages: readonly SitePage[] = ['home', 'guide', 'settings', 'shortcuts', 'report', 'presets']

/**
 * Pages that are published but not announced: nothing links to them, the sitemap leaves them out and
 * search engines are asked not to list them. The preset form is here until its server takes presets.
 */
export const unlistedPages: readonly SitePage[] = ['presets']

/** The HTML entry file of a page, relative to the project root and to `dist`. */
export function pageEntry(page: SitePage): string {
  return page === 'home' ? 'index.html' : `${page}/index.html`
}

export function resolvePage(pathname: string, base = '/'): SitePage {
  const relative = pathname.startsWith(base) ? pathname.slice(base.length) : pathname
  const path = relative.replace(/^\/+|\/+$/g, '').replace(/\/index\.html$/, '')
  if (path === 'guide' || path === 'settings' || path === 'shortcuts' || path === 'report' || path === 'presets') return path
  return 'home'
}

export function pageUrl(page: SitePage, base = '/'): string {
  return page === 'home' ? base : `${base}${page}/`
}

export function legacyGuideUrl(pathname: string, hash: string, base = '/'): string | undefined {
  if (resolvePage(pathname, base) !== 'home') return undefined
  const chapters: Record<string, SitePage> = {
    '#settings': 'settings', '#shortcuts': 'shortcuts', '#guide': 'guide', '#first-sound': 'guide', '#workflow': 'guide',
  }
  const destination = chapters[hash]
  return destination ? pageUrl(destination, base) + (hash === '#first-sound' ? hash : '') : undefined
}
