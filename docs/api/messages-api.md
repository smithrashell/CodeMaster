# Message Reference

Every message the background service worker answers. For how to send one, see the [messaging guide](../guides/chrome-messaging.md).

**Source of truth:** `src/background/handlers/*.js` (the handler registries) and `src/background/messageRouter.js`. If this page and the code disagree, the code wins. Please fix the page.

## Envelope

A request is a plain object with a `type` and any fields the handler reads:

```javascript
chrome.runtime.sendMessage({ type: "getSettings" }, (response) => { /* ... */ });
```

Responses are **not** uniform. There are four shapes in use, and the tables below say which one each message uses:

| Shape | Looks like | Failure looks like |
|---|---|---|
| `result` | `{ result: <data> }` | `{ error: "<message>" }` |
| `success/data` | `{ success: true, data: <data> }` | `{ error }` or `{ success: false, error }` |
| `status/data` | `{ status: "success", data }` | `{ status: "error", error }` or `{ status: "error", message }` |
| bare | the data itself, or named fields (`{ session }`) | varies, see the row |

Always check for `error` (and `status === "error"` / `success === false`) before reading data.

## Sessions

Handlers in `sessionHandlers.js`. Concepts are in [Session Management](../architecture/session-management.md).

| Type | Request fields | Response | Notes |
|---|---|---|---|
| `getOrCreateSession` | `sessionType` or `session_type` (optional) | `{ session, isSessionStale, backgroundScriptData }` | With no type, the cadence picks one. `{ session: null }` means "show the interview banner". A locked Full Interview request is downgraded. On failure: `{ session: null, error, isEmergencyResponse: true }`. 25 s timeout. |
| `refreshSession` | `sessionType` or `session_type` | `{ session, isSessionStale: false, ... }` | Regenerates. Runs the same lock check as `getOrCreateSession`. |
| `getSession` | none | `{ session }` | The in-progress session. |
| `getActiveSession` | none | `{ session }` | `{ session: null }` on failure. |
| `getCurrentSession` | none | `{ session }` | On failure: `{ error, session: [] }`. |
| `completeInterviewSession` | `sessionId` | `{ completed, unattemptedProblems, ... }` | Ends an interview session early. |
| `checkInterviewFrequency` | none | `{ session, ... }` | Used by the interview banner cadence. |
| `manualSessionCleanup` | none | `{ result }` | |
| `classifyAllSessions` | none | `{ classifications }` | |
| `getSessionAnalytics` | none | bare analytics object | |
| `getSessionMetrics` | `options` | `{ result }` | |
| `getSessionPatterns` | none | `{ result }` | Habit learning. |
| `checkConsistencyAlerts` | none | `{ result }` | On failure: `{ result: { hasAlerts: false, ... } }`. |
| `getStreakRiskTiming` | none | `{ result }` | |
| `getReEngagementTiming` | none | `{ result }` | |

## Problems and attempts

Handlers in `problemHandlers.js`.

| Type | Request fields | Response | Notes |
|---|---|---|---|
| `getProblemByDescription` | `description`, `slug` | `{ success: true, ...problem }` | Content script lookup by LeetCode page. |
| `addProblem` | `contentScriptData` | service result | **This is how an attempt is recorded.** It adds or updates the problem and routes the attempt to a session. Retries internally. |
| `problemSubmitted` | none | `{ success: true, message }` | Broadcasts `problemSubmitted` to every open tab so content scripts refresh. |
| `skipProblem` | `leetcodeId`, `skipReason` | service result | Errors: `Invalid problem ID`, `No active session`. |
| `getAllProblems` | none | `success/data` | |
| `getProblemById` | `problemId` | `success/data` | |
| `getProblemAttemptStats` | `problemId` | `success/data` | |
| `countProblemsByBoxLevel` | `forceRefresh` | `success/data` | `forceRefresh` retries at high priority. |
| `getLibraryRecall` | none | `success/data` | |
| `getSimilarProblems` | `problemId`, `limit` (default 5) | `{ similarProblems }` | Empty list on failure. In `strategyHandlers.js`. |
| `getLimits` | `id` (problem id) | `{ limits: { limit, Time, adaptiveLimits } }` | Timer limits. In `messageRouter.js`. |

## Settings and storage

Handlers in `storageHandlers.js`.

| Type | Request fields | Response | Notes |
|---|---|---|---|
| `getSettings` | none | settings object (bare) | |
| `setSettings` | `message` (the settings object) | service result | Stamps `focusAreasLastChanged` when focus areas change (this is what makes a session stale), clears the adaptive-limits cache, mirrors settings to `chrome.storage.local`, and updates `currentInterviewMode`. |
| `getStorage` / `setStorage` / `removeStorage` | `key` (and `value` for set) | service result | Thin wrapper over `StorageService`. |
| `getSessionState` | none | bare | |
| `getWelcomeBackStrategy` | none | `{ type, ... }` | `{ type: "normal" }` on failure. |
| `dismissWelcomeBack` | `timestamp`, `daysSinceLastUse` | `{ status }` | |
| `recordRecalibrationChoice` | none | `{ status }` | |
| `createDiagnosticSession` | `problemCount` (default 5), `daysSinceLastUse` | `{ status, ... }` | |
| `processDiagnosticResults` | `sessionId`, `attempts` | `{ status, ... }` | |
| `createAdaptiveRecalibrationSession` | `daysSinceLastUse` | `{ status, ... }` | |
| `processAdaptiveSessionCompletion` | `sessionId`, `accuracy`, `totalProblems` | `{ status, ... }` | |

