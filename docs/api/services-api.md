# Services API Reference

The service layer holds the business logic between the UI and the database. UI code reaches it only through the background script (see `docs/guides/chrome-messaging.md`); services open the database directly through `db/stores/`. Every method name below was read from the code, and the file paths are under `chrome-extension-app/src/`.

Most services are object literals (`export const XService = { … }`). `InterviewService`, `AdaptiveLimitsService`, `IndexedDBRetryService` and `StrategyService` are classes.

## Session and problem services (`shared/services/`)

### `ProblemService` (`problem/problemService.js`)

Builds the problem list for a session.

- `createSession()`: a standard session. Fetches settings and focus areas, then assembles problems by priority (triggered reviews, learning reviews, new problems from active cells, passive mastered reviews, fallback). The priority order is in `docs/features/adaptive-sessions.md`.
- `createInterviewSession(mode)`: an interview session for `interview-like` or `full-interview`.
- `fetchAndAssembleInterviewProblems(...)`: the interview problem mix (mastered, near-mastery, challenging or wildcard).
- `generateSessionWithRetry(...)` / `addOrUpdateProblemWithRetry(...)`: the same operations with retry (`problemServiceRetry.js`).
- `addOrUpdateProblem(...)` and `addOrUpdateProblemInSession(session, problem, attemptId)`: write a problem and attach it to a session.
- `addProblemReasoningToSession(...)`: attaches "why this problem" reasons.
- `getProblemByDescription(...)`, `getAllProblems()`, `countProblemsByBoxLevel()`, `updateProblemsWithRatings()`.
- `getLibraryRecall()`: FSRS predicted recall across attempted problems (`summarizeRecall`).

Helpers: `newProblemGate.js` (`evaluateNewProblemGate`), `problemServiceSession.js` (`rankDueReviews`), `problemServiceInterview.js`, `problemNormalizer.js`.

### `SessionService` (`session/sessionService.js`)

Session lifecycle.

- `getOrCreateSession(sessionType)`: the entry point. Applies the Full Interview lock first, then returns the in-progress session of that type or creates one.
- `resolveAllowedSessionType(sessionType)`: turns a locked `full-interview` request into `standard`.
- `resumeSession(sessionType)`, `createNewSession(sessionType)`, `refreshSession(sessionType, forceNew)` (also lock-aware).
- `checkAndCompleteSession(sessionId)`: completes a session once every problem has been attempted.
- `summarizeSessionPerformance(session)`: the post-session analysis (accuracy, difficulty mix, mastery deltas, interview analysis), stored in `session_analytics`.
- `updateSessionStateOnCompletion(session)` / `updateSessionStateWithPerformance(...)`: update `session_state`.
- `expireIfAbandoned(session)` / `expireAbandonedSessions(sessionType)`: retire abandoned sessions.
- `isSessionTypeCompatible(...)` / `detectSessionTypeMismatch(...)`.
- `calculateMasteryDeltas`, `analyzeSessionDifficulty`, `generateSessionInsights`, `logSessionAnalytics`.

### `InterviewService` (`session/interviewService.js`)

- `getInterviewConfig(mode)`: the settings for `standard`, `interview-like` or `full-interview` (problem count, hint limit, time multiplier).
- `assessInterviewReadiness()`: which modes are unlocked and why not. Returns `interviewLikeUnlocked`, `fullInterviewUnlocked`, `reasoning` and `metrics`. Fails closed.
- `isModeAllowed(mode)`: `{ allowed, reasoning }`. Only `full-interview` can be refused.
- `createInterviewSession(mode)`, `buildInterviewProblemCriteria(...)`.
- `calculateTransferMetrics(...)`: per-session transfer metrics.
- `getInterviewInsightsForAdaptiveLearning()`: the last 30 days of interview results, turned into adjustments for session length, difficulty, new-problem count and focus breadth.

See `docs/features/interview-sessions.md`. Related modules: `interviewTransferMetrics.js`, `interviewBaselines.js`, `interviewCellHelpers.js`, `sessionInterviewHelpers.js` (`shouldCreateInterviewSession`, `summarizeInterviewPerformance`).

### `AttemptsService` (`attempts/attemptsService.js`)

The object has three members: `addAttempt(attemptData, problem)`, `getMostRecentAttempt(problemId)` and `getProblemAttemptStats(...)`. `addAttempt` is how every attempt is recorded (`problems.js` `addProblem` and `ProblemService` both call it).

`addAttempt` validates the input, then attributes the attempt to a session through the file-private `SessionAttributionEngine` class:

