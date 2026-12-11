# Architecture Overview

CodeMaster is a Manifest V3 Chrome extension with no backend. All data lives in the browser's IndexedDB. This page is the map. Each box links to the page that has the detail.

## The pieces

```
 LeetCode tab                          Dashboard tab (app.html)
 content.js (overlay)                  app.js (React dashboard)
        \                                   /
         \  chrome.runtime.sendMessage     /
          v                               v
        background.js  (service worker)
        messageRouter -> handlers
                |
                v
        services  (shared/services, app/services)
                |
                v
        db stores (shared/db/stores)  ->  IndexedDB "CodeMaster"
```

| Bundle | Runs in | Does |
|---|---|---|
| `background.js` | Service worker | Answers every message, owns all data access, runs the install and startup logic |
| `content.js` | LeetCode pages | The overlay: timer, problem info, hints, session banner, attempt submission |
| `app.js` | `app.html` in a tab | The dashboard: sessions, progress, goals, settings |

There is no popup. The toolbar button opens (or focuses) the dashboard. Details in [Chrome extension](chrome-extension.md), and the layout of the source tree is in [Project structure](project-structure.md).

## Rules the code follows

1. **Only the background script touches data.** UI code sends a message and gets a response. ESLint forbids components, pages and content scripts from importing `shared/db/*` or the service folders. See [coding standards](../development/coding-standards.md) and the [messaging guide](../guides/chrome-messaging.md).
2. **Services hold the logic, stores hold the queries.** A handler calls a service. A service calls stores. A store opens IndexedDB.
3. **Records are snake_case**, and the database version and the store list each live in one place (`DB_VERSION` and `STORES`, see [Database schema](database-schema.md)).
4. **No backend and no network calls for user data.** Problem classification, hint ladders and primers ship inside the bundle as constants.

## What the learning system is made of

| Concern | Where it is described |
|---|---|
| Review scheduling per problem (FSRS) | [FSRS scheduling](../features/fsrs-scheduling.md) |
| Which problems to practice next (the data structure by technique grid) | [Traversal algorithm spec](../traversal-algorithm-spec.md) |
| Sessions: types, routing of attempts, lifecycle | [Session types](../features/session-types.md), [Session management](session-management.md) |
| Interview modes and the readiness lock | [Interview sessions](../features/interview-sessions.md) |

## Two flows worth knowing

**Starting a session.** The overlay or dashboard sends `getOrCreateSession`. The handler picks the session type (an explicit request wins, otherwise the interview cadence decides), applies the Full Interview lock, then `SessionService` returns the existing in-progress session of that type or builds one. Building asks `ProblemService` for reviews that are due plus new problems from the active cells. Steps in [Session management](session-management.md).

**Recording an attempt.** On submit the overlay sends `addProblem` with the page data. `ProblemService` adds the problem if it is new, then `AttemptsService.addAttempt` saves the attempt and routes it to a guided session or a tracking session. The problem's FSRS schedule is updated, node mastery and cell progress are updated, the active cell is re-evaluated, and the session is completed if every problem now has an attempt. The background then broadcasts `problemSubmitted` so open tabs refresh. Message fields are in the [message reference](../api/messages-api.md).

## Decision records

| ADR | Decision | Note |
|---|---|---|
| [001](decisions/001-chrome-extension-architecture.md) | Manifest V3 extension | The popup it describes was removed |
| [002](decisions/002-indexeddb-storage-strategy.md) | IndexedDB behind a service layer | Store list is historical, see the schema page |
| [003](decisions/003-hook-based-component-architecture.md) | Hooks over Chrome messaging | Some sketched hooks were never built |
| [004](decisions/004-service-layer-design-pattern.md) | A service layer between UI and storage | One example is out of date |

## More

[Environment setup](../environment-setup.md) · [API index](../api-documentation.md) · [Troubleshooting](../troubleshooting.md) · [Contributing](../../CONTRIBUTING.md)
