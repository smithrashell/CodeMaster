# CodeMaster Documentation

CodeMaster is a Chrome extension that schedules LeetCode practice. It records your attempts, schedules reviews with FSRS, and picks new problems from a grid of data structures by techniques. Everything is stored locally in the browser.

For what changed between releases, see [CHANGELOG.md](../CHANGELOG.md). For the contribution rules and license terms, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Start here

1. [Development environment](environment-setup.md): build, load, debug.
2. [Project structure](architecture/project-structure.md): the repo layout, the three bundles, and where new code goes.
3. [Architecture overview](architecture/overview.md): how the pieces connect.

## How the learning system works

| Page | What it covers |
|---|---|
| [Review scheduling (FSRS)](features/fsrs-scheduling.md) | Grades, stability, boxes, recall, the one-time migration |
| [Traversal algorithm spec](traversal-algorithm-spec.md) | The DS x technique cell grid, how the next cell and problems are chosen |
| [Session types](features/session-types.md) | Standard, interview-like, full interview and tracking sessions, and how attempts are routed |
| [Tracking sessions](features/tracking-sessions.md) | Where attempts made outside a guided session go, and when they rotate |
| [Interview sessions](features/interview-sessions.md) | The two interview modes, the readiness lock, and how interview attempts are scored |
| [Adaptive sessions](features/adaptive-sessions.md) | Session sizing and difficulty adjustment |
| [Hint system](features/hint-system.md) | Hints, primers and their analytics |
| [Onboarding](features/onboarding-system.md) | First-run flow and page tours |
| [Data integrity](features/data-integrity.md) | What protects stored data, and the validator that was removed |

## Architecture

| Page | What it covers |
|---|---|
| [Chrome extension](architecture/chrome-extension.md) | Service worker, content script, dashboard |
| [Chrome API usage](architecture/chrome-api-usage.md) | Which Chrome APIs and permissions are used |
| [Session management](architecture/session-management.md) | Lifecycle, get-or-create, staleness, completion, habit learning |
| [Database schema](architecture/database-schema.md) | IndexedDB stores, indexes and migrations |
| [Decision records](architecture/decisions/) | Why Manifest V3, IndexedDB, hooks and a service layer. Some carry update notes, because the code moved on |

## Reference

| Page | What it covers |
|---|---|
| [API index](api-documentation.md) | Where each interface is documented |
| [Message reference](api/messages-api.md) | Every message the background worker answers |
| [Services API](api/services-api.md) | Service methods |
| [Database API](api/database-api.md) | Store helpers |
| [Hooks API](api/hooks-api.md) | Shared and dashboard hooks |

## Developing

| Page | What it covers |
|---|---|
| [Contributing](../CONTRIBUTING.md) | Setup, workflow, commits, code standards, pull requests |
| [Coding standards](development/coding-standards.md) | File naming, import rules, lint limits |
| [Testing](development/testing-framework.md) | Jest, the test database helper, and the dev-only in-extension harness |
| [Messaging guide](guides/chrome-messaging.md) | Sending messages and adding a handler |
| [Hooks guide](development/hooks-implementation.md) | Hook patterns used here |
| [Component refactoring](development/component-refactoring.md) | Moving components onto `useChromeMessage` |
| [Component development](guides/component-development.md) · [Service development](guides/service-development.md) | Starting points for new components and services |

## Help

| Page | What it covers |
|---|---|
| [Installation](getting-started/installation.md) | Install from source |
| [Troubleshooting](troubleshooting.md) | Common problems |
| [Performance](troubleshooting/performance.md) | Slow queries and memory |

## History

| Where | What it holds |
|---|---|
| [issues/](issues/) | Design write-ups for the cell model, each marked resolved or open at the top |
| [archive/](archive/) | The pre-2.0 changelog and retired docs |

## Keeping docs honest

- Write from the code, not from memory, and name the file that is the source of truth so the next reader can check.
- Do not put counts in docs (tests, stores, services, versions). They go stale first. Point at the file that holds the number, for example `DB_VERSION` in `src/shared/db/core/dbVersion.js`.
- When a doc describes something that is not built, say so on the first lines.
- When a design write-up is finished, mark it at the top rather than deleting it.