- If there is an active guided session and the problem is one of its problems and has not been attempted in it yet, the attempt attaches to that session (`attachToGuidedSession`).
- Otherwise, including a re-attempt of a problem already done in the guided session, it goes to a **tracking session** (`getRecentTrackingSession` / `createTrackingSession`; see `docs/features/tracking-sessions.md`).

`processAttemptWithSession` then does the recording:

1. `calculateLeitnerBox` reschedules the problem with FSRS.
2. The attempt, the problem and the session are written in one transaction.
3. Each of these runs in its own try/catch, so a failure in one does not block the rest: `updateTagMasteryForAttempt` (node mastery and cell progress), `advanceActiveCellsAfterAttempt` (may move the active cell), `updateNodeRelationships`.
4. For a guided session only, `SessionService.checkAndCompleteSession` runs. Tracking sessions do not auto-complete.

`db/stores/attempts.js` also exports an `addAttempt`. Nothing in the extension calls it; only the in-extension test harness does. Use `AttemptsService.addAttempt`.

### `TagService` (`attempts/tagServices.js`)

Node mastery and focus areas. The name predates the migration to DS/technique nodes; it is still keyed by `tag` internally.

- `getCurrentLearningState()` / `getCurrentTier()`: mastered and focus node ids, ranked by closeness to mastery.
- `getAvailableTagsForFocus()`: the nodes a user can choose as focus areas.
- `checkFocusAreasGraduation(...)` / `graduateFocusAreas(...)`: replace focus areas that have been mastered.

Mastery recalculation is `calculateTagMastery()` in `db/stores/tag_mastery.js`, not a method here.

### `CellTraversalService` (`cells/cellTraversalService.js`)

The DS×technique cell grid.

- `getCellTraversalState()`: the full grid state for the UI.
- `getCellAttemptLog(cell)` / `getNodeAttemptLog(nodeId, nodeType)` / `getAttemptedProblemStatus()`.
- `realignActiveCellPointer()`, `setNextCellOverride(fromCell, toCell)`, `clearNextCellOverride(...)`.
- Also exported on their own: `buildCellPath()`.

### `ScheduleService` (`schedule/scheduleService.js`)

- `getDailyReviewSchedule(maxProblems)`, `isDueForReview(reviewDate)`, `isRecentlyAttempted(...)`.

The scheduling algorithm is not here. It is `utils/fsrs/fsrsAdapter.js`; see `docs/features/fsrs-scheduling.md`.

### `RecalibrationService` (`schedule/recalibrationService.js`)

Welcome-back handling after a long break: `getWelcomeBackStrategy(daysSinceLastUse)`, `createAdaptiveRecalibrationSession(options)`, `processAdaptiveSessionCompletion(sessionData)`, plus `createDiagnosticSession` and `processDiagnosticResults`. Reached from the background through `storageHandlers.js` and used by `app/hooks/useWelcomeBack.js`.

### `AdaptiveLimitsService` (`attempts/adaptiveLimitsService.js`)

`getLimits(problemId)`, `calculateAdaptiveLimit(...)`, `getPerformanceReport()`, `getUserSettings()` / `updateUserSettings(...)`, `clearCache()`. Per-problem time limits from the user's own history.

### `HintInteractionService` (`hints/hintInteractionService.js`)

`saveHintInteraction(data)`, `getProblemAnalytics(problemId)`, `getSessionAnalytics(sessionId)`, `getSystemAnalytics()`, `cleanupOldData()`. `hintAttribution.js` works out which cell and chain nodes a hint was spent on.

### Onboarding (`focus/onboardingService.js`)

Plain exported functions, not an object: `onboardUserIfNeeded()`, `checkOnboardingStatus()`, `completeOnboarding()`, `resetOnboarding()`, the content-tour pair `checkContentOnboardingStatus()` / `completeContentOnboarding()`, and the per-page tours `checkPageTourStatus(pageId)` / `markPageTourCompleted(pageId)`.

### `sessionHabitLearning.js` (`session/`)

Streak, cadence and reminder timing: `getCurrentStreak()`, `getTypicalCadence()`, `getWeeklyProgress()`, `getStreakRiskTiming()`, `getReEngagementTiming()`, `checkConsistencyAlerts(reminderSettings)`. Its calls go through `HabitLearningCircuitBreaker.safeExecute(enhancedFn, fallbackFn, name)`, which runs the full logic with a 5 s timeout and falls back to a simple default after 3 failures, retrying after 5 minutes.

