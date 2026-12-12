# Chrome Extension

How the extension is packaged and what happens when it installs, starts and is clicked. For the permissions and the Chrome APIs it calls, see [Chrome API usage](chrome-api-usage.md).

## Manifest

Source: `chrome-extension-app/public/manifest.json`, copied into `dist/` by webpack. Its `version` must match `package.json` and `package-lock.json`. The Web Store reads the manifest.

- **Manifest V3**, service worker `background.js`.
- **Content script** `content.js` plus four CSS files, injected on `https://leetcode.com/*` at `document_idle`.
- **Action**: no popup. The title is "Open CodeMaster Dashboard".
- **Web-accessible resources** (to LeetCode pages): `app.html`, `app.js`, `app.css`, `standard_problems_classified.json` and `strategy_data.json`.
- **CSP** for extension pages: `script-src 'self'; object-src 'self'`. No inline or remote scripts, which is why dev builds use `cheap-source-map` and not `eval`.

## Lifecycle

### Install and update (`runtime.onInstalled`)

1. `initializeConsistencySystem()` starts the installation onboarding, which sets up the database and seeds the bundled data. It first checks the existing data (`onboardUserIfNeeded`); only if something needs seeding or backfilling does the toolbar badge show `...` while that runs. A reload of an already set-up install runs the check and shows nothing. The check reports problems as a warning, not a failure, and setup is then marked complete so the dashboard is never blocked.
2. On a first install the dashboard opens in a new tab.
3. `migrateFsrsOnInstallOrUpdate(reason)` runs the one-time FSRS migration when an upgrading user still has pre-FSRS data. It backs up first. See [FSRS scheduling](../features/fsrs-scheduling.md).

### Browser start (`runtime.onStartup`)

Runs the same initialization check. Automatic data cleanup is deliberately off.

### Toolbar click (`action.onClicked`)

- If installation onboarding is not finished, show a "still setting up" notification and the `...` badge, and stop.
- Otherwise clear the badge, then focus an existing `app.html` tab (and its window), or open a new one.

## The three bundles

| Bundle | Entry | Notes |
|---|---|---|
| `background.js` | `background.development.js` or `background.production.js` | Both load `background/index.js`. Only the development entry adds the in-extension test harness |
| `content.js` | `content/content.jsx` | Mounts the overlay into the LeetCode page |
| `app.js` | `app/app.jsx` | The dashboard. It uses a `MemoryRouter`, so routes are not in the tab's URL |

The background script is the only context that opens IndexedDB. Content and dashboard code reach data through messages. Message handling is in the [messaging guide](../guides/chrome-messaging.md) and the [message reference](../api/messages-api.md).

## Settings versus data

Two stores of state exist, with different jobs:

- **IndexedDB `CodeMaster`**: the durable data (problems, attempts, sessions, mastery), plus a key-value `settings` store that holds the user's settings and the first-run flag. See [Database schema](database-schema.md).
- **`chrome.storage.local`**: a few small values the UI watches with `storage.onChanged`, mainly `currentInterviewMode` and a mirror of `settings`. The theme, the timer and the interview-mode resolver listen to it. The key list is in [Chrome API usage](chrome-api-usage.md).

## Known leftover

`background/index.js` imports and calls `connect()` from `chrome-extension-hot-reload`, and the call is in the production bundle too. The package is a development helper. In production it opens an unused self-connection and does nothing else. It should be dropped from the production path.
