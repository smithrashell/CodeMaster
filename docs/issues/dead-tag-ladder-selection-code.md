# Dead code: tag/ladder-based problem selection

> **Resolved. Historical record.** The `pattern_ladders` store, `problemladderService.js` and the tag/ladder selection code were deleted (migration v51). Problem selection is the DS x technique cell model only. See the Resolved section at the end.

## Summary

`fetchAdditionalProblems` (`problems.js`) now selects exclusively via `cellProblemSelection.js`'s DS×Technique cell model — active cell(s) first, ranked adjacent cells as fallback. It no longer calls the tag/ladder pipeline at all. That leaves a batch of code with no remaining production callers.

## What's dead

- `src/shared/db/stores/problemsSelection.js` — was already dead before this change (near-duplicate of `problemSelectionHelpers.js`, never imported outside its own tests).
- In `src/shared/db/stores/problemSelectionHelpers.js`: `selectPrimaryAndExpansionProblems`, `addExpansionProblems`, `expandWithRemainingFocusTags`, `fillRemainingWithRandomProblems`, `selectProblemsForTag`, `calculateTagDifficultyAllowances`, `logSelectedProblems` — none are called from production code anymore. (`loadProblemSelectionContext`/`logProblemSelectionStart` are still used, for `availableProblems` computation.)
- `src/shared/services/problem/problemladderService.js` and the `pattern_ladders` store — no longer read by live selection. Still written to by attempt-completion hooks (`updatePatternLaddersOnAttempt`), so not fully inert, but nothing downstream reads what it writes anymore.

## Why not deleted now

This was flagged mid-session rather than acted on, since removing `pattern_ladders`/`problemladderService.js` touches attempt-completion wiring (`attemptsService.js` still calls `updatePatternLaddersOnAttempt`) and is a separate decision from "what selects problems." Confirm before deleting:

1. Whether `pattern_ladders` data is used for anything else (dashboard display, analytics) before removing the store/writes entirely.
2. Whether `problemsSelection.js` and the now-dead `problemSelectionHelpers.js` exports should be deleted outright or kept as reference during a transition period.
3. Update `storeCreation.js` (the `dataIntegrity` schemas this item once named have since been deleted) if `pattern_ladders` itself is ever dropped (real IndexedDB version bump + migration).

See `docs/traversal-algorithm-spec.md` for the cell-based system that replaced this.

## Resolved

`pattern_ladders` was deleted outright (migration v51 — `db/migrations/migrationOrchestrator.js`: "pattern_ladders is fully dead — nothing reads it"). `problemladderService.js`, `getPatternLadders()`, and `updatePatternLaddersOnAttempt()` are all gone from the codebase — the one remaining caller flagged in `docs/issues/escape-hatch-metadata-and-session-safety.md` (guardrail rebalance) was rewired onto the cell model (`selectReplacementProblemsForCells` in `cellProblemSelection.js`) rather than left in place, so the "confirm before deleting" checklist above is moot. `problemsSelection.js` and the listed dead `problemSelectionHelpers.js` exports have also been removed.
