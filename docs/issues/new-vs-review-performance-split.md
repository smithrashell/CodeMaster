# New vs Review Performance Split

> **Mostly built. Historical record.** The new-versus-review accuracy split is live and was unblocked on 2026-07-10 (see the Status update at the end). Still open: showing the breakdown on the Goals and Progress pages, and an attempt-level new-versus-review flag, which is probably unnecessary.

## Problem Summary

The adaptive session system makes all decisions (difficulty cap enforcement, new problem count, escape hatch promotion) using a single blended accuracy metric that combines new and review problem attempts. This makes it impossible to distinguish between two fundamentally different failure modes:

- **Acquisition failure**: User is not learning new problems (new-problem success rate is low)
- **Retention failure**: User is forgetting previously seen problems (review success rate is low)

These require opposite interventions. Acquisition failure calls for fewer new problems and more consolidation time. Retention failure calls for increased review frequency. Currently both surface as "low accuracy" and the system can only respond generically.

## Learning Science Context

There is a well-established point in spaced repetition and mastery learning where introducing new material actively impairs consolidation of existing material (cognitive load theory, interference theory). The system has no way to detect when it has crossed that threshold because it cannot measure new-problem acquisition rate independently.

Current signals missing:
- **First-attempt success rate on new problems** — did the user solve a problem they had never seen before?
- **Retention rate on review problems** — is spacing working?
- **Acquisition trend over time** — is the user's ability to learn new problems improving or declining?

## Root Cause

### Attempts don't record problem type
`chrome-extension-app/src/shared/db/stores/attempts.js` — `createAttemptRecord()` stores `problem_id`, `success`, `time_spent`, `session_id` but has no field indicating whether the problem was new or a review at the time of the attempt.

### Selection reason is session-only metadata
`chrome-extension-app/src/shared/services/problem/problemServiceSession.js` lines 107-120 and 233-306 — Problems are tagged with `selectionReason: { type: 'triggered_review' | 'passive_mastered_review' | ... }` during session assembly, but this is never passed to the attempt record when the user submits.

### Analytics only track overall + difficulty breakdown
`chrome-extension-app/src/shared/db/stores/sessionAnalytics.js` lines 86-108 — Session analytics record overall accuracy and difficulty-based breakdowns (`easy`, `medium`, `hard`). There are no fields for `new_problems_accuracy` or `review_problems_accuracy`.

### Adaptive decisions use blended accuracy
`chrome-extension-app/src/shared/db/stores/sessionAdaptiveHelpers.js` lines 113-140 — The new problem count cap (`< 0.6` threshold) and `chrome-extension-app/src/shared/db/stores/sessions.js` lines 566-582 — difficulty cap calculations both pull from the blended session accuracy.

## Proposed Architecture

### Phase 1: Tag attempts at record time

Add an `is_new_problem` boolean to the attempt schema (IndexedDB `attempts` store). When a session is assembled, carry the `selectionReason.type` through to problem objects so the content script / submission handler can write the flag.

**Files to change:**
| File | Change |
|------|--------|
| `src/shared/db/stores/attempts.js` | Add `is_new_problem` field to attempt record schema |
| `src/shared/services/problem/problemServiceSession.js` | Preserve `selectionReason` on assembled problem objects |
| `src/shared/db/index.js` | Schema migration (bump version) to add field |

### Phase 2: Separate analytics

Extend `sessionAnalytics` to record:
- `new_problems_attempted`, `new_problems_succeeded` → `new_accuracy`
- `review_problems_attempted`, `review_problems_succeeded` → `review_accuracy`

**Files to change:**
| File | Change |
|------|--------|
| `src/shared/db/stores/sessionAnalytics.js` | Add new/review split to analytics record |
| `src/shared/db/stores/sessions.js` `calculateAccuracyFromAnalytics()` lines 566-582 | Return split metrics, not just blended |

### Phase 3: Drive adaptive decisions from split metrics

- **New problem count cap** (`sessionAdaptiveHelpers.js:116-122`): base the `< 0.6` threshold on `new_accuracy` alone, not blended accuracy
- **Difficulty cap ceiling**: continue using blended accuracy (both new and review performance reflect readiness for harder problems)
- **Escape hatch promotion** (`sessionEscapeHatchHelpers.js`): consider blocking promotion if `new_accuracy` is below threshold even if blended passes, to prevent promotion driven purely by easy review recalls

