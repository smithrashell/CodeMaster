# Session Management

How sessions are created, resumed, kept from piling up, retired and completed. Per-type behavior is in [session-types.md](../features/session-types.md), tracking rotation in [tracking-sessions.md](../features/tracking-sessions.md).

Code: `SessionService` (`src/shared/services/session/sessionService.js`), the store functions in `src/shared/db/stores/sessions.js`, the classifier in `sessionClassificationHelpers.js`, and the message handlers in `src/background/handlers/sessionHandlers.js`.

## Rule: one in-progress session per type

`getOrCreateSessionAtomic(sessionType, 'in_progress', newSessionData)` is the enforcement point. It looks for an `in_progress` session of that type and returns it, or writes the new one if none exists, in a single IndexedDB transaction. Two concurrent creators cannot both win: the loser gets the winner's session back (`createNewSession` logs `Concurrent session detected, reusing`).

Two in-memory maps back it up inside the service worker:

- `sessionCreationLocks`: a second `getOrCreateSession` for the same type awaits the first caller's promise.
- `sessionRefreshLocks`: same for `refreshSession`, keyed `refresh_<type>`.

There is no `draft` state. New sessions are created `in_progress`. A session ends `completed`, or is deleted.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> in_progress : createNewSession
    in_progress --> completed : every problem attempted (checkAndCompleteSession)
    in_progress --> completed : tracking rotation
    in_progress --> completed : refreshSession without forceNew
    in_progress --> [*] : deleted (abandoned, or regenerated)
    completed --> [*]
