# Chrome API Usage

Which Chrome APIs the extension calls, why it asks for each permission, and where the calls live. Source of truth for permissions: `chrome-extension-app/public/manifest.json`.

## Permissions

| Permission | Why |
|---|---|
| Host `https://leetcode.com/*` | Injects the content script and lets it read the problem page |
| `storage` | `chrome.storage.local` for a few small UI-facing values (see below) |
| `notifications` | One use: the "CodeMaster is still setting up" notice when the toolbar button is clicked before first-run setup finishes |
| `activeTab` | Messaging the tab the user is on (navigation requests from the dashboard) |

There is **no `tabs` permission** as of 2.0.0. Without it, `tabs.query({ url })` may ignore the URL filter, so the toolbar handler re-checks each returned tab's URL before focusing it, and opens a new tab if none matches. There is no `alarms`, `scripting`, `history` or `cookies` permission, and no remote code.

The extension makes no network requests for user data. Problem classification, hint ladders and primers ship in the bundle.

## APIs in use

| API | Where | For |
|---|---|---|
| `runtime.sendMessage` / `onMessage` | UI code, `background/index.js` | All UI to background communication. See the [messaging guide](../guides/chrome-messaging.md) |
| `runtime.onInstalled`, `onStartup` | `background/index.js` | First-run setup, the FSRS migration, setup retry on start |
| `runtime.getURL`, `getManifest` | background, hooks | The dashboard URL, the version stamped on onboarding |
| `runtime.getContexts` | `chromeAPIErrorHandler.js` | Health check before a retry |
| `action.onClicked` | `background/index.js` | Open or focus the dashboard |
| `action.setBadgeText` / `setBadgeBackgroundColor` / `setTitle` | `background/index.js`, `backgroundHelpers.js` | Setup progress (`...`, shown only while there is data to seed) |
| `notifications.create` | `background/index.js` | The setup notice |
| `tabs.query` | background, `navigationService.js`, `problemHandlers.js` | Find the dashboard tab, find the active tab, find every tab to broadcast to |
| `tabs.create` / `tabs.update`, `windows.update` | `background/index.js` | Open or focus the dashboard |
| `tabs.sendMessage` | `navigationService.js`, `problemHandlers.js` | Navigate the active tab's overlay, and broadcast `problemSubmitted` |
| `storage.local` | `StorageService` and a few direct callers | Below |
| `storage.onChanged` | Timer hooks, interview-mode resolver, theme provider | Live updates without a message round trip |

## Two kinds of storage

- **IndexedDB `CodeMaster`**: all durable data, including a key-value `settings` store. `StorageService` (`get`, `set`, `remove`, `getSettings`, `setSettings`) reads and writes that store. The first-run flag `installation_onboarding_complete` and the user's settings live there, **not** in `chrome.storage`. `StorageService` refuses to run in a content script. See [Database schema](database-schema.md).
- **`chrome.storage.local`**: a few small values the UI watches with `storage.onChanged`, or that need to be readable from a content script without a message.

### `chrome.storage.local` keys

| Key | Written by | Holds |
|---|---|---|
| `currentInterviewMode` | settings handler, session service, content hooks | `{ sessionType, interviewConfig }`, so the timer and problem pages show the right mode. Reset to `standard` when a session ends or the user picks a standard session |
| `settings` | `setSettings` handler | A mirror of the user's settings. Also read once as a legacy source when old data is migrated into IndexedDB |
| `currentSession` | `db/stores/sessions.js` | The session just created |
| `currentRoute` | `ProblemTime.jsx` | The LeetCode path the overlay is on |
| `sessionAnalytics` | `sessionAnalyticsHelpers.js` | The most recent 50 analytics entries |
| `codemaster_critical_logs` | `logger.js` | A short ring of critical log entries |
| `session_state` | legacy | Read only when migrating old session state into IndexedDB |

Prefer messages and `StorageService` to adding new `chrome.storage.local` keys. A key here is a second copy that can disagree with IndexedDB.

## Calling Chrome from code

Do not call `chrome.runtime.sendMessage` directly from components. Use `useChromeMessage` or `ChromeAPIErrorHandler.sendMessageWithRetry`, which add loading and error state, timeouts, retries, and a health check before retrying. About 20 files still call it directly, listed in [Component refactoring](../development/component-refactoring.md).

Always read `chrome.runtime.lastError` in a callback form, or the console logs "Unchecked runtime.lastError".

## Changing permissions

A new permission shows a warning to existing users and can disable the extension until they accept. Treat adding one as a release-note item, and remove any that stop being used. The 2.0.0 changelog records dropping `tabs`.
