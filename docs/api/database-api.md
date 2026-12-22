# Database API Reference

The database layer is IndexedDB behind a shared helper (`dbHelper`) and one module per store. Services call these functions; UI code never does (it messages the background script instead). Every function below was checked against `chrome-extension-app/src/shared/db/`. For what each record looks like, see `docs/architecture/database-schema.md`.

## Database Overview

- **Database name**: `CodeMaster`
- **Version**: `DB_VERSION` in `src/shared/db/core/dbVersion.js` (56 at the time of writing)
- **Stores**: 17, declared in `STORES` in `src/shared/db/core/storeCreation.js`
- **Upgrades**: `db/migrations/migrationOrchestrator.js` backs the database up into `backup_storage`, then runs the version steps

## Core helper (`db/index.js`)

`dbHelper` is a singleton that caches one connection and reopens it if it drops.

```javascript
import { dbHelper } from "../db/index.js";

const db = await dbHelper.openDB();                         // raw IDBDatabase
const store = await dbHelper.getStore("problems", "readonly");

// Helpers that add timeout and retry (see indexedDBRetryService.js):
const problem = await dbHelper.getRecord("problems", problemId);
await dbHelper.putRecord("settings", { id: "user_settings", data });
const all = await dbHelper.getAllRecords("attempts");
const n = await dbHelper.countRecords("sessions");
await dbHelper.deleteRecord("sessions", sessionId);
await dbHelper.executeTransaction(["problems", "attempts"], "readwrite", (tx) => { /* … */ });
```

Also on the helper: `openDBWithRetry`, `getStoreWithRetry`, `streamRecords`, `ensureIndex`, `validateDatabaseIntegrity`, `repairDatabase` and `getHealthStats`. `dbHelper` is exported through a Proxy (`dbHelperProxy`) whose job is to redirect the database-opening methods to a test database when `globalThis._testDatabaseActive` is set. That is how the in-extension test harness runs against `CodeMaster_test`.

## Store modules (`db/stores/`)

### `attempts.js`

| Function | What it does |
|---|---|
| `addAttempt(attemptData)` | An older, simpler recording path: attaches to the resumed or newly created session, reschedules the problem with FSRS, writes the attempt, problem and session in one transaction, and calls `checkAndCompleteSession`. It does not update node mastery, cells or relationships, and nothing in the extension calls it (only the test harness). The live path is `AttemptsService.addAttempt` in `services/attempts/attemptsService.js`. |
| `getAttemptsByProblem(problemId)` | Attempts for one problem (`by_problem_id`). |
| `getAttemptsBySessionId(sessionId)` | Attempts for one session. |
| `getMostRecentAttempt(problemId)` | The latest attempt for a problem. |
| `getAllAttempts()` | Every attempt. |
| `saveAttempts(attempts)` | Bulk write. |

The fields `createAttemptRecord` accepts (used by both paths) are listed in `docs/architecture/database-schema.md`.

### `problems.js`

| Function | What it does |
|---|---|
| `addProblem(problemData)` | Creates the problem record (box 1, stability 1.0) and records its first attempt. Returns the existing record if the problem is already stored. |
| `getProblem(problemId)` | By `problem_id`. |
| `checkDatabaseForProblem(leetcodeId)` | Looks a problem up by LeetCode number. |
| `getProblemByDescription(description, slug)` | Lookup by title text. |
| `saveUpdatedProblem(problem)` | Writes a changed problem. |
| `fetchAllProblems()` | Every problem. |
| `fetchProblemsByIdsWithTransaction(db, ids)` | Batch read inside a caller's transaction. |
| `countProblemsByBoxLevel()` | Count per `box_level`. |
| `getProblemsWithHighFailures(...)` | Problems with many unsuccessful attempts. |
| `getProblemWithOfficialDifficulty(leetCodeID)` | Problem plus the official difficulty from `standard_problems`. |
| `fixCorruptedDifficultyFields()` | Repair: restores `difficulty` from `standard_problems`. |

Scheduling fields on a problem (`stability`, `fsrs_difficulty`, `review_schedule`, `last_attempt_date`, `box_level`) are written by `reviewProblem` in `utils/fsrs/fsrsAdapter.js`, not by this module.

