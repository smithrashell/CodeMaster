# Fix Escape Hatch Metadata and Session Composition Safety

> **Resolved. Historical record.** The conflict with cell-based selection was fixed on 2026-07-10 (see the Fixed and Resolved sections), and review ranking was corrected on 2026-08-14. The investigation and the proposed fixes below are the original analysis, not a to-do list.

## Status vs. cell-based traversal (2026-07-10) — confirmed live conflict, not just a design question

Traced the actual call path (`sessions.js:491` → `problemServiceSession.js` → `problems.js` → `cellProblemSelection.js`) and found two concrete, live conflicts between this system and the new per-cell difficulty stepping (`docs/traversal-algorithm-spec.md` §5):

1. **Silent override, not composition.** `buildAdaptiveSessionSettings()` computes the escape-hatch's whole-session `current_difficulty_cap`, clamps it against `settings.maxDifficulty`, and passes the result into `fetchAdditionalProblems({currentDifficultyCap})`, which pre-filters the *entire* candidate pool by that cap in `loadAvailableProblemsForSelection` **before cell-based selection ever runs**. A cell's own `cell_progress.current_difficulty` can compute "Hard" as the target for that specific cell (its own probe-and-retry says it's ready), but if the whole-session cap says "Medium," the pool handed to `selectProblemsForCell` already has zero Hard problems in it — it silently substitutes a lower difficulty via its fallback-ordering loop. `cell_progress`'s `recent_results` then records outcomes against a difficulty it never actually got to attempt at, corrupting the per-cell stepping's own data over time.
2. **Guardrail rebalance bypasses the cell model entirely.** `checkSafetyGuardRails` → `rebalanceSessionForPoorPerformance` → `findReplacementProblems` pulls replacement problems from `getPatternLadders()`/`getTagRelationships()` (tag/ladder scoring) when it fires — not from `cellProblemSelection.js`. This means `pattern_ladders` has one real remaining production caller (correcting the earlier "fully dead" framing — see `docs/issues/dead-tag-ladder-selection-code.md`), and a guardrail-triggered rebalance can inject a problem from a cell the traversal algorithm never chose.

This needs a real fix, not just a "which UI should show what" decision — the two systems are actively fighting over specific sessions, not just conceptually overlapping.

## Fixed (2026-07-10)

Implemented option (a), scoped down further after user pushback: the escape-hatch system does two genuinely different jobs and only one conflicted with the cell system.

- **Review-problem difficulty capping (`addReviewProblemsToSession`'s use of `currentDifficultyCap`) is untouched.** This governs spaced-repetition review resurfacing, which has nothing to do with cell traversal — retaining full control here was the explicit reason this wasn't a wholesale retirement.
- **New-problem pool pre-filtering is fixed**: `fetchAdditionalProblems` (`problems.js`) no longer pre-filters the candidate pool by `currentDifficultyCap` before cell selection runs. The cap is passed through to `selectProblemsFromActiveCells` (`cellProblemSelection.js`) as a `newProblemDifficultyCap` parameter, composed as `min(settingsMaxDifficulty, newProblemDifficultyCap)` inside `selectProblemsForCell` — same ceiling pattern `settings.maxDifficulty` already used. A cell's own `cell_progress.current_difficulty` is now always evaluated against the real pool first; the circuit breaker still gets the final word on the ceiling, it just can't silently substitute the pool underneath the cell anymore.
- **Guardrail rebalance (`rebalanceSessionForPoorPerformance`) now splits removals by source.** New-problem-sourced Hard removals (no `selectionReason` — see `addNewProblemsToSession`) get replacements from `cellProblemSelection.js`'s new `selectReplacementProblemsForCells` (same cell, then ranked adjacent cells, never outside the model). Review-sourced removals (`selectionReason` always set) keep the existing `findReplacementProblems` tag/ladder path — unchanged, since review selection is orthogonal to the cell model.
- **Review selection gained a cell-affinity tiebreak**, not a filter: `rankReviewsByActiveCellAffinity` (`cellProblemSelection.js`) stably re-ranks review candidates that are already equally due (same cell first, then adjacent, then everything else) before slicing to available slots, in both `addReviewProblemsToSession` (box 1-5) and `addPassiveMasteredReviews` (box 6-8 filler, stronger case since zero retention risk). It never excludes or delays a due review — see [[traversal-algorithm-cell-system]] for the fuller writeup of why timing had to stay untouched.

`pattern_ladders` now has a narrower live footprint than before this fix: only review-sourced guardrail replacements still reach it. New-problem-sourced replacements no longer do. See [[cleanup-dead-ladder-selection]].

## Review ranking corrected: urgency band first, primary/secondary split (2026-08-14)

The 2026-07-10 tiebreak above rested on a premise that doesn't hold — "review candidates that are already equally due." They are all *due*; they are not equally *overdue*. `getDailyReviewSchedule` returns the due set sorted most-overdue-first, and the affinity sort discarded that ordering, keeping it only as a within-bucket tiebreak. Since callers take just the first N (learning reviews get ~30% of remaining session slots), a review that came due this morning in the active cell could take the slot ahead of one weeks past due elsewhere, session after session — the exact retention failure `scheduleService.js` refuses to allow at the filtering layer, reintroduced one layer up at the ranking layer.

A second gap surfaced from a user question: with two concurrently active cells, primary and secondary shared a single bucket. `getActiveCells()` returns both and the scorer flattened them with no `role` check, so a secondary-cell review and a primary-cell review were indistinguishable. Two active cells also roughly double the adjacency bucket (for `hash table::counting` + `array::counting`: 28 and 32 neighbors, overlapping in only 5, so 55 of 204 cells — 27% of the map — score as "adjacent"), which blunts the middle tier further.

**Fix:** renamed to `rankDueReviews` (affinity is no longer the primary key, so the old name would mislead) and sorted on three keys:

1. **Urgency band** — `intervalsOverdue >= 1`. Lateness is measured against the problem's *own* box interval (`BOX_REVIEW_INTERVAL_DAYS`, mirroring `leitnerSystem.js`), not in flat days: a box-1 problem two days late is two full intervals late, a box-5 problem two days late is a fourteenth of one. Flat days would have systematically favored low-box problems.
2. **Affinity tier** — now four levels: primary `0`, secondary `1`, adjacent to either `2`, everything else (including problems with no `cell`) `3`. An active cell keeps its own tier even when it is also in the other active cell's adjacency set, which is the common case for two cells sharing an axis.
3. **Incoming order** — still most-overdue-first, as the final deterministic tiebreak.

Review *timing* remains untouched: nothing reschedules, delays, or skips a due review. This only orders the due set for slot assignment, in both `addReviewProblemsToSession` (box 1-5) and `addPassiveMasteredReviews` (box 6-8), where the urgency band also earns its keep — a mastered problem months past its 90/120-day interval is the one worth resurfacing first.

## Problem Summary

Two related issues with the difficulty progression system:

1. **Escape hatch metadata lost after promotion**: When promoted via stagnation escape hatch, `activated_escape_hatches` is immediately cleared, losing information about how the user reached their current difficulty level.

2. **All-Hard sessions with poor performance**: When at Hard cap with poor performance (33% accuracy) and single focus tag exhausted of Easy/Medium problems, sessions can end up with 3/3 Hard problems.

## Evidence from Session State

```json
{
  "current_difficulty_cap": "Hard",
  "escape_hatches": {
    "sessions_at_current_difficulty": 7,
    "last_difficulty_promotion": "2026-01-02T22:20:31.875Z",
    "sessions_without_promotion": 7,
    "activated_escape_hatches": []  // <-- Lost promotion type info
  },
  "last_performance": {
    "accuracy": 0.33,  // <-- Poor performance
    "efficiency_score": 1
  }
}
```

Generated session had all Hard problems despite 33% accuracy:
```json
{
  "problems": [
    { "title": "Sum Of Subsequence Widths", "difficulty": "Hard" },
    { "title": "Maximum Building Height", "difficulty": "Hard" },
    { "title": "Maximum Number Of Groups...", "difficulty": "Hard" }
  ]
}
```

## Root Cause Analysis

### Issue 1: Metadata Clearing

In `sessionEscapeHatchHelpers.js`, the `promoteDifficulty` function (line 122-136):

```javascript
function promoteDifficulty(context, newDifficulty) {
  // ...
  escapeHatches.last_difficulty_promotion = now.toISOString();
  escapeHatches.sessions_at_current_difficulty = 0;
  escapeHatches.activated_escape_hatches = [];  // <-- Clears immediately after promotion
  // ...
}
```

The sequence is:
1. `evaluatePromotion` adds `"problem-based-stagnation"` to `activated_escape_hatches` (line 94-96)
2. `promoteDifficulty` immediately clears it to `[]` (line 129)

### Issue 2: No Hard Limit with Poor Performance

In `sessionBalancing.js`, `applySafetyGuardRails` (line 79-139) has guard rails for:
- Minimum Medium problems at Medium cap
- Minimum Hard problems at Hard cap
- First 2 sessions at new difficulty

**Missing**: No guard rail to *cap* Hard problems when performance is poor at Hard difficulty.

The pattern ladder for "array" was regenerated with mostly Hard problems remaining (Easy/Medium exhausted), and with single focus tag, all selected problems were Hard.

## Proposed Fixes

### Fix 1: Track Promotion Type for Current Difficulty

**File**: `sessionEscapeHatchHelpers.js`

**Changes**:

1. Add `current_promotion_type` field to track how user reached current difficulty
2. Preserve `activated_escape_hatches` when promoted via escape hatch (don't clear it)

```javascript
// In initializeEscapeHatches (line 67-80)
function initializeEscapeHatches(sessionState) {
  if (!sessionState.escape_hatches) {
    sessionState.escape_hatches = {
      sessions_at_current_difficulty: 0,
      last_difficulty_promotion: null,
      sessions_without_promotion: 0,
      activated_escape_hatches: [],
      current_promotion_type: null,  // NEW: Track how we reached current difficulty
    };
  }
  // ...
}

// In promoteDifficulty (line 122-136)
function promoteDifficulty(context, newDifficulty) {
  const { sessionState, escapeHatches, now, promotionReason, problemsAtDifficulty, accuracy } = context;
  const oldDifficulty = sessionState.current_difficulty_cap;

  sessionState.current_difficulty_cap = newDifficulty;
  escapeHatches.last_difficulty_promotion = now.toISOString();
  escapeHatches.sessions_at_current_difficulty = 0;

  // Track promotion type instead of clearing
  escapeHatches.current_promotion_type = promotionReason;
  escapeHatches.activated_escape_hatches = promotionReason === "stagnation_escape_hatch"
    ? ["problem-based-stagnation"]
    : [];

  // ... logging
}
```

### Fix 2: Limit Hard Problems with Poor Performance

**File**: `problemServiceSession.js`

**Location**: `addNewProblemsToSession` function (line 68-120)

**Approach**: After fetching candidate problems, check session state's `last_performance`. If at Hard cap with accuracy < 50%, limit Hard candidates to max 1 before selection.

```javascript
export async function addNewProblemsToSession(params) {
  const { sessionLength, sessionProblems, excludeIds, userFocusAreas,
    currentAllowedTags, currentDifficultyCap, isOnboarding } = params;

  const newProblemsNeeded = sessionLength - sessionProblems.length;
  if (newProblemsNeeded <= 0) return;

  const candidatesNeeded = Math.min(newProblemsNeeded * 3, 50);
  let candidateProblems = await fetchAdditionalProblems(
    candidatesNeeded,
    excludeIds,
    userFocusAreas,
    currentAllowedTags,
    {
      userId: "session_state",
      currentDifficultyCap,
      isOnboarding
    }
  );

  // NEW: Apply poor performance protection at Hard cap
  if (currentDifficultyCap === 'Hard' && !isOnboarding) {
    candidateProblems = await applyPoorPerformanceProtection(candidateProblems, newProblemsNeeded);
  }

  const newProblems = await selectNewProblems(candidateProblems, newProblemsNeeded, isOnboarding);
  // ... rest of function
}
```

**New helper function**:

```javascript
async function applyPoorPerformanceProtection(candidateProblems, newProblemsNeeded) {
  const sessionState = await StorageService.getSessionState('session_state');
  const recentAccuracy = sessionState?.last_performance?.accuracy;

  if (recentAccuracy !== undefined && recentAccuracy < 0.5) {
    const hardProblems = candidateProblems.filter(p => p.difficulty === 'Hard');
    const nonHardProblems = candidateProblems.filter(p => p.difficulty !== 'Hard');

    // Limit to max 1 Hard problem when struggling
    const maxHard = 1;
    const limitedHard = hardProblems.slice(0, maxHard);

    logger.info(`Poor performance protection: ${recentAccuracy * 100}% accuracy, limiting Hard from ${hardProblems.length} to ${limitedHard.length}`);

    return [...nonHardProblems, ...limitedHard];
  }

  return candidateProblems;
}
```

**Why `addNewProblemsToSession`**:
- Has access to `currentDifficultyCap`
- Can import `StorageService` for session state
- Filters candidates BEFORE `selectNewProblems` picks final problems
- Simple and focused - doesn't require new file or complex rebalancing

### Fix 3: Update `checkSafetyGuardRails` (Optional Enhancement)

The current guard rails check happens AFTER session assembly and only logs warnings. Consider:
- Having `checkSafetyGuardRails` return actionable result
- Caller can then request replacement problems if needed

This is lower priority since Fix 2 prevents the issue upstream.

## Files to Modify

| File | Change |
|------|--------|
| `sessionEscapeHatchHelpers.js` | Add `current_promotion_type`, preserve escape hatch info |
| `problemServiceSession.js` | Add `applyPoorPerformanceProtection` helper, integrate into `addNewProblemsToSession` |

## Testing Plan

### Test 1: Promotion Type Tracking

1. Set up state with 7+ problems at Medium cap, < 80% accuracy
2. Complete another problem to trigger stagnation escape hatch
3. Verify:
   - `current_promotion_type` = `"stagnation_escape_hatch"`
   - `activated_escape_hatches` = `["problem-based-stagnation"]`
   - Values persist across sessions

### Test 2: Standard Promotion Tracking

1. Set up state with 3 problems at Easy cap, high accuracy
2. Complete 4th problem with success
3. Verify:
   - `current_promotion_type` = `"standard_volume_gate"`
   - `activated_escape_hatches` = `[]`

### Test 3: Poor Performance Protection

1. Set up state: Hard cap, single focus tag, 33% accuracy
2. Ensure pattern ladder for focus tag has mostly Hard problems
3. Generate new session
4. Verify: Session has max 1 Hard problem (not 3/3)

### Test 4: Normal Performance at Hard Cap

1. Set up state: Hard cap, 75% accuracy
2. Generate new session
3. Verify: Hard problems not artificially limited (protection doesn't trigger)

## Design Decisions

1. **Track current promotion type only** (not full history) - simpler, sufficient for immediate needs
2. **Max 1 Hard problem with poor performance** - avoids odd session length issues with percentage-based limits
3. **50% accuracy threshold** - below this is clearly struggling, needs easier problems
4. **Filter in `addNewProblemsToSession`** - upstream fix prevents issue rather than post-hoc rebalancing

## Resolved: the remaining `pattern_ladders` caller is gone too

The guardrail rebalance's `findReplacementProblems` (tag/ladder scoring) was removed entirely rather than left as the one exception — replacements now come from `findCellBasedNewProblemReplacements`/`selectReplacementProblemsForCells` (`problemServiceSession.js`, `cellProblemSelection.js`), staying inside the cell graph like primary selection does. `pattern_ladders` itself was deleted (migration v51). See `docs/issues/dead-tag-ladder-selection-code.md`.