```

Deletion rather than an `expired` status is deliberate: automatic cleanup was removed under Issue #193, and an `expired` row would never be collected. `cleanupStalledSessions` in `backgroundHelpers.js` is a stub that reports `{ cleaned: 0 }`.

## Getting a session

`getOrCreateSession(sessionType)`, called from the `getOrCreateSession` message handler:

1. `resolveAllowedSessionType`: a `full-interview` request is downgraded to `standard` while Full Interview is locked (`InterviewService.isModeAllowed`, fail-closed). This runs before the lock and the lookup, so repeated requests find the same in-progress standard session.
2. Take the per-type creation lock.
3. `expireAbandonedSessions(type)`: delete every `in_progress` session of that type that the classifier says to expire.
4. `getOrCreateSessionAtomic(type, 'in_progress', null)`: look for an in-progress one. If it is abandoned, `expireIfAbandoned` deletes it and the result is treated as none.
5. If found, return it. Otherwise `createNewSession(type)`.

`createNewSession(type)` calls `ProblemService.createSession()` for `standard`, or `ProblemService.createInterviewSession(type)` for the interview modes. It returns `null` when no problems come back. Otherwise it builds the record, writes it atomically, and caches it in `chrome.storage` via `saveSessionToStorage`.

### Which type an unqualified request gets

The message handler first resolves the type. An explicit `sessionType` (or `session_type`) in the request always wins. With none, `resolveAutoSessionType()` in `sessionTypeResolver.js` reads the `interviewMode` and `interviewFrequency` settings:

- no interview mode, or `disabled`: `standard`.
- `manual` frequency: `standard`, with a `showBanner` flag when nothing is in flight. The handler then answers `{ session: null }` so the page offers the interview-or-standard choice.
- any other frequency: `shouldCreateInterviewSession` decides whether an interview is due, otherwise `standard`.

If the cadence's interview mode is `full-interview` and it is still locked, the resolver returns `standard` with no banner, so the cadence never offers a mode you can't start.

If resolution throws, the handler falls through to `standard` rather than blocking session creation.

### Resuming

`resumeSession(type)` returns the latest `in_progress` session of the type if `isSessionTypeCompatible` allows it, else `null`. Compatibility is described in [session-types.md](../features/session-types.md). It also sets `current_problem_index` if missing and caches the session in storage.

### Regenerating

`refreshSession(type, forceNew)`, called with `forceNew = true` by the `refreshSession` handler (the banner's regenerate button):

- With `forceNew`, an existing session **must** exist, or the result is `null`. This stops a regenerate request from silently creating a session of the wrong type. The existing session is **deleted**, then a fresh one is created.
- Without `forceNew`, the existing session is marked `completed`, then a fresh one is created.

The same lock downgrade applies here, so regenerating can't produce a locked Full Interview session. The handler also clears `focusAreasLastChanged` after a regenerate.

## Staleness

`classifySessionState(session)` returns a label based on idle time (`last_activity_time`, falling back to `date`) and the session's type. The table of labels and thresholds is in [session-types.md](../features/session-types.md). Each label maps to a recommended action in `getRecommendedAction`, and only `expire` is acted on automatically (the deletion above).

The stale banner is a separate check. `checkSessionStaleness` in `sessionHandlers.js` returns `isSessionStale` with every `getOrCreateSession` response. It is true when:

- the classification is anything other than `active` or `unclear`, **or**
- `focusAreasLastChanged` in settings is later than the session's creation `date` (you changed your focus areas after the session was built).

The content script shows `SessionRegenerationBanner` when `isSessionStale` is true. A session with real progress is never discarded without the user pressing the button.

## Completion

After each attempt on a guided session, `checkAndCompleteSession(sessionId)` runs. Its return value is `false` (no such session), `[]` (completed, now or earlier) or the list of unattempted problems. When nothing is left unattempted it:

1. sets `status: "completed"`, `accuracy`, `duration` (minutes), `newProblemAccuracy` and `reviewAccuracy`;
2. writes the session;
3. `updateSessionStateOnCompletion`: increments `num_sessions_completed` and updates `last_performance` and `last_progress_date` in the `session_state` record, which is what adaptive sizing reads next time (see [adaptive-sessions.md](../features/adaptive-sessions.md));
4. sends `invalidateDashboardOnSessionComplete` so cached dashboard data is dropped;
5. resets `currentInterviewMode` in `chrome.storage.local` to standard;
6. `summarizeSessionPerformance`, which writes the `session_analytics` row. A failure here is logged and does not undo completion.

Matching is by `leetcode_id` as a number. A session problem without a valid one throws, because every problem is expected to be normalized when the session is built.

## Habit learning

`sessionHabitLearning.js` (`HabitLearningHelpers`) works out streaks, typical cadence and weekly progress from past sessions. The handlers `getSessionPatterns`, `checkConsistencyAlerts`, `getStreakRiskTiming` and `getReEngagementTiming` expose it for the Reminders UI. `getTypicalCadence` runs inside `HabitLearningCircuitBreaker`: it races the real analysis against a 5-second timeout, falls back to a default cadence on failure, and opens after 3 failures for 5 minutes. The breaker is used only there. Session creation does not use it.

## Message handlers

Registered in `sessionHandlers` and routed by `messageRouter.js`:

| Type | Purpose |
|---|---|
| `getOrCreateSession` | Resolve type, get or create, attach `isSessionStale`. 25 s timeout |
| `refreshSession` | Regenerate (`forceNew = true`). 20 s timeout |
| `getSession`, `getActiveSession`, `getCurrentSession` | Read the current session |
| `getSessionAnalytics`, `classifyAllSessions`, `manualSessionCleanup` | Stalled-session diagnostics |
| `getSessionMetrics` | Dashboard session metrics |
| `completeInterviewSession` | Finish an interview session |
| `getSessionPatterns`, `checkConsistencyAlerts`, `getStreakRiskTiming`, `getReEngagementTiming` | Habit learning |

UI code never touches the database. It sends one of these messages.

## Troubleshooting

| Symptom | Where to look |
|---|---|
| Two sessions of one type in progress | Should not happen. Check that creation goes through `getOrCreateSessionAtomic` and not a direct `saveNewSessionToDB`. |
| The same dead session keeps coming back | `expireIfAbandoned` only retires classifications whose action is `expire`. A stale one with attempts is meant to stay and show the banner. |
| Regenerate does nothing and returns an error | `refreshSession` with `forceNew` returns `null` when no session of that type exists. |
| Banner shows right after you change focus areas | Intended. `focusAreasLastChanged` is newer than the session. Regenerating clears it. |
| A new session never appears | `createNewSession` returns `null` when problem selection returns nothing. Check the service worker log for `No problems fetched`. |
