# Decided: large-cell dwell cap and technique-alternative signal

> **Implemented. Historical record.** The dwell cap (`isCellOverdwelled`) and the `ALTERNATIVE` edge ranking are live in `cellSelection.js`, and the dwell logic was later redesigned to count attempts since the cell became active. The Resolution section at the end predates that and still says the work was pending.

## Summary

Two related gaps surfaced while explaining the gap-directed ranking addendum (`docs/traversal-algorithm-spec.md` §3) to a user who asked why a walkthrough example moved `array::sliding window` -> `string::sliding window`. The real answer required checking the live implementation, not just the spec: `cellSelection.js`'s `rankAdjacentCells` only ever runs when a move is already forced, and the two existing forced-move triggers have a structural blind spot for the largest cells in the taxonomy.

This is not purely a design question — `cellSelection.js`/`shouldMoveFromCell` are live and fire after every real attempt (`attemptsService.js`), so Part 1 below is a gap in shipped behavior, not just documentation.

## Part 1: no forced-move trigger for large, single-technique-dominant cells

`shouldMoveFromCell` (`chrome-extension-app/src/shared/db/stores/cellSelection.js`) is `isCellExhausted(...) || isCellToppedOut(...)`:
- `isCellExhausted` — every problem in the cell has been attempted.
- `isCellToppedOut` — both the DS and technique node mastery gates (`tag_mastery` `.mastered`) are already satisfied.

Checked cell-size distribution in `data/pattern_stats.json` (164 cells): median is 4 problems/cell, but heavily skewed — `array::dynamic programming` alone has 279, and 39 of 164 cells have 20+. Checked `data/node_mastery.json`: `array`'s breadth gate requires `techniques_touched.size >= 6` (25% of its 24 techniques). A cell that's entirely one technique can never move that counter past 1, so `array::dynamic programming` can clear `array`'s volume (`minAttemptsRequired: 19`), unique, and accuracy gates entirely on its own pool while never satisfying breadth — meaning `isCellToppedOut` can't fire for it, and with 279 problems `isCellExhausted` realistically won't either.

Net effect: nothing in the live code currently forces a learner out of the largest cells — exactly the ones a real user is most likely to spend the most time in. The gap-directed ranking mechanism (spec §3 addendum, meant to steer toward breadth) never gets a chance to run in this scenario, because `rankAdjacentCells` is only invoked from inside `advanceActiveCells`, which only re-ranks when `shouldMove` is already true.

### Decision

**Third trigger: `isCellOverdwelled`, anchored to `max(dsNode.minAttemptsRequired, techniqueNode.minAttemptsRequired)`, not a fraction of the cell's own `totalProblems`.**

A plain fraction of the cell's own pool (e.g. 25%, mirroring the DS breadth-gate ratio) looked appealing but doesn't actually satisfy "harmless on small cells": any fraction strictly under 100% fires *before* `isCellExhausted` on every cell size, not just the large ones, so it would change behavior on small cells too, not just backstop the large ones.

Anchoring to `max(dsNode.minAttemptsRequired, techniqueNode.minAttemptsRequired)` (`data/node_mastery.json` / `chrome-extension-app/src/shared/constants/node_mastery.json`, range 7-19 across all nodes) is self-scaling instead:
- Small/medium cells: the cap exceeds `totalProblems`, so `uniqueAttempted` can never reach it without also reaching `stats.totalProblems` first — `isCellExhausted` always fires first. Genuinely harmless, no cell-size carve-out needed.
- Large single-technique cells (e.g. `array::dynamic programming`, 279 problems, `max(19, 13) = 19`): the cap fires at 19 attempted problems, long before exhaustion at 279 — exactly the backstop this issue needed.

This also reuses an existing calibrated constant instead of inventing a new tunable fraction, and applies uniformly across all 164 cells rather than needing a "large cell" allowlist.

**Shape: hard forced-move, third `||` clause in `shouldMoveFromCell`** (`chrome-extension-app/src/shared/db/stores/cellSelection.js:251-253`), same shape as `isCellExhausted`/`isCellToppedOut`. Matches the existing pattern exactly (minimal diff), rather than introducing a new "stay loses the tiebreak" mechanism into `rankAdjacentCells`, which doesn't currently model "stay" as a ranked candidate at all.

Needs a new per-cell dwell counter (attempts made while this cell was active, distinct from `attempted_problem_ids` — a problem can be reattempted without adding to unique count, but dwell should count every rep) alongside the existing `cell_progress` fields.

## Part 2: `ALTERNATIVE` adjacency edges exist but aren't used as a ranking signal, and no per-problem alternates are tracked