### Backup and restore

| Type | Request fields | Response |
|---|---|---|
| `backupIndexedDB` | none | `{ message }` |
| `getBackupFile` | none | `{ backup }` |
| `getBackupableStoreNames` | none | `{ status, storeNames }` |
| `createSelectiveBackup` | `storeNames` | `{ status, backup }` |
| `restoreFromBackupFile` | `backupData`, `storeNames` | `{ status, ...result }` |

## Interview mode

| Type | Request fields | Response | Notes |
|---|---|---|---|
| `getInterviewReadiness` | none | `{ interviewLikeUnlocked, fullInterviewUnlocked, reasoning, metrics }` | **Fails closed.** If the assessment throws, both flags are `false` and `reasoning` says to try again. Only Full Interview is actually gated. Interview-like is advisory. |
| `getInterviewAnalytics` | `filters` (date range) | `{ analytics, metrics, recommendations, ... }` | On failure: empty `analytics`, `metrics`, `recommendations` plus `error`. |

## Dashboard and analytics

Handlers in `dashboardHandlers.js`. All pass `request.options` (default `{}`) through to the dashboard service and answer with the `result` shape unless noted.

| Type | Notes |
|---|---|
| `getDashboardStatistics` | |
| `getLearningProgressData` | |
| `getGoalsData` | Also loads settings, sessions, attempts, problems and hint totals. |
| `getStatsData` | |
| `getSessionHistoryData` | |
| `getProductivityInsightsData` | |
| `getLearningEfficiencyData` | No options. |
| `getFocusAreaAnalytics` | Cached. |
| `clearFocusAreaAnalyticsCache` | Returns `{ result: "Cache cleared successfully" }`. |
| `getAvailableTagsForFocus` | Reads `request.userId`. |
| `getLearningStatus` | Bare `{ totalSessions, learningPhase, dataSpanDays }`. Falls back to `learningPhase: true` on failure. |
| `recalculateTagMastery` | Recomputes node and cell mastery from the full attempt history, then realigns the active cell pointer. Returns `{ result: { success: true } }`. |
| `getStrategyMapData` | `status/data`. In `messageRouter.js`. |

## Cell traversal

Handlers in `cellTraversalHandlers.js`. All use the `result` shape. See the [traversal spec](../traversal-algorithm-spec.md).

| Type | Request fields |
|---|---|
| `getCellTraversalState` | none |
| `setNextCellOverride` | `fromCell`, `toCell` |
| `clearNextCellOverride` | `fromCell` (returns `{ result: { cleared: true } }`) |
| `getCellAttemptLog` | `cell` |
| `getNodeAttemptLog` | `nodeId`, `nodeType` |
| `getAttemptedProblemStatus` | none |

## Hints and strategy

| Type | Request fields | Response | Notes |
|---|---|---|---|
| `saveHintInteraction` | `interactionData` (or `data`), `sessionContext` | `{ interaction }` | Adds the problem's current `box_level` before saving. |
| `isStrategyDataLoaded` | none | `status/data` | |
| `DATABASE_OPERATION` | `operation`, `params` | `status/data` | Generic store access. Operations: `getRecord`, `addRecord`, `updateRecord`, `deleteRecord`, `getAllFromStore`. `params` carries `storeName` plus `id` or `record`. |

## Onboarding

Handlers in `onboardingHandlers.js`.

| Type | Request fields |
|---|---|
| `onboardingUserIfNeeded` | none |
| `checkInstallationOnboardingStatus` | none (returns `{ isComplete, ... }`) |
| `checkContentOnboardingStatus` | none |
| `checkOnboardingStatus` | none |
| `completeOnboarding` | none |
| `updateContentOnboardingStep` | `step` |
| `completeContentOnboarding` | none |
| `checkPageTourStatus` | `pageId` |
| `markPageTourCompleted` | `pageId` |
| `resetPageTour` | `pageId` |

## Service worker and diagnostics

| Type | Response | Notes |
|---|---|---|
| `navigate` | `{ result: "success" }` or `{ result: "error" }` | Fields `route`, `time`. Forwards `{ navigate: true, route, time }` to the active tab's content script. `{ result: "error" }` if there is no active tab. |
| `PING` | `{ status: "PONG", timestamp }` | Answered before the queue. Keeps the worker awake. |
| `HEALTH_CHECK` | health report plus memory | Answered before the queue. |
| `backgroundScriptHealth` | `status/data` | Queue and timeout counters. |
| `emergencyReset` | `{ status: "success" }` | Resets the health counters (start time, request and timeout counts). It does not clear the queue or touch IndexedDB. |
| `TEST_FUNCTIONS_AVAILABLE`, `RUN_SIMPLE_TEST` | `status/data` | Only meaningful in the development build, which loads the test harness. |

Any other `type` gets `{ error: "Unknown request type" }`.

## Broadcast to tabs

The worker also sends one message the other way: `problemSubmitted`, via `chrome.tabs.sendMessage` to every open tab. `content/` listens for it in `useMainHooks.js` and `ProblemGeneratorHooks.js`.
