# Development Environment

Getting the extension building, loaded in Chrome, and debuggable. The first-run steps and the command table live in [CONTRIBUTING.md](../CONTRIBUTING.md#-development-setup). This page covers what comes after: configuration, the three places code runs, and how to look at the data.

## Build setup

- **Node 18 or newer.** CI runs 18 and 20.
- `npm run dev` runs webpack in watch mode and writes to `chrome-extension-app/dist/`. The folder is cleaned on every build, so do not keep anything in it.
- Load `dist/` with **Load unpacked** at `chrome://extensions/`. After a rebuild, press reload on the extension card. Hot reload does not exist: webpack rebuilds, but you reload the extension yourself, and refresh any LeetCode tab so the content script is injected again.
- Dev builds use `cheap-source-map` (not `eval`, which Chrome's extension CSP forbids). Production builds have no source maps.

Three bundles come out, from `webpack.config.js`:

| Bundle | Entry | Runs in |
|---|---|---|
| `background.js` | `background.development.js` or `background.production.js` | Service worker |
| `content.js` | `content/content.jsx` | LeetCode pages |
| `app.js` | `app/app.jsx`, served as `app.html` | The dashboard tab |

Only the development entry loads the in-extension test harness. See [testing](development/testing-framework.md).

## Environment variables

`webpack.config.js` loads `chrome-extension-app/.env` with `dotenv` (the file is gitignored). Two values matter:

| Variable | Effect |
|---|---|
| `USE_MOCK_SERVICE=true` | The dashboard uses mock data instead of asking the background script. Read by `src/app/config/mockConfig.js`. Development only |
| `ENABLE_TESTING` | Set by webpack, not by you: `"true"` in development builds, `"false"` in production |

Without `.env` the dashboard uses real data. As a per-browser override you can also run `localStorage.setItem("cm-force-mock", "true")` on the dashboard page. There are no other environment variables, so ignore any guide that mentions `EXTENSION_ID` or API URLs. The extension has no backend.

## Where code runs, and how to debug each

| Part | Open DevTools by |
|---|---|
| **Dashboard** (`app.js`) | Open the dashboard from the toolbar button, then F12 on that tab |
| **Background** (`background.js`) | `chrome://extensions/` → CodeMaster → the **service worker** link. It goes idle after about 30 s, and the link then reads "inactive". Open DevTools before you trigger the action you want to watch |
| **Content script** (`content.js`) | F12 on a LeetCode problem page. In the Console, change the context dropdown from `top` to CodeMaster to run code in the script's world |

Handlers log what they receive, so the service worker console is the first place to look when a message goes wrong. See the [messaging guide](guides/chrome-messaging.md#debugging).

## Looking at the data

The database is `CodeMaster`, in the extension's own origin. The content script never opens it (messages only), so look from the dashboard tab or the service worker DevTools:

**Application** → **IndexedDB** → **CodeMaster**. Stores and indexes are described in the [database schema](architecture/database-schema.md).

To start clean, clear the site data for the extension (Application → Storage → Clear site data) on the dashboard tab, or remove and reload the extension. The schema upgrades itself on load. Back up first from Settings if the data matters.

## Tests

`npm test` for Jest, `npm run test:watch` while working, `npm run test:ci` for what CI runs. Tests use `fake-indexeddb` through `test/testDbHelper.js` and never touch your browser's database. Details, including the dev-only in-extension harness, are in the [testing guide](development/testing-framework.md).

## Editor

The repo has no shared editor setup beyond a cosmetic `.vscode/settings.json`. Use any editor with the ESLint plugin. ESLint runs over `src` (`npm run lint`), and the rules that matter day to day are in [coding standards](development/coding-standards.md). Prettier is available as `npm run format` but is not run in CI, so do not reformat files you are not otherwise changing.

## When something is off

| Symptom | Check |
|---|---|
| Extension will not load | Select `chrome-extension-app/dist/`, not the repo root, and run a build first. `manifest.json` is copied into `dist/` |
| Changes do not show up | Reload the extension card, then refresh the tab. For the service worker, confirm the build finished |
| Overlay missing on LeetCode | Refresh the tab after reloading the extension. Check the content script console for errors |
| Messages return nothing or "Could not establish connection" | The service worker was asleep or crashed. Open its DevTools, retry. See the [messaging guide](guides/chrome-messaging.md) |
| Dashboard shows fake data | `USE_MOCK_SERVICE` in `.env`, or `cm-force-mock` in localStorage |
| Test harness commands are missing | They exist only in development builds. See [testing](development/testing-framework.md) |

More in [troubleshooting](troubleshooting.md).
