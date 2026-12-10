# Review Scheduling (FSRS)

When a problem comes back for review is decided by [FSRS](https://github.com/open-spaced-repetition/ts-fsrs), through the `ts-fsrs` library. Every attempt updates that problem's stability and difficulty, and the next review date follows from them. The word "Leitner" survives in two places: the 8 **boxes** (which are now derived from stability, not stored as a separate ladder) and some folder and function names (`utils/leitner/`, `calculateLeitnerBox`). Nothing moves a problem between boxes by rule any more.

All the scheduling code is in `chrome-extension-app/src/shared/utils/fsrs/fsrsAdapter.js`, the only module that talks to `ts-fsrs`.

## What is stored

Scheduling state lives on the problem record, with no separate FSRS table:

| FSRS concept | Problem field |
|---|---|
| stability (days) | `stability` |
| due date | `review_schedule` (ISO string) |
| last review | `last_attempt_date` |
| reps | `attempt_stats.total_attempts` |
| lapses | `attempt_stats.unsuccessful_attempts` |
| difficulty (1-10) | `fsrs_difficulty` (the one new field) |
| box (1-8) | `box_level`, derived from stability |

A problem with no attempts is a new card (`cardFromProblem` returns an empty card). See `docs/architecture/database-schema.md` for the full record.

## What happens on an attempt

`AttemptsService.addAttempt` (`services/attempts/attemptsService.js`) calls `calculateLeitnerBox(problem, attempt)` in `utils/leitner/leitnerSystem.js` before it writes anything. That function does three things in order:

1. `reviewProblem(problem, attempt)` runs the FSRS scheduler and returns the new `stability`, `fsrs_difficulty`, `review_schedule`, `last_attempt_date` and `box_level`.
2. `stripObsoleteProblemFields` deletes fields from the old scheduler (`cooldown_status`, `consecutive_failures`, `original_box_level`, `decay_applied_date`, `needs_recalibration`, `perceived_difficulty`, `Rating`).
3. `updateProblemStats` bumps `attempt_stats`. This is last on purpose: the schedule is computed from the counts as they were before this attempt.

The scheduler is configured with a desired retention of **0.9**, a maximum interval of **120 days**, no fuzz, and short-term learning steps turned off. Reviews here are days apart, so a failed problem simply gets a short day-scale interval. The interval is rounded to whole days and kept between 1 and 120.

## How an attempt becomes a grade

`gradeFromAttempt` maps an attempt to one of FSRS's four ratings:

- A failed attempt is **Again**.
- A solved attempt starts at **Good**, then moves with two signals:
  - **Time**: `calculateTimePerformanceScore` compares `time_spent` with a recommended time for the attempt's difficulty (15, 25 or 40 minutes for difficulty 1, 2 or 3; 25 if unknown). At or under the recommended time scores 1.2, up to 1.5× scores 1.0, up to 2× scores 0.8, and slower scores 0.6. A score of 1.2 or more counts as fast (+1), under 0.8 as slow (-1).
  - **Perceived difficulty**: the user's own rating, 1 (easy) counts +1 and 3 (hard) counts -1.
- Both signals positive (a total of 2 or more) gives **Easy**. A negative total gives **Hard**. Otherwise **Good**.

## Boxes

`boxFromStability` returns the highest tier in `BOX_INTERVALS = [1, 3, 7, 14, 30, 60, 90, 120]` that the stability (in days) has reached, never below 1. So a problem with stability 10 days is in box 3, and one at 120 days or more is in box 8.

Boxes 1 to 5 count as **learning** and 6 to 8 as **mastered** for review purposes (`MAX_LEARNING_BOX_LEVEL = 5` in `utils/session/sessionConstants.js`).

## Predicted recall

`retrievability(problem, now)` is FSRS's estimate of the chance you could still solve the problem now: 1 for a problem never attempted, falling as time passes since the last review. `summarizeRecall(problems)` averages it over attempted problems and counts those below `SLIPPING_RECALL = 0.7`. The dashboard shows both (`libraryRecall` in `dashboardPageDataHelpers.js`).

## Which reviews go into a session

FSRS decides *when* a review is due; the session builder decides which due reviews get a slot. The order is triggered reviews, then due learning reviews (box 1 to 5), then passive reviews of mastered problems (box 6 to 8) if there is room. Due reviews are ranked by how far past due they are, then cell affinity, then lowest predicted recall. Ranking never delays a due review. See `docs/features/adaptive-sessions.md` for the full pipeline and the new-problem gate that can make a session review-only.

## Review outlook

`buildReviewOutlook` (`utils/fsrs/reviewOutlook.js`) powers the dashboard's review forecast: how many reviews are due now, how many fall due in each of the next 4 weeks, and how many weeks it would take to clear the backlog at the pace you actually keep. The pace is observed (reviews per session over the last 8 sessions, practice days per week), not configured.

## The one-time migration

Before FSRS, boxes were moved by rule (up on success, down on failure). `runFsrsMigration` in `background/backgroundHelpers.js` replays every problem's attempt history through FSRS in date order, so each problem gets a stability and schedule anchored on its real last attempt, not on today. A problem idle for 200 days comes back overdue instead of having its backlog erased.

- It runs once, when the extension is **updated**. A fresh install is marked complete without running it. The result is stored under `fsrs_migration_v1`.
- It backs up the `problems` store into `backup_storage` first.
- From the service worker console you can check it before it writes anything: `previewFsrsMigration()` shows what the replay would change (boxes, how many reviews are due today), and `traceFsrsProblem(leetcodeId)` prints, per attempt, the gap, the recall at that moment, the grade and the resulting stability. Both are read-only.

## Settings that touch scheduling

Nothing here is a user setting. The desired retention and maximum interval are constants in `fsrsAdapter.js` (`DESIRED_RETENTION`, `MAX_INTERVAL_DAYS`). The settings record does carry a `reviewRatio` (default 40), but no code reads it when building a session: how many reviews a session holds is decided by the new-problem reserve and the backlog gate (see `docs/features/adaptive-sessions.md`). `sessionsPerWeek` is the weekly-goal cadence on the Goals page and feeds the review outlook's pace only through observed practice days.

## Where to look

| What | File |
|---|---|
| Scheduler, grade, box, recall | `src/shared/utils/fsrs/fsrsAdapter.js` |
| Time score | `src/shared/utils/leitner/leitnerHelpers.js` |
| Attempt hook, preview, trace | `src/shared/utils/leitner/leitnerSystem.js` |
| Replaying history | `src/shared/utils/fsrs/fsrsMigration.js` |
| Dashboard forecast | `src/shared/utils/fsrs/reviewOutlook.js` |