## Infrastructure

### `StorageService` (`storage/storageService.js`)

Chrome storage plus the IndexedDB-backed records: `get(key)`, `set(key, value)`, `remove(key)`, `getSettings()`, `setSettings(settings)`, `getSessionState(key)`, `setSessionState(key, data)`, `getLastActivityDate()` / `updateLastActivityDate()` / `getDaysSinceLastActivity()`. Note `setSettings`, not `saveSettings`. `getSettings` writes the defaults on first read.

### `IndexedDBRetryService` (`storage/indexedDBRetryService.js`)

Exported as the singleton `indexedDBRetry`.

- `executeWithRetry(operation, options)`: runs a database operation with a timeout, up to 4 retries (5 attempts) with exponential backoff from 100 ms (100, 200, 400, 800, 1600), jitter, and de-duplication of identical in-flight requests.
- Timeouts: 10 s default, 3 s for `quickTimeout`, 30 s for `bulkTimeout`.
- Circuit breaker: opens after 10 failures and resets after 60 s. See `getCircuitBreakerStatus()`, `resetCircuitBreaker()`, `getStatistics()`.
- Priority adjusts the delay: `high` halves it, `low` doubles it.

### `ChromeAPIErrorHandler` (`chrome/chromeAPIErrorHandler.js`)

`sendMessageWithRetry(message, options)`, `sendMessageWithTimeout(...)`, `storageGetWithRetry(...)`, `storageSetWithRetry(...)`, `tabsQueryWithRetry(...)`, `areAPIsAvailable()`, `getExtensionContext()`, `handleGracefulDegradation(...)`, `monitorExtensionHealth()`. This is what UI code uses to message the background script.

### `ErrorReportService` (`monitoring/ErrorReportService.js`)

Stores reports in `error_reports`: `resolveErrorReport(id)`, `addUserFeedback(...)`, `getErrorStatistics()`, `cleanupOldReports()`, `exportErrorReports()`. Falls back to `localStorage` if IndexedDB is unavailable.

### `NavigationService` (`chrome/navigationService.js`)

`navigate(...)`.

### Data integrity (`dataIntegrity/`)

`integrityCheckHelpers.js` and `integrityCheckValidators.js`: the checks behind the data-integrity feature (`docs/features/data-integrity.md`).

## Content-script services (`content/services/`)

- `StrategyService` (class, static methods): `getHintLadder(problem, tags)`, `getNodePrimers(tags)`, `getSolutionComparison(problem)`, `getStrategyForNode(nodeId)`. Hints come from each problem's own verified solution chain.
- `problemReasoningService.js`: `generateSessionReasons(problems)`, `enrichSelectionReason(problem, context)`, `buildCellReasoningContext()`, and `REASON_TYPES`. Cell-aware "Why this problem?" text.
- `chromeMessagingService.js`: `ChromeMessagingService`, exported as the `chromeMessaging` singleton.

## Dashboard services (`app/services/dashboard/`)

Data for the dashboard pages. `dashboardService.js` exports `getDashboardStatistics`, `getStatsData`, `getLearningProgressData`, `getGoalsData`, `getSessionHistoryData`, `getProductivityInsightsData`, `getFocusAreaAnalytics`, and re-exports `getInterviewAnalyticsData`, `getSessionMetrics` and `getLearningEfficiencyData`, plus the cache helpers `invalidateAllDashboardCaches` and `invalidateDashboardOnSessionComplete`. The background handlers in `background/handlers/dashboardHandlers.js` call these. `mockDashboardService.js` serves fake data when `USE_MOCK_SERVICE=true`.

## Patterns

**Services are not isolated from each other.** `SessionService` calls `ProblemService`, `InterviewService` and the stores; `AttemptsService` calls `SessionService` and the mastery, cell and relationship stores. The rule that matters is the one above the services: UI never reaches them directly.

**Wrap optional logic in the circuit breaker.** `HabitLearningCircuitBreaker.safeExecute(enhancedFn, fallbackFn, name)` is the existing pattern for "try the clever path, fall back to a safe default".

**Prefer the retry wrappers.** In a service, `indexedDBRetry.executeWithRetry(...)` for database calls and `ChromeAPIErrorHandler.sendMessageWithRetry(...)` for messages, rather than bare calls.

## Testing

Service tests live in `shared/services/__tests__/` and each service's own `__tests__/` folder. `mockDataFactories.js` has shared test data. Run everything with `npm run test:ci`; the coverage thresholds are 50% lines and 40% branches globally.
