# Service Development Guide

How to add a service, which pattern to use, and the rules that apply. Services hold the business logic between the background message handlers and the database. For the methods that exist today, see the [services API reference](../api/services-api.md).

## Where it goes

Services live in `src/shared/services/<area>/`, grouped by what they do:

| Folder | Holds |
|---|---|
| `problem/` | Building and normalizing problems, the new-problem gate, interview problem mixes |
| `session/` | Session creation, analytics, interview sessions, habit learning |
| `attempts/` | Attempts, tag and node mastery, adaptive limits |
| `schedule/` | Review scheduling and recalibration |
| `cells/` | Cell traversal |
| `hints/` | Hint interactions and attribution |
| `focus/` | Install setup and tour state (`onboardingService.js`) |
| `storage/` | `StorageService` (settings store), the IndexedDB retry service, migration |
| `chrome/` | `ChromeAPIErrorHandler`, navigation |
| `monitoring/` | Error reports |

The dashboard has a few services of its own in `src/app/services/dashboard/`. Choose a folder that exists before creating a new one.

## Who may call a service

Only the background worker and other services. UI code reaches a service through a message, and ESLint errors on UI imports of the service folders. To expose a new service method, add a handler. See the [messaging guide](chrome-messaging.md#adding-a-message).

Services read and write the database through `shared/db/stores/*.js` functions. Do not reach for `dbHelper` directly in a new service. A few older files still do, with an `eslint-disable` comment. Tests must use `createTestDbHelper()` and never the production `dbHelper`.

## Picking a pattern

| Situation | Pattern |
|---|---|
| No state held between calls (most services) | Object literal |
| Holds state: a cache, a timer, a counter, a circuit breaker | Class, exported as a singleton instance |
| Helpers split out of a big service (`*Helpers.js`) | Plain exported functions |

Do not write a new class with only static methods, since an object literal does the same job. The existing static-only classes (`InterviewService`, `StorageMigrationService`) predate this rule and are not a model to copy.

**Stateless service** (an illustrative sketch, not an existing method):

```javascript
import { fetchAllProblems } from "../../db/stores/problems.js";
import logger from "../../utils/logging/logger.js";

export const ScheduleService = {
  async getDueProblems(now = Date.now()) {
    try {
      const problems = await fetchAllProblems();
      return problems.filter((p) => p.review_date <= now);
    } catch (error) {
      logger.error("ScheduleService.getDueProblems failed", { error: error.message });
      throw error;
    }
  },
};
```

**Stateful service:** use a class only for real instance state. Examples are `AdaptiveLimitsService` (`attempts/adaptiveLimitsService.js`, exports `adaptiveLimitsService`) and `IndexedDBRetryService`.

```javascript
class ThingCache {
  constructor() { this.cache = new Map(); }
  get(key) { return this.cache.get(key); }
}
export const thingCache = new ThingCache();
```

Remember the service worker is stopped by Chrome when idle, and in-memory state goes with it. Anything that must survive goes in IndexedDB or the `settings` store.

## Conventions

- **Logging:** use `logger` from `shared/utils/logging/logger.js`. In production only warnings and above print. Avoid new `console.log` debug output, since some older services still carry it.
- **Errors:** catch, log with context, and rethrow or return a clear failure. The handler turns it into `{ error }` for the UI. Do not swallow errors silently. The one deliberate case is install setup, which returns a warning so the app can start.
- **Imports:** static only. ESLint bans dynamic `import()`.
- **Size:** ESLint warns on files over 600 lines, functions over 130 lines, complexity over 30 and more than 6 parameters in `services/`. Split logic into a sibling `*Helpers.js` when you reach those.
- **Settings:** read and write user settings through `StorageService`, not by touching the store directly.
- **Docs:** add a JSDoc comment saying what a method does and what it returns, especially for anything feeding session selection.

## Tests

Put tests in a `__tests__/` folder beside the service. Mock the store modules the service imports, and mock the logger:

```javascript
jest.mock("../../../utils/logging/logger.js", () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../../db/stores/problems.js");
```

When you add an import to a service, add the matching mock to its existing test files. A test that passed before can start failing against the real module, so do not assume the old mocks cover it. For tests that need a real database use `fake-indexeddb` through `test/testDbHelper.js`. See [testing](../development/testing-framework.md).

## Checklist

1. Folder and file name fit the existing layout
2. Pattern matches the state the service holds
3. Data access through `db/stores`, errors logged with context
4. A handler if the UI needs it, plus a row in the [message reference](../api/messages-api.md)
5. Tests with the new imports mocked, and `npm run lint` clean

Related: [services API](../api/services-api.md) · [database API](../api/database-api.md) · [project structure](../architecture/project-structure.md) · [coding standards](../development/coding-standards.md)