### `sessions.js`

| Function | What it does |
|---|---|
| `getOrCreateSessionAtomic(type, status, newSessionData)` | In one transaction, returns the newest session of that type and status, or writes `newSessionData` if there is none. This is what stops two concurrent callers creating two sessions. |
| `getLatestSessionByType(type, status)` | Newest session via the `by_session_type_status` index. |
| `getLatestSession()` | Newest session of any type. |
| `getSessionById(id)` | By id. |
| `getAllSessions()` | Every session. |
| `saveNewSessionToDB(session)` / `updateSessionInDB(session)` / `deleteSessionFromDB(id)` | Plain writes. |
| `saveSessionToStorage(session, updateDatabase)` | Mirrors the session into `chrome.storage` for the content script. |
| `buildAdaptiveSessionSettings()` | Computes session length, new-problem count and difficulty cap for the next session. See `docs/features/adaptive-sessions.md`. |
| `getSessionPerformance(...)` | Accuracy and timing over recent sessions. |
| `evaluateDifficultyProgression(accuracy, settings)` | Updates the difficulty cap after a session. |

### `tag_mastery.js` (node mastery)

| Function | What it does |
|---|---|
| `updateTagMasteryForAttempt(problem, attempt)` | Credits the attempt to the problem's DS and technique nodes and updates cell progress in the same transaction. |
| `getTagMastery()` | Every node record. Returns `[]` after a 10 s timeout or an error. |
| `getAllTagMastery()` | Every node record, with no timeout guard. |
| `upsertTagMastery(record)` | Writes one record. |
| `calculateTagMastery()` | Rebuilds mastery for every node from attempt history. |
| `calculateMasteryRatio(record, windowSize)` | Recency-weighted success ratio over `recent_results`. |
| `getMasteryWindowSize(nodeId)` | How many recent attempts a node's accuracy gate looks at. |
| `getMasteryRequirements(nodeId)` | The gate thresholds for one node. |
| `calculateNodeMinimumAttempts(problemCounts)` | Volume floor for a node. |
| `extractNodeMasteryInputs(nodeId, record)` | The four raw gate inputs (volume, unique, accuracy, breadth). |

### `cell_progress.js`

| Function | What it does |
|---|---|
| `getCellProgress(cell)` / `getAllCellProgress()` | Read. |
| `initializeCellProgress(cell, ds, technique, problemCounts)` | Default record, starting at the lowest difficulty the cell has. |
| `updateCellProgressForAttempt(...)` | Counts one attempt on a record (in memory). |
| `evaluateDifficultyStep(...)` / `setCellDifficulty(...)` | Difficulty stepping. |
| `isCellLocallyMastered(...)` / `isCellStruggling(...)` | Cell-scoped signals. |
| `calculateCellProgress(maxDifficulty)` | Rebuilds every record from attempt history. |
| `getCellProgressRecord(store, cell)` / `saveCellProgressRecord(store, record)` | Read and write inside a caller's transaction. |

Cell selection (which cells are active, resume, overdwell) is in `cellSelection.js` and `cellProblemSelection.js`; the rules are in `docs/traversal-algorithm-spec.md`.

### `sessionAnalytics.js`

| Function | What it does |
|---|---|
| `storeSessionAnalytics(sessionSummary)` | Writes the summary for a completed session. |
| `getSessionAnalytics(sessionId)` | One summary. |
| `getRecentSessionAnalytics(limit = 30)` | Most recent summaries. |
| `getSessionAnalyticsRange(startDate, endDate, limit = 100)` | By date range. |
| `getSessionAnalyticsByAccuracy(...)` | By accuracy range. |
| `cleanupOldSessionAnalytics(retentionDays = 365)` | Retention cleanup. |

### `standard_problems.js`

`getProblemFromStandardProblems(slug)`, `getAllStandardProblems()`, `fetchProblemById(problemId)`, `insertStandardProblems()` (seeds from `constants/standard_problems_classified.json`), `updateStandardProblems(...)`, `updateStandardProblemsFromData(problems)` and `needsStandardProblemsRefresh(existingRecords)`.

### `node_relationships.js`

