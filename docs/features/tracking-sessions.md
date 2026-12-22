# Tracking Sessions

A tracking session is the container for attempts that don't belong to a guided session. If you solve a problem on LeetCode that your current session didn't ask for, the attempt is still recorded, scheduled with FSRS and counted toward node mastery. The tracking session is just the session row it is filed under.

There is no setting for it and nothing to start. All of the logic is in `SessionAttributionEngine` in `src/shared/services/attempts/attemptsService.js`, plus `trackingTopicHelpers.js`.

## When an attempt goes to tracking

`addAttempt` tries the guided session first. The attempt goes to a tracking session instead when:

- there is no `in_progress` guided session (`standard`, then `interview-like`, then `full-interview`),
- the guided session has no problems, or its `problems` is not an array,
- the problem is not one of the guided session's problems (matched by `leetcode_id` as a number), or
- the problem is in the guided session but was already attempted there. The first attempt counts for the session, and re-attempts are filed under tracking.

Tracking attempts are stored with `source: "ad_hoc"`. Guided ones use `session_problem`.

An attempt takes the same path afterwards in both cases: `calculateLeitnerBox` (FSRS), then the attempt, problem and session are written in one transaction, then node mastery, active cells and node relationships are updated. The one difference is completion: guided sessions run `checkAndCompleteSession` after every attempt, and tracking sessions never do.

## Which tracking session

`getRecentTrackingSession(problem)` takes the most recently active `in_progress` tracking session (by `last_activity_time`) and checks whether it should rotate. If it should, the session is completed and a new one is created. If there is none, a new one is created.

### Rotation

`shouldRotateTrackingSession` rotates when any of these hold:

| Trigger | Rule |
|---|---|
| Inactivity | 6 or more hours since the last attempt |
| Attempt limit | 12 or more attempts already in the session |
| Day boundary | The session was created on a different calendar day |
| Topic change | The incoming problem shares no DS or technique node with the session's last 3 attempts, **and** the previous attempt was already off-topic (two in a row) |

Topic is the problem's primary DS and technique node from `getProblemClassification`, the same vocabulary as the cell system, not LeetCode tags. A problem that can't be classified counts as related, so missing data never splits a session.

On rotation, `completeTrackingSessionWithFocus` marks the old session `completed` with `completionType: "auto_completion_tracking"` and `attemptCount`. A session with no attempts is left alone. Despite the name, it no longer records focus data.

## Record shape

```javascript
{
  id,                          // uuid
  date,                        // creation time, used for the day boundary
  status,                      // 'in_progress', then 'completed' on rotation
  last_activity_time,          // used for inactivity
  session_type: 'tracking',
  problems: [],                // always empty
  attempts: [],                // { attempt_id, problem_id, leetcode_id, success, time_spent, perceived_difficulty, source }
  metadata: {
    optimalParameters: { maxAttempts: 12, maxActiveHours: 6, inactivityThreshold: 6, topicWindow: 3 }
  }
}
```

`metadata.optimalParameters` is a record of the values in force when the session was created. Rotation reads the constants in code (`TRACKING_INACTIVITY_HOURS`, `TOPIC_WINDOW`, and the literal 12), not this field. `maxActiveHours` is not read anywhere. To change a threshold, edit the code.

## Staleness and compatibility

- `classifyTrackingSession`: `tracking_active` up to 6 hours idle, `tracking_stale` after. The 6-hour figure matches the rotation trigger.
- A tracking session is compatible with `standard` requests and the reverse (`SessionService.isSessionTypeCompatible`), and with nothing else. See [session-types.md](session-types.md).

## In the dashboard

`calculateTrackingAdoptionMetrics` in `dashboardSessionMetricsHelpers.js` reads tracking sessions:

- With no tracking sessions it reports no tracking activity.
- With tracking sessions but no guided ones, it counts tracking attempts and suggests solving 4 before guided sessions "unlock". That is advice text only. Nothing is unlocked or generated.
- With both, `transferRate` is the percentage of all sessions that are guided. It is a ratio of session counts, not a measure of whether independent practice helped.

## What it does not do

Earlier versions of this document described features that the code does not have:

- **No guided session is generated from tracking activity.** The `tracking_only_user` classification exists and maps to a `refresh_guided_session` action, but the only consumer of recommended actions is the stalled-session report from `detectStalledSessions` in `sessionHandlers.js`, which reports and does not act.
- **No focus coordination.** `FocusCoordinationService` is gone and rotation does not consult node mastery.
- **No "transfer analysis"** beyond the ratio above.

If you want tracking to feed session building, that is new work. What the system already does with tracking attempts is the same as for any attempt: FSRS scheduling, node mastery and cell progress, which are what shape the next guided session.

## Troubleshooting

| Symptom | Check |
|---|---|
| Attempts not appearing in any session | `addAttempt` returned `{ error }`. It needs the problem, and attempt data with at least one of `success`, `timeSpent`, `difficulty`, `timestamp`. |
| A problem from today's session landed in tracking | It was a re-attempt, or the session's `problems` entry has a different `leetcode_id`. Look for `Re-attempt detected` in the service worker log. |
| Tracking sessions rotate too often | Day boundary and topic change both rotate before the 12-attempt limit. Check `shouldSplitOnTopic` against the last 3 attempts. |
| Tracking session never completes | It completes only on rotation, which happens on the next tracking attempt after a trigger. An idle session stays `in_progress` until then. |
