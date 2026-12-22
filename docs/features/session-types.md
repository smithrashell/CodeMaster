# Session Types

Every session row carries a `session_type`. There are four values: `standard`, `interview-like`, `full-interview` and `tracking`. The first three are **guided**: CodeMaster builds a fixed list of problems for them. `tracking` is a background record of problems you solved on your own.

Where each fact lives:

| Topic | Source |
|---|---|
| Interview mode settings (length, hints, timing, mix) | `InterviewService.INTERVIEW_CONFIGS` in `src/shared/services/session/interviewService.js` |
| Session creation, resume, compatibility | `SessionService` in `src/shared/services/session/sessionService.js` |
| Attempt routing and tracking rotation | `SessionAttributionEngine` in `src/shared/services/attempts/attemptsService.js` |
| Staleness classification | `src/shared/services/session/sessionClassificationHelpers.js` |

## The four types

| | Standard | Interview-like | Full interview | Tracking |
|---|---|---|---|---|
| Created by | You or the cadence setting | You or the cadence setting | You or the cadence setting | Automatically, never by request |
| Problems | Built from reviews and new problems | 3-5 | 3-4 | None up front, `problems` is always `[]` |
| Hints | Unlimited | Max 2 per problem | None | Unlimited |
| Timing | None | Pressure indicators, 1.5x allowance (Easy 22, Medium 37, Hard 60 minutes) | Hard cutoff, 1.0x (Easy 15, Medium 25, Hard 40 minutes) | None |
| UI mode | `full-support` | `pressure-indicators` | `minimal-clean` | the normal page |
| Finishes when | Every problem has an attempt | Every problem has an attempt | Every problem has an attempt | It rotates (see [tracking-sessions.md](tracking-sessions.md)) |
| Locked until ready | No | No | **Yes** | No |

Only `full-interview` is locked. `SessionService.getOrCreateSession` and `refreshSession` run the requested type through `resolveAllowedSessionType`, which asks `InterviewService.isModeAllowed` and downgrades a locked `full-interview` request to `standard`. The check fails closed, so an error while assessing readiness keeps the lock on. Interview-like is advisory and never blocked. The requirements are in [interview-sessions.md](interview-sessions.md) and [adaptive-sessions.md](adaptive-sessions.md).

### Standard

Built by `ProblemService.createSession()`. Length, review/new split and difficulty cap all adapt to your recent sessions, and `adaptive-sessions.md` walks through that pipeline. In order of priority it fills the session with triggered reviews, learning reviews (boxes 1-5), new problems from your focus cells, then passive mastered reviews if there is still room.

### Interview-like and full interview

Built by `ProblemService.createInterviewSession(mode)`. The per-mode settings come straight from `INTERVIEW_CONFIGS`, so change numbers there and nowhere else. Both use a 60 / 30 / 10 mix: mastered cells, near-mastery cells, and a last slice that is called `challenging` for interview-like and `wildcard` for full interview. The selection code treats the two names as the same slice. The session stores its `interviewConfig`, `interviewMetrics` and `mastered_cell_count` (the baseline for the "level up" cadence).

### Tracking

Never requested. `SessionAttributionEngine` creates one when you attempt a problem that no guided session claims. It is the only type with an empty `problems` list and is never auto-completed by `checkAndCompleteSession`. Details are in [tracking-sessions.md](tracking-sessions.md).

## Which session gets an attempt

Handled by `addAttempt` in `attemptsService.js`:

```mermaid
flowchart TD
    A[Attempt recorded] --> B{In-progress guided session?}
    B -->|No| T[Tracking session]
    B -->|Yes| C{Problem is in that session?}
    C -->|No| T
    C -->|Yes| D{Already attempted in it?}
    D -->|No| G[Attach to guided session]
    D -->|Yes, re-attempt| T
```

The guided lookup checks `standard`, then `interview-like`, then `full-interview`, and takes the first `in_progress` one it finds. A guided session with no problems, or with a malformed `problems` array, is skipped and the attempt goes to tracking.

## Resuming and compatibility

`SessionService.isSessionTypeCompatible` decides whether an in-progress session can be handed back for a request:

- `standard` and `tracking` are one group, so either can satisfy a request for either.
- A request for `standard` accepts any session type, and a `standard` session satisfies any request. This is the deliberate fallback.
- Otherwise the types must match exactly. `interview-like` and `full-interview` never stand in for each other.

When `resumeSession` finds an incompatible session it returns `null` and a new session is created.

## Creation and abandoned sessions

`getOrCreateSession(type)`:

1. A per-type in-memory lock makes concurrent callers share one creation promise.
2. `expireAbandonedSessions(type)` deletes any in-progress session of that type the classifier marks for expiry.
3. `getOrCreateSessionAtomic` returns the in-progress session of that type, or none.
4. If none, `createNewSession(type)` builds one. It returns `null` when no problems could be assembled.

The classifier (`classifySessionState`) judges staleness from `last_activity_time`:

| Type | Active until | Then |
|---|---|---|
| Interview | 3 hours idle | `interview_stale` (asks the user). `interview_abandoned` once it has no attempts and is over 6 hours idle (deleted) |
| Tracking | 6 hours idle | `tracking_stale` |
| Standard (generator) | 6 hours idle | `abandoned_at_start` after 24 hours with no attempts (deleted). `auto_complete_candidate` at 80% progress and 12 hours idle. `stalled_with_progress` after 48 hours (asks the user). `tracking_only_user` when attempts happen only outside the session |

Only the classifications whose action is `expire` are deleted automatically. A session with real progress is never silently discarded.

## Completion

For guided sessions, each recorded attempt calls `checkAndCompleteSession`. Once every problem in `session.problems` has an attempt it sets `status: "completed"`, stores accuracy and duration (minutes), computes separate new-problem and review accuracy, and writes the session performance summary. For interview sessions the summary includes the transfer metrics described in `interview-sessions.md`.

## Session record

Field names are snake_case:

```javascript
{
  id,                       // uuid
  date,                     // ISO creation time
  status,                   // 'in_progress' | 'completed'
  origin,                   // 'generator' on guided sessions
  last_activity_time,
  session_type,             // 'standard' | 'interview-like' | 'full-interview' | 'tracking'
  problems: [],             // [] for tracking
  attempts: [],             // { attempt_id, problem_id, leetcode_id, success, time_spent, perceived_difficulty, source }
  current_problem_index,
  // interview sessions only:
  interviewConfig, interviewMetrics, createdAt, mastered_cell_count
}
```

Tracking sessions have no `origin` or `current_problem_index`. They carry `metadata.optimalParameters` instead.