`getNodeRelationshipStrength(a, b)`, `updateNodeRelationshipStrength(a, b, strength)`, `getAllNodeRelationshipStrengths()`, `getNodeRelationshipsForNode(nodeId)`, `updateNodeRelationships(attempt)` (reweights node pairs after an attempt), and `weakenNodeRelationshipsForSkip(problemId)` / `weakenNodeRelationshipsForNotRelevant(problemId)`. Structural relatedness comes from `constants/problemRelatedness.js`, and `relatedProblemSelection.js` combines the two.

### `excludedProblems.js`

`excludeProblem(leetcodeId, reason, { backoff })`, `isExcluded(leetcodeId)`, `getExcludedIds()` and `seedUnclassifiedExclusions()`.

### `hint_interactions.js`

`saveHintInteraction(data)`, the readers `getInteractionsByProblem`, `getInteractionsBySession`, `getInteractionsByHintType`, `getInteractionsByAction`, `getInteractionsByDateRange`, `getInteractionsByDifficultyAndType` and `getAllInteractions`, plus `getInteractionStats()`, `getHintEffectiveness()` and `deleteOldInteractions(cutoffDate)`.

### `strategy_data.js`

`getAllStrategies()`, `isStrategyDataLoaded()`, `insertStrategyData()` and `getAllSeededStrategyNodes()`. Lookups of primer content go through `constants/nodePrimers.js` (`getStrategyForNode`, `getAllStrategyNodes`), not the database.

### Removed

`tag_relationships` (renamed `tag_taxonomy` in v53) was deleted in v54, and `pattern_ladders` in v51. `getTagRelationships`, `getTagsByClassification`, `getPatternLadder` and the other functions that served them no longer exist. Relatedness is in-memory (`constants/problemRelatedness.js`), and per-cell difficulty stepping is `cell_progress`.

## Core modules (`db/core/`)

- `limit.js` exports `getMostRecentLimit(id)`. Despite the name it reads `standard_problems` and returns that problem's difficulty. There is no `addLimit`.
- `storeCreation.js`: `STORES`, `ensureIndex`, and one `create…Store` function per store.
- `dbVersion.js`: `DB_VERSION`.

## Backup and restore (`db/migrations/backupDB.js`)

| Function | What it does |
|---|---|
| `backupIndexedDB(storeNames)` | Dumps stores into the `backup_storage` record `latestBackup`. |
| `createDownloadableBackup(storeNames)` | Builds a backup object without saving it. |
| `getBackupableStoreNames()` | Which stores can be backed up. |
| `getBackupFile()` | Reads the saved backup. |
| `restoreIndexedDB(backupData, storeNames)` | Restores the chosen stores, or every store in the backup. |

There is no `restoreDB.js`, and nothing schedules backups. They run before a schema upgrade, before the one-time FSRS migration (`problems` only), before rebuilding `node_relationships`, and on the `backupIndexedDB`, `createDownloadableBackup` and `restoreIndexedDB` messages handled in `background/handlers/storageHandlers.js`.

## Relationships

```
sessions.id            = attempts.session_id = session_analytics.session_id = hint_interactions.session_id
problems.problem_id    = attempts.problem_id
problems.leetcode_id   = standard_problems.id
standard_problems.cell = cell_progress.cell
tag_mastery.tag        = a node id (a primary_ds or primary_technique value)
```

## Patterns that matter

- **Atomic get-or-create.** Session creation goes through `getOrCreateSessionAtomic` so concurrent callers share one session.
- **Dates.** `attempts.attempt_date` is always an ISO string (`new Date(x).toISOString()`). Indexes sort by key type first, so a stray `Date` row sorts apart from the string rows and breaks `by_attempt_date` and `by_problem_and_date`.
- **Timeouts.** `getTagMastery` swallows errors and returns `[]`. Code that must distinguish "no data" from "failed" should call `getAllTagMastery`.
- **One transaction for related writes.** Recording an attempt writes `problems`, `attempts` and `sessions` in a single transaction, and `updateTagMasteryForAttempt` writes node mastery and cell progress together.
- **No direct access from UI.** Components send a message to the background script (see `docs/guides/chrome-messaging.md`).
