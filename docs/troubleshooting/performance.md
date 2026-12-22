# Performance and Database Reliability

What the code actually has for watching slow operations and surviving flaky IndexedDB calls. Both are small. For general debugging see [troubleshooting](../troubleshooting.md).

## Slow requests

The service worker handles messages one at a time through a queue (`background/index.js`). When a request takes longer than 10 seconds it logs `Slow request detected: <type> took <n>ms` and counts a timeout. Open the service worker console from `chrome://extensions/` to see these.

Other signs of trouble are a dashboard that spins on first load, or LeetCode tabs where the overlay never fills in. Both usually mean the worker is busy or was asleep and is waking up.

## PerformanceMonitor

`shared/utils/performance/PerformanceMonitor.js` times operations and keeps up to 1000 recent entries. It prints a line per timed call and warns when one is slow:

| Threshold | Value |
|---|---|
| Slow query | 1000 ms |
| Critical operation | 2000 ms (names like `session_creation`, `problem_generation`, `adaptive_selection`, `tag_calculation`, `mastery_update`, `data_migration`) |
| Slow render | 500 ms (component render warning at 100 ms) |
| High memory | 50 MB heap |

Only three call sites are instrumented: `getProblemByDescription` in `problemService`, and two in `sessionService` (including `createNewSession`). So the monitor is a spot check, not a full profile.

It exposes helpers on `window`, so they work in the dashboard and LeetCode page consoles but **not** in the service worker (it has no `window`):

```javascript
perfReport()   // log a summary
perfExport()   // log the raw metrics
perfReset()    // clear them
window.performanceMonitor.getPerformanceSummary()
```

To time something new, wrap it:

```javascript
const ctx = performanceMonitor.startQuery("my_operation", { note: "context" });
try { /* work */ performanceMonitor.endQuery(ctx, true, resultSize); }
catch (e) { performanceMonitor.endQuery(ctx, false, 0, e); throw e; }
```

## IndexedDB retry layer

`shared/services/storage/indexedDBRetryService.js` wraps database calls with a timeout, retries, a circuit breaker and request de-duplication. `dbHelper` in `shared/db/index.js` exposes it through `openDBWithRetry`, `getStoreWithRetry` and similar methods, and `shared/db/stores/problemsRetryHelpers.js` and `shared/services/problem/problemServiceRetry.js` build the problem-specific versions on top.

| Setting | Value |
|---|---|
| Timeouts | 3 s quick, 10 s default, 30 s bulk |
| Retries | 4 after the first attempt (5 total) |
| Backoff | 100 ms doubling (100, 200, 400, 800, 1600), capped at 5 s, with up to 30% jitter. `priority: "high"` halves it and `"low"` doubles it |
| Never retried | quota exceeded, constraint failed, invalid key, read-only transaction, aborted or cancelled |
| Circuit breaker | opens after 10 failures, stays open 60 s, then allows 3 trial calls |

Two behaviors to know:

- When the breaker is open the call throws immediately (`Circuit breaker is open for IndexedDB operations`). That is why a burst of failures can make later, unrelated reads fail for a minute.
- If `navigator.onLine` is false it throws `Network is offline` even though IndexedDB is local. Network listeners are skipped inside the service worker, so this only matters in pages.

`indexedDBRetry.getStatistics()` returns the breaker state, active request count and the settings above. Import it in code, since it is not on `window`.

The retry variants are opt-in. Plain `dbHelper` calls do not retry.

## Database size and speed

- There is one database, `CodeMaster`, schema version 58. Inspect it under **Application → IndexedDB** on the dashboard tab. See [database schema](../architecture/database-schema.md).
- The biggest stores are the bundled `standard_problems` and the attempt history. If the dashboard is slow, check the size in Application → Storage first.
- Backup and restore are in Settings. Restoring replaces store contents, so it is also the clean way to shrink a bloated database.

## Memory

Content script and dashboard are ordinary pages, so use DevTools' **Memory** tab and take two heap snapshots a few minutes apart. The service worker is torn down by Chrome when idle, so a leak there resets itself.
