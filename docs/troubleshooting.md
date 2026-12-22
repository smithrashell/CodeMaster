# Troubleshooting

Problems you can hit while building, loading or using the extension, with the checks that find the cause. Setup steps are in [installation](getting-started/installation.md), and where to open DevTools for each part is in [environment setup](environment-setup.md#where-code-runs-and-how-to-debug-each). Slow operations and database retries are in [performance](troubleshooting/performance.md).

## Loading the extension

| Symptom | Cause and fix |
|---|---|
| "Manifest file is missing or unreadable" | You picked the wrong folder or have not built yet. Run `npm run dev` or `npm run build` in `chrome-extension-app/`, then load `chrome-extension-app/dist/`. `manifest.json` is copied into `dist/` by the build |
| Extension card shows **Errors** | Click it. A syntax error in a bundle or a CSP violation shows up here |
| Changes don't appear | Press reload on the extension card, then refresh the LeetCode tab. Watch mode rebuilds files but Chrome does not reload the extension for you |
| `dist/` is empty or half-written | A build was running. `dist/` is wiped at the start of every build. Wait for webpack to finish |
| Works in dev, behaves differently in production | The production build has no source maps, no in-extension test harness and `ENABLE_TESTING` is off. Build with `npm run build` and test that bundle before a release |

CSP note: extension pages allow only `script-src 'self'`. Anything that needs `eval` or an inline script fails, which is why dev builds use `cheap-source-map` instead of `eval`.

## Nothing appears on LeetCode

The content script is injected on every `https://leetcode.com/*` page, so a missing overlay is not a URL-pattern problem.

1. Refresh the tab. A page that was open when you loaded or reloaded the extension has no content script until it is refreshed.
2. F12 on the page and look at the Console. Change the context dropdown from `top` to CodeMaster to see the script's own errors.
3. **Extension context invalidated** means the extension was reloaded under an old page. Refresh the tab.
4. If the page is not a problem page, only the tours and page-specific UI appear. The overlay is for problems. See [onboarding](features/onboarding-system.md) for what shows where.
5. New installs show a tour first. If it never appears, install setup may not have finished. See the badge below.

## Messages fail or return nothing

The content script and dashboard never touch IndexedDB. They send messages to the service worker, which does. See the [messaging guide](guides/chrome-messaging.md).

- **Could not establish connection. Receiving end does not exist.** The worker was asleep or crashed. The shared sender (`ChromeAPIErrorHandler.sendMessageWithRetry`) retries this once the worker wakes. If it keeps happening, open the service worker console from the extension card and look for the error that killed it.
- The worker is idle after about 30 seconds, and the card then shows it as "inactive". Open DevTools *before* triggering the action you want to watch, because opening it later shows an empty console.
- Requests run one at a time. If one takes over 10 seconds the worker logs `Slow request detected: <type>`, and everything behind it waits.
- Dashboard showing fake data means mock mode is on: `USE_MOCK_SERVICE=true` in `.env`, or `localStorage.getItem("cm-force-mock")` on the dashboard page.

## The toolbar badge

| Badge | Meaning |
|---|---|
| `...` | Install setup found missing data and is seeding it. It clears when done. See [onboarding](features/onboarding-system.md#install-setup) |
| none | Everything is present, or setup finished |

If the badge stays on `...`, open the service worker console. A failure during setup is logged there, and setup is still marked complete so it won't loop. Reloading the extension re-runs the check.

## Data problems

- **Inspect** the database from the dashboard tab: Application → IndexedDB → `CodeMaster`. The stores are in the [database schema](architecture/database-schema.md).
- **Empty dashboard** after a fresh install: new installs have no attempts, so most analytics are empty until the first session. That is expected.
- **Upgrade errors** (`VersionError`, blocked upgrade): another tab or the service worker still holds the old connection. Close other CodeMaster tabs and reload the extension. The schema upgrades itself on load, and the current version is in `src/shared/db/core/dbVersion.js`.
- **Starting over:** back up from Settings if you care about the data, then clear site data on the dashboard tab (Application → Storage → Clear site data) or remove and reload the extension.
- **Restore:** Settings has backup and restore. Restore replaces store contents.

## Build problems

| Symptom | Fix |
|---|---|
| `Module not found` | `rm -rf node_modules package-lock.json && npm install` in `chrome-extension-app/`, but prefer plain `npm install` first, since the lockfile is committed |
| `npm install` fails fetching `ponytail` | It is a GitHub dependency (`github:DietrichGebert/ponytail`). It needs network access to GitHub and `git` on your PATH |
| Build passes but the extension is stale | `npm run dev` and `npm run build` both write to `dist/`. If a watcher is running it will overwrite a production build. Stop it, or build elsewhere with `--output-path` |
| ESLint blocks a commit or fails CI | `npm run lint:fix`, then fix what remains. UI code must not import `shared/db/*` or services directly. See [coding standards](development/coding-standards.md) |
| Commit rejected | The hook wants a single-line `type(scope): description`. Run `.githooks/setup.sh` once to enable it. See [CONTRIBUTING](../CONTRIBUTING.md#-workflow-and-commits) |

## Tests

- `npm test` runs Jest in jsdom. Tests use `fake-indexeddb` through `test/testDbHelper.js`, so they never touch your browser's database.
- A test that fails after you add an import usually needs that module mocked in the file's existing mocks. Don't assume the old mocks cover it.
- Logging is quieter in tests (errors only). In a dev build the logger prints debug and above, and in a production build only warnings and above. A missing log in production is usually the level.
- The in-extension test harness (`testCoreBusinessLogic` and friends) exists only in development builds. See [testing](development/testing-framework.md).

## What to include in a bug report

- Extension version (the card on `chrome://extensions/`) and Chrome version
- What you did, what you expected, what happened
- Errors from the service worker console and, if the UI was involved, the page console
- Whether the problem survives a reload of the extension and a refresh of the tab

Report bugs at [GitHub Issues](https://github.com/smithrashell/CodeMaster/issues). Do not paste the contents of your database if it contains anything you would not post publicly.