Two different "alternates" concepts came up in conversation and are worth keeping separate:

**a) Cell-to-cell `ALTERNATIVE` edges — already in the data, unused by ranking.** `data/pattern_stats.json` tags 60 adjacency edges with `via: "ALTERNATIVE"` (distinct from `ENABLES`/`PREREQUISITE`/`CO_DS`/`SPECIALIZES`) — same-DS technique pairs known to be interchangeable approaches to overlapping problem shapes, e.g. `depth-first search <-> breadth-first search <-> union find`, `dynamic programming <-> memoization <-> bitmask`. `rankAdjacentCells` (live) sorts purely on `friction` / `totalProblems` / mastered-status; `via` is never read. So an `ALTERNATIVE` neighbor — arguably the strongest evidence of real technique breadth, since it's the same problem class attacked a genuinely different way — ranks no differently than an `ENABLES` neighbor (a new, unrelated problem class). The gap-directed ranking addendum in the spec doesn't mention `via` either.

**b) Per-problem alternates — not in the data at all.** `classified_problems.json` gives every one of the 2,986 problems exactly one `primary_ds`/`primary_technique`/`cell` — confirmed directly, no alternates/secondary-technique field exists anywhere in the file. So "this string problem could also be solved with two pointers instead of sliding window" isn't tracked at the problem level; only the cell-level `ALTERNATIVE` relationship (a) hints at it. Whether to add per-problem alternates is a separate, larger question — the app has no way to observe *how* a learner actually solved a given problem (pass/fail on a slug only), so crediting multiple techniques per attempt would be optimistic guessing, not observed signal.

### Decision

**2a — `ALTERNATIVE` edges get a new ranking step, between gap-closing and `totalProblems`.** `rankAdjacentCells` (`cellSelection.js:170-180`) gains a step inserted after the existing gap-closing check and before the `totalProblems` tiebreak:

`friction -> gap-closing (real breadth-gate progress) -> via:"ALTERNATIVE" preference -> totalProblems -> mastered-deprioritization`

Gap-closing still wins when both are in play, because it's tied to an actual mastery-gate requirement (§2's `techniques_touched`/`ds_touched`); `ALTERNATIVE` only breaks ties among candidates that are equally gap-closing (or equally not) — it's real signal (same problem shape, genuinely different technique) but softer than a hard gate requirement, so it shouldn't be able to override one.

**2b — do not add per-problem alternates to `classified_problems.json`/`standard_problems`, even once attempt-level technique capture ships.** Follow-up question during this decision: if a future feature records which technique the learner actually used on a given attempt, would that data live as multiple `cell` values on the problem object?

No — that data belongs on the **attempt** record, not the problem record, regardless of what capability ships later:
- `standard_problems` (`chrome-extension-app/src/shared/db/core/storeCreation.js:189-204`, keyPath `id`, indexed `by_primary_ds`/`by_primary_technique`/`by_cell`) is reference data — one canonical classification per problem, bulk-loaded from `classified_problems.json`. `isCellExhausted`'s `stats.totalProblems` (`pattern_stats.json`) depends on that classification being single-valued and fixed; if a problem could carry multiple `cell`s, "how many problems does this cell have" stops being a fixed number and the Part 1 dwell-cap/exhaustion math breaks.
- "Which technique did the learner use to solve it *this time*" is a fact about an occurrence, not the problem — the same problem could go via sliding window on one attempt and two pointers on a retry. That's exactly what the `attempts` store (`storeCreation.js:25-40`, one row per solve, keyed by `problem_id`) already models per-occurrence data for.
- So: if/when actual-technique capture ships, add a field to the attempt record (e.g. `attempts.solved_via_cell`), not to `standard_problems`. The problem keeps exactly one canonical `cell`; the attempt optionally records a different *observed* cell when the learner's real approach diverged from the taxonomy's primary classification. That data, once it exists, would be strictly better breadth signal than the cell-level `ALTERNATIVE` edge (2a) — but is a separate, larger feature (attempt-technique capture doesn't exist yet), not something to build into the taxonomy data now.

## Resolution

Surfaced from a design walkthrough, not a bug report, but `shouldMoveFromCell`/`rankAdjacentCells` are live, so Part 1 was a real gap in shipped behavior for the ~39 largest cells. Decided 2026-07-09 (see decisions above); implementation is a follow-up, not done in this pass. Consistent with `docs/issues/tier-progression-vs-cell-traversal-overlap.md` and `docs/issues/dead-tag-ladder-selection-code.md` in spirit (design decisions tracked in `docs/issues/` before implementation), but this doc's open questions are now resolved rather than deferred.
