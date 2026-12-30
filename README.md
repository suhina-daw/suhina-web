# Suhina web

The Suhina product website at [suhina.org](https://suhina.org): the product page, a beginner guide and searchable references for Suhina's settings and keyboard shortcuts. Built with Vue 3, TypeScript, Vite and plain CSS.

## Development

Requires Node.js 22.12+ and npm.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173. Vite provides hot reload. Stop a server with Ctrl+C.

```sh
npm run build       # Type-check, build to dist/ and prerender every page
npm run preview     # Serve the production build at http://127.0.0.1:4173
npm test            # Data validation, search and prerender checks (Node 22.12+)
python -m unittest discover -s scripts -p "test_*.py"
```

The output is static: `dist/` is published to GitHub Pages, with no server or backend. Vite's `base` option can be set when deploying under a subdirectory; the settings URL and brand assets follow it. The canonical URLs, link-preview tags, `sitemap.xml` and `robots.txt` use the published address in `src/data/site.ts`, so a deployment elsewhere changes it there.

The build renders each page's HTML in Node (`src/entry-server.ts`, `scripts/prerender.ts`), so the published files already contain their text, including every settings explanation and shortcut, for search engines, link previews and readers without JavaScript. The browser then renders the same page over it. A new page goes in `sitePages` in `src/data/pages.ts`, which makes it a build entry, prerenders it and lists it in the sitemap. Code that runs while a page renders must not touch `window` or `document` unguarded, since the prerender has neither.

## Pages

- `/`: the product page (`ProductHome.vue`), with the pre-alpha nightly downloads.
- `/guide/`: getting started and audio setup.
- `/settings/`: every documented setting, searchable and filtered by Settings page. `?category=<page id>` and `?q=<words>` open it filtered; links to pages Suhina has since renamed (such as `General`) land on the page that replaced them.
- `/shortcuts/`: every default-bound and window action, per operating system and keymap preset.
- `/report/`: the form for bug reports and feature requests.
- `/presets/`: the form for sending presets to Suhina's collection. It is in `unlistedPages` in `src/data/pages.ts`: nothing links to it, the sitemap leaves it out and search engines are asked not to list it, until the server that receives it takes presets. Then take it out of that list and link it from the header or footer.

Old `/#settings`, `/#shortcuts`, `/#guide` and `/#first-sound` links redirect to these pages.

## Nightly downloads

Windows and Linux are required for every nightly. macOS can be missing when the build fails or GitHub has no Mac runner available. The prerendered Mac link opens the nightly notes, which point to the last available Mac build when needed.

As the download section approaches the viewport, the browser checks the five most recent GitHub releases once. If a dated nightly contains the uploaded Mac archive, the page links directly to the newest such archive and shows its date and a separate link to its checksums. The dated URL keeps working when the rolling nightly changes. If no match is found or the request fails, the notes link stays in place.

## Structure

- `src/components/`: the header, sidebar, product page, guide and the two references.
- `src/data/pages.ts`: the list of pages and their URLs.
- `src/data/settings.ts`, `src/data/shortcuts.ts`: validation of the reference data, the names and order of Settings pages and shortcut categories, and search.
- `src/data/preset-check.ts`: checks a preset file against Suhina's rules. The server that receives the form runs an exact copy of this file, and of its cases in `src/data/preset-cases.ts`, so change it here first and then copy it there.
- `src/data/zip.ts`: takes presets out of a zip in the sender's browser, with limits it enforces itself. The server is never sent a zip.
- `src/data/presets.ts`: what the preset form does with the chosen files.
- `src/styles/form.css`: the look both forms share.
- `src/data/site.ts`: the published address, head tags, sitemap and robots.txt.
- `src/styles/main.css`: shared CSS and responsive design tokens.
- `public/settings.json`, `public/shortcuts.json`, `public/preset-rules.json`: the reference data and the preset form's rules, generated from Suhina's main branch (below); never edit them by hand.
- `scripts/import-main-settings.ts`: the importer the sync workflow runs.

## Where the reference content comes from

The settings and shortcut explanations are written and reviewed in the Suhina repository, next to the code they describe: `docs/guide-data/settings.json` and `docs/guide-data/shortcuts.json` on `suhina-daw/suhina-daw` `main`, with coverage tests there. This repository does not review that prose again or keep a second copy of it.

The **Follow DAW main settings** workflow (`.github/workflows/sync-settings.yml`) reads those two files and the preset rules (below) from DAW `main` about every 30 minutes, validates them, runs the tests and build, commits changed data with its source commit in the `public/*-source.json` file beside it, and publishes. Invalid data fails the run and leaves the published site as it was, so **a failing run means the site has stopped following Suhina**. The workflow then opens an issue titled *The website stopped following Suhina main* and closes it again once a run succeeds; read the failing run's log. If publishing fails after a data commit, run the workflow on `main` with `retry_publish` selected.

Suhina names each setting's Settings page by an id (`Projects`, `ClipEditor`, …) and each shortcut's category by name. The website knows their display names and order (`pages` in `src/data/settings.ts`, `shortcutCategories` in `src/data/shortcuts.ts`, matching `Page::ALL` in Suhina's `crates/ui/src/settings/settings_view.rs`). When Suhina adds or renames one, the data still loads: an unknown page is named from its id and listed last. Add it to the list to give it its own name and place, and add a renamed page to `formerPages` so old links keep working.

The preset form's rules come the same way from `docs/guide-data/preset-rules.json`: the devices, their values and ranges, the files that ship with them, the names already taken and the limits on texts and sizes. Never write that list by hand. Until Suhina exports the file, the form says that it is not open yet. Rules that ask for more than the form's server takes (`HARD_LIMITS` in `src/data/preset-check.ts`) fail the run like any other invalid data.

`workInProgress: true` on a setting shows a yellow Work in progress pill; it marks an unfinished feature, not unfinished documentation, and search finds it by those words.

`scripts/sync-settings.py` and `settings-help.json` are the website's original settings exporter and help text from before the content moved to the Suhina repository. Nothing reads them any more; they are kept for history.

## Publishing

See [docs/publishing.md](docs/publishing.md): the Pages workflow, the domain and DNS, Search Console and Bing, and recovery steps. Pushes to `main` publish after the tests and build pass; pull requests run the same checks without publishing.

The remaining documents record how the site came about: [the product page review](docs/product-homepage.md), [the documentation data plan](docs/documentation-data-plan.md) and [the first settings review](docs/settings-review.md).

## License and repository

Website-owned code and content are GPL-3.0-or-later; see LICENSE and NOTICE. Third-party materials keep their own licenses. The repository is public at `https://github.com/suhina-daw/suhina-web` and uses `main`.
