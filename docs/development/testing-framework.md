# Testing

CodeMaster has two kinds of tests, and they are unrelated to each other:

1. **Jest tests** run in Node with `npm test`. They are what CI runs.
2. **The in-extension harness** runs inside the built extension's service worker, from the browser console, against a separate test database. It exists only in the development build.

## Jest

Jest with jsdom, React Testing Library and `fake-indexeddb`. Config is `chrome-extension-app/jest.config.js`.

```bash
cd chrome-extension-app
npm test                      # everything
npx jest path/to/file.test.js # one file
npm run test:watch
npm run test:ci               # coverage, what CI runs
```

### What gets picked up

Files matching `*.test.(js|jsx|ts|tsx)` or `*.spec.*` under `src/` (typically in a `__tests__/` folder beside the code) or under `test/`. Files ending in `Helpers.js` or `TestHelpers.js`, and `mockDataFactories.js`, are ignored as tests. CSS imports are mapped to `identity-obj-proxy`. The test timeout is 10 seconds.

The `*.real.test.js` suffix is a project habit, not a Jest feature. It marks tests that run the real store or service code against `fake-indexeddb` and mock only the neighbors.

### Global setup (`test/setup.js`)

Loaded before every test file. It:

- imports `@testing-library/jest-dom` and `fake-indexeddb/auto`,
- sets `globalThis.IS_BACKGROUND_SCRIPT_CONTEXT = true` and `globalThis._testDatabaseActive = true`, which let the real database code open `fake-indexeddb`. They only exist in the Jest process,
- mocks the logger and `PerformanceMonitor` for all tests,
- installs a `chrome` mock (`storage.local`, `storage.sync`, `runtime`, and others).

You don't need to re-mock the logger in a test, though several tests do so anyway.

### Testing against a real database

`test/testDbHelper.js` gives you a fresh in-memory database with the full CodeMaster schema, built from the same `STORES` list production uses (`src/shared/db/core/storeCreation.js`):

```javascript
import { createTestDb, closeTestDb, seedStore, readAll } from "../../../../test/testDbHelper.js";

let testDb;
beforeEach(async () => { testDb = await createTestDb(); });   // { db, mockDbHelper }
afterEach(() => closeTestDb(testDb));

await seedStore(testDb.db, "sessions", [{ id: "s1", status: "in_progress" }]);
expect(await readAll(testDb.db, "sessions")).toHaveLength(1);
```

`mockDbHelper.openDB()` resolves to the real in-memory `db`, so you wire it in where the module under test obtains its database, for example by mocking `../../index.js` to return `{ dbHelper: testDb.mockDbHelper }` (see `src/shared/db/stores/__tests__/attempts.real.test.js` for the full pattern). Each call creates a uniquely named database, so tests don't share state.

### Rules the linter enforces

- **Tests must not import the production `dbHelper`** from `shared/db/index.js`. It is an ESLint error in test files, and it exists so a test can never touch real data. Use `createTestDb()`, or `createTestDbHelper()` from `shared/db/core/dbHelperFactory.js` (an isolated `CodeMaster_test` database).
- Size and complexity limits are off for tests. Dynamic imports are allowed.

### Habits that save time

- **Mock every new import.** If you add an import to a module that already has a test file, that test now loads the new dependency for real. Mock it explicitly, or the failure shows up far from the cause.
- **A new test for a changed behavior.** If you delete a function, delete its tests in the same commit.
- **Lock behavior, don't mirror the code.** When a real function's contract changes (for example a readiness check that now fails closed), update the test's expectation on purpose rather than loosening it.

### Coverage

`npm run test:coverage` writes to `coverage/` (text, lcov and html reporters). The enforced floor in `jest.config.js` is 40% branches and functions and 50% lines and statements, over `src/` except type files, `index.js` files and constants.

## The in-extension harness

A set of integration checks that run against the real services in the real extension, but on a copy of the database, `CodeMaster_test`. Use it to try a business-logic change end to end inside Chrome.

**Where it exists.** `src/background/core-business-tests.js` is imported only by `background.development.js` (`npm run dev` or `npm run build:dev`). The production build (`webpack.production.js`) does not include it.

**How to run it.** Load the development build, open `chrome://extensions/`, click **Inspect views: service worker**, and use that console:

```javascript
await testCoreBusinessLogic({ verbose: true })   // the whole suite
await test()                                     // quick run: the first 5 tests, quiet
await testSessionCreation()                      // one test
```

### What each call does

| Call | Effect |
|---|---|
| `enableTesting({ force, verbose })` | Creates `CodeMaster_test`, seeds `standard_problems` and `strategy_data` if the database holds fewer than about 1000 problems, writes a `session_state` record, and sets `globalThis._testDatabaseActive` so services use the test database. Idempotent. `force: true` re-seeds. |
| `testCoreBusinessLogic({ verbose, quick, cleanup, timeout })` | Calls `enableTesting`, runs the suite one test at a time with a per-test timeout (default 30 s), prints a summary and returns `{ passed, failed, tests, duration }`. `cleanup` (default true) resets session data afterwards. |
| `test()` | `testCoreBusinessLogic({ quick: true })` |
| `diagnoseSessionCreation()` | Step-by-step diagnosis of "session created with 0 problems". Run after `enableTesting()`. |

Every individual test below is also exposed on `globalThis` as `testName(verbose = true)`. Each one calls `enableTesting()` and clears variable data first, so it is safe to call alone.

**In the suite:** `testSessionCreation`, `testProblemSelection`, `testAttemptTracking`, `testTagMastery`, `testSpacedRepetition`, `testDataPersistence`, `testServiceIntegration`, `testProblemRelationships`, `testProductionWorkflow`, `testMasteryGates`, `testAdaptiveSessionLength`, `testRelationshipMapUpdates`, `testSessionCleanupSafety`, `testMultiSessionCoexistence`, `testTrackingSessionRotation`, `testSessionCompletionFlow`, `testFocusTagProgression`.

**Individual only:** `testSessionDateSorting`.

### Isolation

- Seeded static data (`standard_problems`, `strategy_data`) is kept between tests.
- `smartTestIsolation()` (`src/shared/db/core/dbHelperAdvanced.js`) clears `sessions`, `attempts`, `tag_mastery` and `problems` between tests. With `fullReset` it also clears `settings`, `user_progress` and `notifications`.
- If a baseline snapshot exists (`createBaseline()`), isolation restores it instead of rebuilding.
- The helper refuses to run unless it is in test mode, and every test starts with a check that `enableTesting` exists, so a test can't silently run against production data.
- After a run, `globalThis._testDatabaseActive` stays true, so **reload the extension before using it normally**. Otherwise the service worker keeps routing to the test database.

### Adding a harness test

1. Write `async function testYourThing(verbose)` in `core-business-tests.js`. Return `{ success, details }` (the existing tests show the shape), and check `globalThis._testDatabaseActive` first.
2. Add `{ name: "Your Thing", fn: testYourThing }` to the `tests` array in `testCoreBusinessLogic`.
3. Expose it for single runs: `globalThis.testYourThing = wrapTest(testYourThing, "testYourThing");`.

## Which one to use

| You want | Use |
|---|---|
| A regression test that runs in CI | Jest |
| To test a store or service in isolation | Jest with `createTestDb()` |
| To see a multi-session flow work in real Chrome with real IndexedDB and `chrome.*` | The harness |
| To check what a real user's data does | Neither. Use the read-only console tools in [fsrs-scheduling.md](../features/fsrs-scheduling.md) (`previewFsrsMigration`, `traceFsrsProblem`) |