### Phase 4: Surface in UI (optional, future)

The Goals page guardrails section and the Progress page could surface new vs review breakdown to help the user understand their own learning state.

## Acceptance Criteria

1. Each attempt record includes `is_new_problem: true | false`
2. Session analytics include separate `new_accuracy` and `review_accuracy` values
3. The adaptive new-problem count calculation uses `new_accuracy`, not blended accuracy
4. Existing blended accuracy is preserved for difficulty cap decisions
5. No regression in existing session assembly or attempt tracking behavior

## Design Decisions

- **Boolean flag over enum**: `is_new_problem` is simpler than storing the full `selectionReason` string in every attempt record; the distinction that matters for learning science is binary
- **Schema migration required**: IndexedDB version bump needed; existing attempts without the flag default to `null` (treated as unknown, excluded from split calculations until sufficient data accumulates)
- **Difficulty cap stays blended**: review accuracy genuinely reflects whether a user is ready for harder new problems; splitting it out there would make the cap overly conservative
- **Phased rollout**: Phase 1 (tagging) can ship independently — it just starts collecting data. Phases 2-3 can follow once the data pipeline is in place.

## Status update (2026-07-10): this doc is stale — most of it was already built, and was dead on arrival until today

Discovered while scoping the cell-traversal difficulty-cap conflict fix (see `docs/issues/escape-hatch-metadata-and-session-safety.md`) that Phases 1-3 above were **already implemented**, independent of this doc:

- `sessionService.js`'s `checkAndCompleteSession` already split `newProblemAccuracy`/`reviewAccuracy` per session (by `selectionReason.type === 'new_problem'`, not a boolean `is_new_problem` field — the actual implementation diverged from this doc's design decision above and never added an attempt-level flag or a schema bump).
- `sessionAnalytics.js` already stores `new_problem_accuracy`/`review_accuracy` per session record.
- `sessions.js` already computes a rolling average `newProblemAccuracy` across recent sessions.
- `sessionAdaptiveHelpers.js`'s `calculateNewProblems` already uses it (not blended accuracy) for the new-problem count cap when available.
- `sessionEscapeHatchHelpers.js`'s `checkNewProblemDifficultyAdjustment` already promotes/demotes a separate `new_problem_difficulty_cap` based on 2 consecutive sessions of `new_problem_accuracy` above/below threshold.

**The bug that made all of it inert**: `addNewProblemsToSession` (`problemServiceSession.js`) never actually tagged its cell-selected picks with `selectionReason.type === 'new_problem'` — every review-adding function tags its own type, but the new-problem path set no `selectionReason` at all. So `sessionService.js`'s filter never matched anything, `newProblemAccuracy` was always `null`, and `reviewAccuracy` silently absorbed every attempt (new and review alike) mislabeled. Everything downstream that depended on it was permanently inert — safely (there's a `withNewProblemData.length < CONSECUTIVE_NEEDED` guard before any `.every()` check, so no vacuous-truth landmine), just never actually functioning.

**Fixed 2026-07-10**: `addNewProblemsToSession` now explicitly sets `selectionReason: { type: 'new_problem' }` on its picks, matching every review path's own explicit-tagging convention. That single change unblocks everything listed above with no further phase work needed — Phases 1-3 are effectively done, just via `selectionReason.type` rather than a boolean `is_new_problem` attempt field as originally designed. Verified with a new test in `sessionService.real.test.js` asserting the split actually computes correctly now.

**What's still actually open**, revised from the original 4 phases:
- **Phase 4 (UI surfacing)** — still not done. Goals/Progress pages don't show new-vs-review breakdown anywhere yet.
- **Attempt-level `is_new_problem` flag** — never built, and now probably unnecessary. Session-level `selectionReason.type` already answers the question this doc originally wanted the attempt-level flag for; only worth adding if something needs to query individual attempts (not sessions) by new-vs-review.
- **`addFallbackProblems`-sourced picks** (`problemServiceSession.js`) still get no `selectionReason` at all, so they fall into the "review" bucket by default in this split. Reasonable as-is (they're resurfaced from the user's own previously-tracked problems, closer to review than new in spirit) but not explicitly decided.
- Whether `cell_progress`'s own windowed accuracy (used for per-cell difficulty stepping) has the same new-vs-review blending question — it updates on every attempt regardless of source, same structural issue as the original whole-session blended accuracy this doc was about. Not raised or scoped yet; flagged here for later, not urgent.
