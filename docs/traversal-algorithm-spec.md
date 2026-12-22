# Traversal Algorithm — Design Spec

**Status:** Implemented. This file started as the design and is now the living record of it: sections keep their dated "decided" and "implemented" notes, so read them as history and check the code before quoting a number.
**Data it runs on** (bundled in `chrome-extension-app/src/shared/constants/`): `node_mastery.json` (15 DS nodes + 27 technique nodes, with thresholds and breadth gates; the sections below still say 14 + 26 = 40 in places, which was the count when they were written), `pattern_stats.json` (cells and adjacency), `standard_problems_classified.json` (2,986 problems with `primary_ds`, `primary_technique`, `cell`). The original `tag_taxonomy.json` is gone; the `tag_taxonomy` store was deleted in migration v54.
**Follows:** `session-2026-07-02-ds-technique-matrix-insights.md` and the 2026-07-03 classification pipeline session.

This spec defines how a learner moves through the DS×Technique cell graph and how mastery is judged.

## Where each part lives in code

All paths are under `chrome-extension-app/src/shared/db/stores/`.

| Spec section | Code |
|---|---|
| §2 Mastery gates | `tagMasteryGateHelpers.js` (`evaluateMasteryGates`, `computeMasteryCloseness`); `tag_mastery.js` (`getMasteryRequirements`, `calculateNodeMinimumAttempts`, `getMasteryWindowSize`, `calculateMasteryRatio`) |
| §3 Cell selection and ranking | `cellSelection.js` (`getActiveCells`, `rankAdjacentCells`, `selectResumeCell`) |
| §3 Problem selection inside a cell | `cellProblemSelection.js` (`selectProblemsForCell`, `pickFromCellAtDifficulty`, chain-readiness preference) |
| §4 Concurrency and when to leave a cell | `cellSelection.js` (`shouldMoveFromCell`, `isCellOverdwelled`, `isCellToppedOut`); `cell_progress.js` (`isCellLocallyMastered`, `calculateCellSampleFloor`); `advanceActiveCellsAfterAttempt` in `cellSelection.js` runs it after each attempt |
| §5 Difficulty stepping | `cell_progress.js` (`evaluateDifficultyStep`, `setCellDifficulty`) |

The sections below that say "deferred to the wiring phase" were written before the migration. The wiring is done: node mastery replaced tag mastery (`tag_mastery` now holds DS/technique node records), and migrations v51 and v54 deleted `pattern_ladders` and `tag_taxonomy`.

---

## 1. State tracked per learner

**Per DS node** (14 total — `array`, `hash table`, `matrix`, `string`, `graph`, `binary tree`, `trie`, `heap (priority queue)`, `linked list`, `binary search tree`, `tree`, `queue`, `stack`, `doubly-linked list`):
- `total_attempts`, `successful_attempts`
- `recent_results` — ring buffer, sized per node by `getMasteryWindowSize` (`MASTERY_WINDOW_SIZE = 20` in `Utils.js:247` is now the ceiling, not a flat size — see "Per-node accuracy window" in §2)
- `attempted_problem_ids`
- `techniques_touched` — set of distinct technique nodes attempted under this DS
- `mastered`, `mastery_date`

**Per technique node** (26 total): same shape, with `ds_touched` (set of distinct DS nodes attempted with this technique) instead of `techniques_touched`.

**Per cell** (164 total, `DS::technique`) — still no independent *mastery* bar (that's the DS/technique nodes' job), but a cell needs its own progress record to drive movement and difficulty stepping, which nothing else can answer:
- `cell`, `primary_ds`, `primary_technique` (denormalized so consumers don't have to re-split the `cell` string)
- `total_attempts`, `successful_attempts` — all-time, for display only, not what stepping decisions use
- `attempted_problem_ids` — avoid repeats within this cell
- `current_difficulty` (`"easy" | "medium" | "hard"`)
- `recent_results` — ring buffer, but scoped to **attempts made since the last difficulty change**, not a fixed-size rolling window over all-time history. It resets whenever `current_difficulty` steps up or down (see §5) — a window that mixes attempts from two different difficulty tiers doesn't tell you anything about how the *current* tier is going.
- `last_active_at`

Every attempt in cell `X::Y` updates this cell record **and** increments both the `X` DS-node record and the `Y` technique-node record, all in the **same IndexedDB transaction** — not three separate writes. Splitting them risks a partial failure leaving the cell's record out of sync with the nodes that are supposed to aggregate it.

This is a new IndexedDB object store (`cell_progress`, keyed by `cell`), not a reuse of an existing one — unlike everything built so far in this session (which fit inside the existing `tag_mastery` store with no version bump), this needs an actual schema addition: a new store in `storeCreation.js`, wired into `migrationOrchestrator.js`, with a version bump.

**Concurrency state**: which cell(s) are currently "active" (1 or 2 — see §4), persisted in the existing `session_state` store (same mechanism `checkTierProgression` already uses for `tier_progress_${tier}` — despite the store's name, this is durable across sessions and browser restarts, not per-session scratch state). Shape:
- `cells`: ordered list, `[{ cell, role: "primary" | "secondary", activated_at }]` — the ordering/role is what makes demotion unambiguous (§4 says "drop the newer/weaker thread"; without an explicit primary/secondary flag there's no way to know which one that is).
- On cold start (no `active_cells` record yet — fresh install, or first run after this feature ships for an existing user), initialize to the single start cell from §3 (`array::counting`).

**Cell exhaustion** (open gap the original draft didn't cover): a cell's problem pool is finite — `pattern_stats.json`'s `problemCounts` for a cell can be small (some cells have only a handful of problems). Once every problem in a cell (across all its difficulties) is in `attempted_problem_ids`, there's nothing left to serve, independent of whether its DS/technique nodes are mastered. This must force a move to an adjacent cell (§3), not stall.

**Decided:** when a cell "tops out" — mastery gates on its DS and technique node are both already satisfied by reps taken in this cell — the algorithm forces a move to an adjacent cell rather than allowing indefinite reinforcement reps in the same cell. Consistent with friction-based movement already preferring cells with unmastered signal (§3).

**Cell-local mastery (added 2026-07-21, `isCellLocallyMastered`, `cell_progress.js`) — a fourth, independent force-move trigger.** "Topped out" above is a NODE-level signal — the DS/technique mastery gates aggregate across every cell that shares them, which cuts two ways: a cell can top out with zero real engagement of its own (its nodes happened to get mastered almost entirely through OTHER cells), or a cell can sit well past "clearly done" locally (strong accuracy at its own hardest difficulty, solid volume) while its nodes stay unmastered because *other* cells under them are dragging accuracy/breadth down — with no way to signal "I've clearly got this one" short of exhaustion or the large-cell overdwell backstop.

Cell-local mastery closes both gaps with a genuinely cell-scoped signal, independent of node mastery either way: true once (1) `current_difficulty` is already at the cell's own highest available tier, (2) `total_attempts` and unique `attempted_problem_ids` both clear a sublinear, pool-size-scaled sample floor (`calculateCellSampleFloor` — same shape as the legacy `calculateMinimumAttempts` in `tag_relationships.js`, reimplemented locally rather than imported since that module's mastery-threshold role is being phased out, see the tier-progression-vs-cell-overlap doc), and (3) the current `recent_results` window (already difficulty-scoped) clears the same accuracy bar §5's difficulty step-up already uses.

**Decided (user-directed): once locally mastered, always force a move — same as topping out, not just "eligible."** Reasoning: if the DS/technique nodes aren't mastered yet, moving on is what actually helps clear their gates (via a different cell/context), since grinding the same cell only deepens depth, never breadth. If the nodes ARE already mastered, moving on is still right — the cell has been genuinely sampled at this point, so continuing to serve it has diminishing value against surfacing another cell that's closer to mastery. Either way, staying provides no further signal. Wired as a 4th `||` clause in `shouldMoveFromCell` (`cellSelection.js`), alongside exhaustion/topped-out/overdwelled.

**The "zero real engagement" half of the topping-out gap above (found 2026-07-22, user-flagged) was not actually closed by cell-local mastery — cell-local mastery is a positive signal for the opposite case, it never gates topped-out itself.** `isCellToppedOut` remained an unguarded `||` clause: a cell landed on with zero attempts of its own could still force an immediate second move before a single problem was served from it, whenever its nodes happened to already be mastered via other cells. Two compounding causes, both fixed the same day:

1. **`shouldMoveFromCell` now requires at least one real attempt in the cell before honoring topped-out** — `hasRealAttempts = (cellProgress?.total_attempts ?? 0) > 0`, gating the `isCellToppedOut(...)` clause. `isCellToppedOut` itself is untouched (still a pure node-mastery check, reused unguarded by `isCellMastered`'s ranking-tiebreak use, where "does this candidate offer new signal" is correctly independent of past engagement) — only `shouldMoveFromCell`'s force-move decision gained the gate. Costs exactly one attempt when the nodes are indeed already mastered, never indefinite dwelling.
2. **`rankAdjacentCells`' mastery-closeness tiebreak (§3) was actively routing traversal toward these cells.** `computeMasteryCloseness` gives an already-mastered node its ceiling score (1.0, every gate capped at its max) — indistinguishable from "closest to mastery" — so a fully-mastered candidate almost always won the closeness tiebreak (checked *before* the existing "deprioritize both-mastered cells" tiebreak, §3.2.5) over a genuinely in-progress one, backwards from the ranking's stated intent ("prefer nodes close to — not already at — full mastery"). Fixed at the ranking call site, not inside `computeMasteryCloseness` itself (shared with `cellTraversalService.js`'s Road Ahead gate display, where showing 100% for a mastered node is correct): `buildCellDecisionHelpers`'s `getNodeCloseness` (`cellSelection.js`) now returns `0` for any node whose mastery record has `mastered: true`, same as never-attempted, so real in-progress candidates always win this tiebreak and the existing both-mastered dedup still sorts the rest.

**Cell-size-adaptive, dwelling-scoped overdwell (redesigned 2026-07-21, `isCellOverdwelled`, `cellSelection.js`).** The original overdwell backstop had two real problems, both found by working through concrete numbers with the user rather than by inspection alone:

1. **Its cap had nothing to do with the cell's own size.** It read `max(dsNodeConfig.minAttemptsRequired, techniqueNodeConfig.minAttemptsRequired)` — NODE-aggregate volume floors (summed across *every* cell that shares the node), not this specific cell's pool. `array::dynamic programming` (245 problems of its own) got a cap driven by `array`'s 1392-problem aggregate.
2. **It measured all-time `total_attempts`, which never stops growing.** Every real attempt — new or Leitner-review-resurfaced, active cell or not — increments a cell's `total_attempts` forever (confirmed by tracing `AttemptsService.addAttempt`'s single universal call path). So a cell could cross a fixed all-time cap through months of passive review traffic alone, having never actually been "dwelled in" the way the trigger intends. Worse, since `total_attempts` never decreases, once tripped it stayed tripped: returning to that cell later re-triggered the same check on the very next attempt, permanently, forever — a real behavior the user correctly flagged as unwanted.

**Fix, both problems at once:** `calculateCellOverdwellCap` (`cell_progress.js`) replaces the node-aggregate cap with `calculateCellSampleFloor(problemCounts).minAttempts × 2` — this cell's own pool, doubled, guaranteeing overdwell can never fire before `isCellLocallyMastered` could have for the same cell (given equal-or-better performance) — overdwell's remaining job is purely to backstop a cell that's neither exhausted, node-mastered, nor locally mastered: no positive signal of any kind, just endless dwelling. `isCellOverdwelled(cellProgress, problemCounts, attemptsAtActivation)` now measures **dwelling** attempts (`total_attempts - attemptsAtActivation`) instead of raw `total_attempts`. `attemptsAtActivation` — a snapshot of the cell's `total_attempts` taken the moment it most recently *became* active — is threaded through everywhere an active-cell record gets created (`initializeActiveCells`, both branches of `advanceActiveCells`, `realignActiveCells`) and persisted as a new field alongside `cell`/`role`/`activated_at`. Passive review attempts elsewhere no longer count toward dwelling, and a fresh return visit to a previously-overdwelled cell gets a genuinely fresh dwelling count (0), not a permanently-tripped one. Contexts with no real activation baseline yet (`selectResumeCell`, evaluating a candidate resume cell before committing to it) simply omit `attemptsAtActivation`, which is treated as "just activated now" — overdwell can never fire there, matching the intuition that resuming somewhere shouldn't itself already look overdwelled.

**Resume ranking by investment, not recency (decided 2026-07-27, `selectResumeCell`, `cellSelection.js`).** User-reported problem: after restoring a lost database, the resume pointer landed on `array::none` — the "direct use" bucket credited when a problem needs no specific technique. Root cause was structural, not a one-off bug: `selectResumeCell` previously sorted candidates by `last_active_at` alone, and direct-use cells (`ds::none`/`none::technique`, 33 of 204 populated cells) are disproportionately large — `array::none` alone has 170 problems, over 10× the ~13-problem average for a real two-node cell — so for any experienced user they are near-guaranteed to be among the most recently touched cells, independent of how much specific, meaningful progress exists elsewhere. Compounding this, direct-use cells are excluded on purpose from `CellGrid.jsx`'s row/column axes (§ dashboard rollout note), so landing on one as the active cell leaves nothing highlighted on the grid — confusing, since the grid is the primary "where am I" surface.

Fix: `selectResumeCell` now ranks candidates by `getCellCloseness` (new, average of both nodes' `getNodeCloseness` scores) descending, then `total_attempts` descending, then `last_active_at` descending only as a final deterministic tiebreak. Direct-use cells are naturally deprioritized without any "none" special-casing — their unregistered axis always scores 0 via the existing `getNodeCloseness` behavior, pulling the average down relative to a real cell with comparable single-axis progress. This reuses the same mastery-closeness signal `rankAdjacentCells` already uses for steady-state movement (see "Mastery-closeness ranking" above) rather than inventing a second metric — resume and movement now share one philosophy: prefer real, specific progress over sheer size or recency.

---

## 2. Mastery gates

Reuses `calculateMasteryThreshold` (`tag_relationships.js:317-371`) unchanged for the accuracy threshold. The volume/unique formula (originally also reused unchanged from `calculateMinimumAttempts`) was recalibrated 2026-07-21 — see "Volume/unique formula recalibration" below, right after the breadth-gate rationale this pairs with. Both are fed:
- `problemCounts` aggregated per DS/technique from `pattern_stats.json` (summed across that node's cells), instead of per flat LC tag.
- `classification` from `tag_taxonomy.json`'s existing per-node `classification` field (already populated — `Core Concept` / `Fundamental Technique` / `Advanced Technique`), instead of the hardcoded placeholder `storeTagGraph` currently passes in before `classifyTags()` patches it.

| Gate | DS node | Technique node |
|---|---|---|
| Volume | `total_attempts ≥ minAttempts` | `total_attempts ≥ minAttempts` |
| Unique | `unique_problems ≥ min(ceil(minAttempts × 0.7), poolSize)` | same |
| Accuracy | recency-weighted ratio over the last ≤ `getMasteryWindowSize(node)` results `≥ masteryThreshold` | same |
| **Breadth (new)** | `techniques_touched.size ≥ min(max(2, ceil(0.25 × techniqueCountForThisDS)), availableTechniques)` | `ds_touched.size ≥ min(2, availableDsCount)` |

(The `min(…, poolSize)` on unique and the outer `min(…, availableTechniques)` on breadth are the 2026-08-12 clamps — see "Gates clamped to what actually exists" below.)

The breadth gate is new — `calculateMinimumAttempts` only covers volume and difficulty-tier coverage, nothing about which techniques/DS the attempts were spread across. It has to live alongside these functions' output (in the equivalent of `updateMasteryStatus`/`getMasteryRequirements`), not inside them.

The DS breadth gate started as `ceil(sqrt(n))`, but that scales *sublinearly* — it gave `array` (24 techniques) the weakest percentage requirement of any DS node (20.8%), the opposite of what you'd want for the single largest, most-encountered DS in the dataset. Switched to a flat 25% coverage floor instead, so the four biggest hub DS nodes (`array`/`hash table`/`matrix`/`string`) all land in the same ~25–29% band rather than the biggest one requiring the least. The technique breadth gate (`min(2, availableDsCount)`) was deliberately *not* given the same treatment — it's answering a different question (has this technique been shown to generalize beyond one DS context?) where 2 contexts is sufficient evidence of transfer regardless of how many total DS contexts a technique could theoretically appear in; requiring more just because more happen to exist doesn't test anything additional.

### Volume/unique formula recalibration (decided 2026-07-21)

**The same sublinear-scaling failure mode the breadth gate above already had to fix once, showed up again in volume.** `calculateMinimumAttempts`'s original shape (2 attempts per populated difficulty tier + `ceil(sqrt(total/10))`, clamped `[6,30]`) produced `array` (1392 aggregate problems across every cell it spans) → 18. Checked against real usage: a genuinely active learner clears 18 in roughly their 20th attempt on the DS, after which volume/unique never matter again no matter how many more real attempts accumulate — one real account observed at 96 attempts, still gated on accuracy alone (45%/75% required), with volume/unique both satisfied ~78 attempts earlier. Once the mastery-closeness ranking (above, §3) treats "mastered" as a hard, unchanging maximum score, this stops being a curiosity — it's a modest bar that determines how early the traversal algorithm stops preferring further reinforcement of a hub DS node.

**Fix:** `calculateNodeMinimumAttempts` (`tag_mastery.js`) keeps the exact same shape (sublinear, floor/ceiling clamped) but recalibrated: scaling multiplier `1 → 3`, ceiling `30 → 50`. Same reasoning as the breadth-gate fix — not a flat-percentage-of-pool scheme (25% of array's 1392 would be ~348 attempts, reintroducing the "excessive attempts for a huge topic" problem sqrt-scaling exists to avoid), just a bigger, more meaningfully-differentiated sublinear curve. `array` → 42 (was 18), `hash table` → 26 (was 13), tiny nodes stay floor-anchored at 6 (unchanged) — full 40-node comparison in the implementation. `minUniqueRequired` derivation (`ceil(minAttempts × 0.7)`) is unchanged.

**Computed live, not regenerated.** `node_mastery.json`'s own baked-in `minAttemptsRequired`/`minUniqueRequired` fields were produced by `generate_node_mastery.py`, which isn't checked into this repo. Rather than trying to recreate that script, `getMasteryRequirements` (`tag_mastery.js`) now computes both live from each node's `problemCounts` (already present in the bundled file) whenever `problemCounts` exists — which is every real node. `getNodeConfig(nodeId).minAttemptsRequired`/`.minUniqueRequired` themselves are left unread from here on for real nodes (vestigial, still the old numbers, harmless to leave in the file).

**Fallback preserves test injectability.** When `problemCounts` is absent (synthetic test configs, e.g. `tag_mastery.real.test.js`'s `makeNodeConfig` helper, which injects tiny explicit thresholds like 1-4 to test gate-crossing logic without simulating dozens of attempts), `getMasteryRequirements` falls back to whatever `minAttemptsRequired`/`minUniqueRequired` the config explicitly set. This isn't an oversight — the new formula's floor (6) can never go low enough to replace what those tests need to inject directly, and the whole `tag_mastery.real.test.js` suite (8+ call sites) would break without it.

**`isCellOverdwelled` was left untouched by the volume recalibration above, on purpose — and has since been redesigned separately (2026-07-21, same day).** See "Cell-size-adaptive, dwelling-scoped overdwell" in §1 above for the finished redesign — it no longer reads `getNodeConfig(...).minAttemptsRequired` at all, so it was correctly unaffected by (and independent of) this volume-formula change.

### Gates clamped to what actually exists (decided 2026-08-12)

**Both non-accuracy formulas could demand more than a node's pool contains, producing gates no amount of practice can pass.** Found by working outward from a user question about how the breadth requirement scales, then re-run against the unique gate for the same class of bug:

- **Breadth.** The DS formula's `max(2, …)` floor overshoots any node with a single available partner: `doubly-linked list` is generated with `availableTechniques: 1` but `minRequired: 2`.
- **Unique.** `ceil(minAttempts × 0.7)` is 5 for every floor-anchored node, but `doubly-linked list`, `memoization` and `monotonic queue` have **2 problems each** — five distinct problems cannot be drawn from a two-problem pool.

Either one alone makes its node permanently unmasterable, and both also pin `computeMasteryCloseness` below 1 forever, skewing the mastery-closeness tiebreak that drives cell selection (§3) toward or away from those nodes for a reason that has nothing to do with the learner.

**Fix:** clamped at read time in `getMasteryRequirements` (`tag_mastery.js`) — breadth to `availableTechniques`/`availableDs`, unique to the summed `problemCounts` — rather than regenerating `node_mastery.json`, which needs the unavailable `generate_node_mastery.py` (same constraint, same workaround as the volume recalibration above). Volume is deliberately **not** clamped: it counts attempts, not distinct problems, so 6 attempts across a 2-problem pool is reachable by re-solving. Clamping to 0 (a node with no partners at all) is treated as "gate with nothing to measure" and passes trivially — `evaluateMasteryGates` short-circuits and `computeMasteryCloseness`'s `progressFraction` returns 1 for a 0 requirement. Synthetic test configs carrying no `available*`/`problemCounts` pass through unclamped, same fallback convention as everything else in that function.

### Per-node accuracy window (decided 2026-08-12)

**Eviction from `recent_results` is positional, so a flat 20-wide window means something very different on a 1392-problem node than on a 2-problem one.** A result leaves the buffer only after 20 *more* attempts on that node, whatever their outcome. `array` (volume requirement 42) turns its window over twice before mastery is even reachable — a genuine recent-form measure. `memoization` (2 problems) would need those same 2 problems re-solved ten times each before one early failure stopped counting, which in practice means never.

**Fix:** `getMasteryWindowSize(nodeId)` returns `clamp(calculateNodeMinimumAttempts(problemCounts), MASTERY_WINDOW_FLOOR, MASTERY_WINDOW_SIZE)` — the node's own volume requirement, bounded to `[10, 20]`. 33 of 42 nodes shorten; the 9 biggest keep the full 20. Threaded through both ring-buffer writers (`updateMasteryCounters` live, `accumulateNodeStat` on full recompute, where it's resolved once per node rather than per replayed attempt) and passed to `calculateMasteryRatio` on the read path, so a record still carrying a longer pre-change buffer is judged over the node's real window immediately instead of waiting for its next attempt to trim it.

**Why the floor is 10, not 6.** A window holds whole attempts, so clearing a threshold really means clearing `ceil(threshold × window) / window` — an effective bar that inflates as the window shrinks. An 0.85 node needs 17/20 (85.0%) at width 20, 9/10 (90.0%) at width 10, and **6/6 (100%)** at width 6. Scaling the window was meant to make failures age out proportionally, not to quietly raise the bar for small nodes, so the floor is set where every node tolerates at least one failure for any threshold up to 0.9 (0.85 is the highest in `node_mastery.json`). Inflation is not fully eliminated and is not monotonic in window size — the worst case across the 42 nodes is width **12** at 0.85, needing 11/12 = 91.7% (+6.7 points), marginally worse than width 10's 9/10. Quantization is inherent to any finite window (it exists at 20 too); the floor bounds the degenerate end, where an 0.85 node at width 6 would have needed a spotless record.

### Recency-weighted accuracy (decided 2026-08-12)

**A flat `successes / length` ignores order, and eviction is positional, so a success that displaces an older success moves the ratio by exactly zero.** Found on a real record, not by inspection: `hash table` sat at 12/20 = 60% with its four *oldest* entries all successes, so the user's next four successes were each going to report an unchanged 60% before the number finally jumped. The same blindness runs the other way — `FFFFFSSSSS` (someone who just figured it out) and `SSSSSFFFFF` (someone who just lost it) are both 50%.

**Fix:** `calculateMasteryRatio` weights each result by `d^(attempts ago)` with `d = 1 − 1/W`, `W` being the node's own window — so a 20-wide node decays at 0.95, a 10-wide node at 0.90, and the effective sample is roughly `0.63W`. Every attempt stays in the denominator; they just count by age. On the real hash table buffer above, the four frozen successes now read 61.2 → 63.2 → 65.0 → 66.8 → 68.4%.

**Two alternatives were rejected as unsound, not merely worse.** Evicting failures preferentially (the intuitive fix) *ratchets*: each success deletes evidence of a past failure, so a strict 50/50 performer converges toward 100% — simulated at 86% after 12 alternating attempts. Decaying by elapsed **time** does nothing at all: scaling successes and failures by the same age factor cancels in `S/T`, so the ratio is invariant and only the effective sample shrinks. The general principle is that any rule willing to drop a failure must be equally willing to drop a success, which leaves "new evidence supersedes old" as the only unbiased mechanism — which is what positional eviction already was. Its real defect was discontinuity, not bias.

**The property this buys is provable.** After a success the ratio becomes `(1 + dS)/(1 + dT)` against the old `S/T`, which is strictly larger exactly when `T > S`. So a success always raises the number unless it is already 1, and a failure always lowers it unless it is already 0 — no frozen stretches, and the "N pts to go" badge on the Node Mastery page becomes an honest countdown rather than a step function.

Knock-on effects, both intended: `ceil()` quantization (see the window floor above) largely dissolves, since the effective denominator is now continuous rather than an integer count; and **demotion is more responsive**, because a cluster of recent failures outweighs older successes instead of averaging against them. `tag_mastery.real.test.js`'s hysteresis fixture had to be resized accordingly — 16 successes followed by 4 failures is 80% flat but 71.1% weighted, which is what now lands in the hysteresis band.

Demotion hysteresis matches the existing `tag_mastery.js` pattern: once mastered, an accuracy dip only un-masters if it falls more than 10 points below threshold. Volume/unique/breadth gates never regress once earned. Note the shorter windows make a single failure worth more (up to 10 points at width 10 vs 5 at width 20), so demotion on small nodes is correspondingly more responsive in both directions.

### Computed values (from current data)

Materialized in `data/node_mastery.json` (14 DS nodes + 26 technique nodes, includes `breadthGate` per node) — treat that file as the source of truth going forward; the tables below are a readable snapshot of the volume/unique/threshold columns only.

**The attempts/unique columns below predate the 2026-07-21 volume/unique recalibration above and are no longer what the live app computes** (`threshold`/accuracy is unaffected and still accurate). `getMasteryRequirements` now computes attempts/unique live from each node's `problemCounts` — see the recalibration note for the real current numbers (e.g. `array` is 42/30 now, not the 19/14 this table shows).

**DS nodes** (attempts / unique / threshold):

| DS | attempts | unique | threshold |
|---|---|---|---|
| array | 19 | 14 | 0.75 |
| string | 13 | 10 | 0.75 |
| matrix | 11 | 8 | 0.75 |
| hash table | 11 | 8 | 0.75 |
| binary tree | 10 | 7 | 0.80 |
| graph | 10 | 7 | 0.80 |
| heap (priority queue) | 9 | 7 | 0.80 |
| tree | 9 | 7 | 0.75 |
| linked list | 9 | 7 | 0.80 |
| binary search tree | 8 | 6 | 0.85 |
| stack | 8 | 6 | 0.80 |
| trie | 8 | 6 | 0.85 |
| queue | 8 | 6 | 0.85 |
| doubly-linked list | 7 | 5 | 0.85 |

**Technique nodes** (attempts / unique / threshold):

| Technique | attempts | unique | threshold |
|---|---|---|---|
| dynamic programming | 13 | 10 | 0.75 |
| greedy | 12 | 9 | 0.75 |
| simulation | 12 | 9 | 0.80 |
| counting | 11 | 8 | 0.80 |
| depth-first search | 11 | 8 | 0.75 |
| binary search | 11 | 8 | 0.75 |
| two pointers | 11 | 8 | 0.75 |
| math | 10 | 7 | 0.75 |
| sliding window | 10 | 7 | 0.80 |
| bit manipulation | 10 | 7 | 0.75 |
| prefix sum | 10 | 7 | 0.80 |
| breadth-first search | 10 | 7 | 0.75 |
| sorting | 10 | 7 | 0.75 |
| backtracking | 9 | 7 | 0.80 |
| monotonic stack | 9 | 7 | 0.80 |
| union find | 7 | 5 | 0.80 |
| enumeration | 8 | 6 | 0.80 |
| recursion | 8 | 6 | 0.85 |
| geometry | 8 | 6 | 0.85 |
| divide and conquer | 8 | 6 | 0.85 |
| shortest path | 6 | 5 | 0.85 |
| bitmask | 6 | 5 | 0.80 |
| topological sort | 6 | 5 | 0.80 |
| intervals | 8 | 6 | 0.85 |
| memoization | 6 | 5 | 0.85 |
| monotonic queue | 6 | 5 | 0.80 |

### `monotonic queue` — breadth gate exception, data-derived not hardcoded

All 17 problems carrying the `Monotonic Queue` LC tag classify to `primary_ds: array` — verified against `classified_problems.json`, not a misclassification (the taxonomy node's own `REQUIRES → array` / `REQUIRES → heap (priority queue)` edges reflect the same reality: it's an array/sliding-window technique implemented with a deque, never primary on another DS). So `availableDsCount = 1` for this technique, and the breadth-gate formula `min(2, availableDsCount)` naturally relaxes to `≥1` — i.e., falls back to a plain volume+accuracy gate. This is computed generically per technique, not special-cased: if the taxonomy ever gains a second DS pairing for `monotonic queue`, the gate self-tightens back to 2 without code changes.

---

## 3. Cell selection (what's served next)

1. From the active cell's `adjacentCells` (in `pattern_stats.json`), consider friction-2 neighbors — single-axis moves only (share DS or share technique). Friction-4/diagonal moves (both axes change simultaneously) are never required; the cell-adjacency graph over all 164 populated cells is a single connected component, and every cell is reachable from a natural starting cell within 2 hops (validated separately).
2. Rank candidates:
   1. Friction ascending (cheap moves first).
   2. **Within the same friction tier, mastery-closeness descending** (see "Mastery-closeness ranking" below) — a candidate whose new node (the one it doesn't share with the current cell) is closer to its own full mastery bar outranks one that isn't.
   3. Within remaining ties, prefer `via: "ALTERNATIVE"` neighbors (same problem shape, genuinely different technique — stronger evidence than an arbitrary new-technique move).
   4. Within remaining ties, `totalProblems` descending — biggest pool wins ties.
   5. Within remaining ties, deprioritize cells whose DS *and* technique are both already mastered (no new signal left to gain there).
3. "Stay in the active cell" is always a friction-0 option whenever unattempted problems remain in it, and takes priority over moving on when recent performance is weak (§4) — performance overrides movement rather than the algorithm blindly hopping to the next cheapest cell regardless of how the learner is doing.
4. **Start state**: begin at `array::none` — the new-DS onboarding redirect (below) applies to the very first cell exactly as it does to any later first-touch of a DS, since a brand-new learner has zero attempts on every DS including `array`. `array::counting` — the highest-adjacency, highest-population cell overall (min degree 7 among all cells, every other cell reachable within 2 hops) — becomes reachable immediately afterward, as `array`'s own first move out of `array::none`.

### Mastery-closeness ranking (supersedes gap-directed ranking, decided 2026-07-20)

**Superseded design, for the record.** The original plan here was a breadth-gate-only "gap-directed ranking": prefer whichever adjacent move would touch a DS/technique combo not yet counted toward the *breadth* gate specifically (2 DS contexts for a technique; a 25% technique-coverage floor for a DS), diversify-first. It was fully designed (rationale, self-limiting property, learning-science grounding) but **never implemented** — `rankAdjacentCells` shipped with friction → `ALTERNATIVE` → pool size → mastered-deprioritization only, and stayed that way until this decision replaced the plan outright rather than building the old one first.

**The new rule:** rank by how close a candidate's *new* node (the one the move introduces — same-DS moves introduce a new technique, same-technique moves introduce a new DS) is to its own full mastery bar, using that node's real attempt history across *every* cell it appears in, not just the current cell. "Close to mastery" is a continuous 0-1 score (`computeMasteryCloseness`, `tagMasteryGateHelpers.js`) — the average of all 4 gates' progress fractions (volume/unique/accuracy/breadth, each capped at 1 once met, breadth skipped when not applicable to that node) — not a boolean. A candidate whose new node already sits at 0.85 closeness outranks one whose new node has never been attempted, even if the untouched one has a much bigger problem pool.

**Why the pivot, in plain terms:** the original idea rewarded moving *away* from what's familiar (diversify toward unexplored combos, to satisfy breadth). This rewards moving *toward* what's almost finished (close out nodes that are nearly mastered) — closer to "clear what you've already started" than "keep spreading out." This is a deliberate philosophy change, not a refinement of the old one, and it means breadth gates are no longer specifically nudged — a learner could go longer before naturally touching a second DS/technique context, since the ranking now favors finishing a near-mastered node over opening an unexplored one. Accepted tradeoff: revisit if breadth gates start taking materially longer to clear in practice than they did (in theory) under the old, never-shipped design.

**Position in the tiebreak chain — checked before `ALTERNATIVE`.** Mastery-closeness is the strongest signal after friction, checked immediately after the friction filter and before the `ALTERNATIVE`-edge preference or pool-size tiebreaks. It only discriminates when the tied candidates' new nodes actually differ in closeness; when every candidate scores the same (most commonly 0, e.g. early on when nothing has been attempted anywhere yet, or when a candidate's new node is an unregistered direct-use placeholder like `"none"`), ranking falls through unchanged to `ALTERNATIVE` → pool size → mastered-deprioritization exactly as before this decision.

**Concurrency (§4) uses the same rule.** When promoting a second concurrent cell, the secondary candidate comes from the same `rankAdjacentCells` call (with the same closeness signal) run against the primary cell — not a separate ad hoc rule. One mechanism, every call site (steady-state movement, resume-cell selection, concurrency promotion, and `cellProblemSelection.js`'s adjacent-cell fallback when an active cell can't fill its problem quota).

**Scope — local, not a global planner.** Same as the superseded design: only the *active* cell's *adjacent* candidates are ranked — this never scans the whole 164-cell graph for the single closest-to-mastered node anywhere in the taxonomy, since movement is adjacency-only everywhere else in this design (§3.1).

**Implementation:** `computeMasteryCloseness` (`tagMasteryGateHelpers.js`) is the pure scoring function; `extractNodeMasteryInputs` (`tag_mastery.js`) pulls a node's raw gate inputs from its mastery record (shared with `cellTraversalService.js`'s `buildNodeGateEntry`, so the Learning Path page's gate display and this ranking signal can't drift apart); `cellSelection.js`'s `buildCellDecisionHelpers` exposes it as `getNodeCloseness(nodeId)`, threaded through `rankAdjacentCells` as an optional 3rd parameter (defaults to scoring everything 0, so omitting it reproduces the pre-closeness ordering exactly — used by any caller not yet updated).

### New-DS onboarding redirect (direct-cell entry point)

**Decided in the 2026-07-14 ground-truth session** (decisions #6/#7 on `ds::none` / `none::technique` cells): a `DS::none` cell — a problem solved by the data structure's native operation alone, no technique layered on top — is the purest non-diagonal move available for building fluency with a DS in isolation, and should be visited before any of that DS's technique-paired cells the first time a learner meets that DS. This section turns that stated intent into an actual selection rule.

**The rule:** whenever the ranking in §3.2 would move the learner to a cell `D::T` where DS node `D` has `total_attempts == 0`, and a populated `D::none` cell exists in `pattern_stats.json`, redirect the destination to `D::none` instead. `D::T` remains reachable immediately afterward — under the original (never-implemented) gap-directed design, the exit fell out of the ranking for free, since any technique-axis move out of a freshly-onboarded DS was automatically gap-closing. That free guarantee does **not** carry over to mastery-closeness ranking (above): right after `D::none`'s first attempt, every one of `D`'s technique-paired cells ties at 0 closeness (none of them attempted yet), so the exit falls through to the `ALTERNATIVE`/pool-size tiebreaks instead of anything specifically favoring "leave the just-onboarded DS." Still reachable, just no longer specifically nudged — noted here rather than silently left inconsistent; this redirect itself also remains unimplemented (see status note at the top of this doc).

**Symmetric for techniques:** a technique node `T` with `total_attempts == 0` and a populated `none::T` cell gets the same redirect before any of `T`'s DS-paired cells, for the same reason on the opposite axis.

**Not universal — only where the data supports it.** Not every DS has a `::none` cell to redirect to: `graph` has none in the current corpus (a graph is never operated on without *some* traversal/algorithm technique layered on), so a first-touch move to any `graph::*` cell proceeds unmodified. Same for 8 of the 26 technique nodes, which have no `none::` instance either. The redirect is conditional on `D::none` (or `none::T`) actually being a populated cell, never assumed to exist.

**Amends §1's "tops out" trigger for direct cells.** §1 defines topping out as "mastery gates on its DS *and* technique node are both already satisfied" — a `D::none` cell has no technique node in play at all, so this reduces to the one applicable node's gate alone: `D::none` tops out (forcing the onward move above) once `D`'s own mastery gates are satisfied, full stop, rather than waiting on a second node that doesn't exist for this cell.

### Chain readiness — a problem-level (not cell-level) preference (added 2026-07-23)

Everything above ranks *cells*. This is one level downstream, inside `cellProblemSelection.js` (which cell-selection hands off to for picking an actual servable problem within the chosen cell) — user-flagged: a compound problem's real solution chain (§ "Node mastery replaces tag mastery," `getProblemChain`) can span nodes well outside its cell's own primary pair. `Permutations II` (`array::sorting`) is a real example — its optimal solution chain is `[array, hash table]::[sorting, backtracking]`, so a learner who has never touched `hash table` or `backtracking` at all would be getting their first-ever exposure to 2 of the 4 nodes it needs, with nothing in the pool ordering to reflect that.

**Decided (user-directed): a compound problem is "chain-ready" once every node in its full chain has at least one real attempt somewhere — not mastery, just not a total blind spot.** Checked before building this that no node is chain-only-reachable (every one of the 40 DS/technique nodes has at least one problem where it's the *primary* pair, so a learner always has an independent, non-compound on-ramp to any node — no chicken-and-egg deadlock risk from gating on this).

**Soft preference, not a hard filter** — same house style as `rankAdjacentCells`' own tiebreak chain (mastery-closeness → `ALTERNATIVE` → pool size → mastered-deprioritization: preferences with a fallback, never a block with no escape hatch). `selectProblemsForCell` and the guardrail-rebalance replacement path (`pickFromCellAtDifficulty`) both sort their candidate pool chain-ready-first within a difficulty tier via `isChainReady` (`cellProblemSelection.js`, built once per selection call from real `tag_mastery` records), but a chain-cold compound problem can still surface if it's genuinely the only thing left — consistent with this module's existing contract that it "returns fewer than requested" rather than reaching outside the DS×Technique model when a cell and its neighborhood are dry.

---

## 4. Performance-gated concurrency

- Default: **1 active cell** (full focus).
- Promote to **2 concurrent active cells** only when the active cell's windowed accuracy is `≥ 70%` over `≥ 3` attempts — reuses the same windowed-accuracy signal computed for mastery gating, not a new metric.
- Demote back to 1 the moment any active cell's windowed accuracy drops below `50%` — drop the newer/weaker thread, keep grinding the original.
- Hard cap of 2 concurrent cells for now (a future loosening to 3 for learners already near-mastering multiple techniques is plausible but not needed to start).

This replaces a fixed "always exhaust" or "always interleave" policy with one that widens only when the learner has demonstrated headroom, and narrows immediately if attention is visibly split too thin.

---

## 5. Difficulty stepping within a cell

Use the cell's `problemCounts.{easy, medium, hard}`. This must be bidirectional — the original version of this section only described stepping up, which can't respond to a learner having a rough patch.

**Assessed on a recent window within the cell, not all-time cumulative and not whole-session.** All-time cumulative is too slow to react (a long history of success at this difficulty masks a current slump); whole-session is too broad (mixes in other cells if concurrency is active — see §4). Use the last **3-5 attempts in this cell at the current difficulty tier**.

- **Step up** one level if the recent window's accuracy clears **80%**.
- One level at a time — never jump two levels on a single window, and never step below Easy or above whatever the cell's `problemCounts` actually has (a cell with `hard: 0` never offers Hard regardless of accuracy).

### Struggle response: probe-and-retry, not a blind demotion

A pure window-based step-down (drop a level once accuracy falls below some threshold) reacts to a single bad stretch the same way whether it's a real gap or a fluke — one unusually hard problem, a careless mistake, fatigue. Instead:

1. On **3 consecutive fails** at the current difficulty (a faster trigger than waiting for the full 3-5 attempt window to resolve), serve **one problem one difficulty level down** — a probe, not a demotion.
2. **Probe succeeds** → return to the original difficulty immediately. `current_difficulty` does not change; the fail-streak resets. The earlier struggle is treated as noise, not a signal.
3. **Probe also fails** → this confirms a genuine gap. *Now* the real step-down happens: `current_difficulty` drops one level for real, and `recent_results` at the new (lower) level starts fresh (per the reset-on-change rule above).

Grounding:
- **Diagnostic value**: one failure at a difficulty is a noisy sample — a probe one level down is a cheap second data point before committing to a bigger change, the same intuition behind adaptive testing not crashing an ability estimate on a single wrong answer.
- **Avoiding a demoralization loop**: Bjork's "desirable difficulties" only stay desirable if the difficulty remains productive — repeated failure with no success in between stops being productive struggle and becomes just discouraging. An interspersed winnable problem restores momentum before re-engaging with the harder material, rather than mechanically grinding failures.
- **Confirm before demoting**: mirrors mastery-learning's use of a corrective check to distinguish "needs remediation" from "had a bad problem."

Honest caveat: a single probe is still a small sample — this is a heuristic suited to the tiny-sample constraints the whole system runs under, not a validated psychometric instrument.

This mirrors the shape of the existing global `new_problem_difficulty_cap` circuit breaker (`sessionEscapeHatchHelpers.js:219-274` — steps `DIFFICULTY_ORDER` one level at a time, demote on 2 consecutive sessions below 60%, promote on 2 consecutive sessions above 75%), but at cell scope instead of whole-user scope — that mechanism has no tag/DS/technique dimension at all, so its *state* isn't reusable here, only its *pattern* (recency-windowed, one-level-at-a-time, asymmetric promote/demote thresholds).

### Must respect existing user settings as hard ceilings

Two settings already exist on the Goals/Progress page and must bound whatever the cell-stepping logic computes — cell-level difficulty stepping decides the learner's *ideal* next difficulty, but it is not the final authority:

- **`settings.maxDifficulty`** (`'all' | 'Medium' | 'Easy'`, set in `GuardrailsSection.jsx:94-107`) — a hard ceiling. The existing adaptive system already takes the *more restrictive* of its own computed cap and this setting via `applyUserDifficultyCeiling(adaptiveCap, userCap)` (`sessions.js:521-525`), never the reverse. Cell-scoped stepping must compose the same way: `finalDifficulty = min(cellComputedDifficulty, settings.maxDifficulty)`. A cell should never step up to Hard because the learner is doing well if `maxDifficulty` is capped at Medium.
- **`settings.numberofNewProblemsPerSession`** (number or `'auto'`, set in `GuardrailsSection.jsx:64-91`, enforced via `SessionLimits.getMaxNewProblems`, `sessionLimits.js:82`) — a hard ceiling on how many new (non-review) problems a session includes, regardless of how many cells/candidates the traversal algorithm surfaces. The traversal algorithm decides *which* cell(s) and *which* problems within them qualify as candidates; final session assembly still truncates to this count exactly as it does today.

Neither setting is cell-aware today (both are global ceilings), and nothing about the traversal design requires making them cell-aware — they compose as an outer clamp on top of whatever the cell/DS/technique logic decides, the same relationship the adaptive system already has with them.

---

## 6. Excluded / fallback problems

The 38 `cell_status: "fallback"` rows in `classified_problems.json` (problems that didn't resolve to a clean cell during classification) are never served by the traversal algorithm. They route to the same exclusion concept the app already has at runtime (`excludeProblem(leetcode_id, reason)` / `excluded_problems` IndexedDB store, `chrome-extension-app/src/shared/db/stores/excludedProblems.js`), with `reason: "unclassified"` — not silently dropped from the problem pool.

---

## What's deliberately deferred to the wiring phase

- ~~Generating `data/node_mastery.json`~~ — done (14 DS nodes + 26 technique nodes, computed thresholds + breadth gates).
- ~~Reconciling `LeetCode_Tags_Combined.json` against the classification pipeline's output~~ — done. `data/standard_problems_classified.json` merges `classified_problems.json`'s `primary_ds`/`primary_technique`/`cell`/`cell_status` onto the app's actual bundled seed file by `slug` — all 2,986 problems matched, zero misses. Not yet wired into `standard_problems.js`'s import (that's the live-behavior-changing step, still pending). `node_mastery.json` has also been copied into `chrome-extension-app/src/shared/constants/` — inert until something imports it.
- Plumbing DS/technique node aggregates through `calculateMasteryThreshold`/`calculateMinimumAttempts`'s call site instead of the flat-tag path.
- An `excluded_problems` seed file for the 38 fallback problems, formatted to match `excludeProblem`'s `{leetcode_id, excluded_at, reason}` shape.
- IndexedDB schema version bump + migration for existing local user data.

### Node mastery replaces tag mastery — it is not an addition alongside it

Original framing (above, and in the original classification-pipeline session) treated this as "add DS/technique mastery tracking." That undersold the scope. The intent is for `node_mastery` (DS + technique nodes) to **replace** `tag_mastery` (flat per-LC-tag mastery) as the mastery data model, not run in parallel with it. Checked how much that actually touches:

- **37 files** reference `tag_mastery`-related functions (`getTagMastery`, `getAllTagMastery`, `updateTagMasteryForAttempt`, `calculateTagMastery`, `upsertTagMastery`) outside of that store's own module — dashboard pages (`tag-mastery.jsx`, `dashboardMasteryHelpers.js`), focus-area selection (`focusAreasHelpers.js`, `FocusAreasSelector.jsx`, `relationshipService.js`), session/problem generation (`problemServiceSession.js`, `problemService.js`), interview sessions, background handlers.
- **40 files** reference `tag_relationships`/`tagGraph`/`calculateTagSimilarity` — an overlapping but not identical set, including `problemladderService.js`, `problemSelectionHelpers.js`, `onboardingService.js`, `tagServices.js`.

This is an app-wide data-model migration, not a two-store addition. It needs its own phased breakdown before implementation starts — not scoped here yet.

#### Interview mode migrated — 2026-09-02

Interview sessions (one of the subsystems named above) now run entirely in the DS×Technique vocabulary. Problem *filtering* moved to cells in an earlier pass; this completes the rest, and turned up that most of the subsystem had never worked at all:

- **Readiness** gated on "≥3 mastered tags out of `totalTags`". Under node mastery `tag_mastery` holds one record per registered node — zero-filled for nodes never practiced — so that counted rows in a fixed 40-row table. It now gates on cells with real attempts (`cell_progress`) plus mastered cells for Full Interview.
- **`calculateCurrentTransferReadiness`** summed `tm.totalAttempts`, a field the store has never written (it writes `total_attempts`). It returned exactly 0 for every learner, so `fullInterviewUnlocked` was unreachable. Its mastery ratio is now mastered nodes over *engaged* nodes. A cell-level ratio was tried first and is wrong in an instructive way: `getCellMasteryBuckets` marks a cell near-mastery when *either* axis is mastered, so mastering the single `array` node marks 27 cells near-mastery at once and the ratio falls as the learner improves. Nodes have no such fan-out.
- **Problem selection** ignored `pattern_stats` entirely — a shuffle within the allowed cells. It now targets each cell's own `cell_progress.current_difficulty`, sources the "challenging"/"wildcard" slice from adjacency (one step off known ground, not arbitrary leftovers), and applies the same soft chain-readiness preference as `cellProblemSelection.js`. Both preferences are ordered, never filters.
- **Transfer metrics (TRS)** had no production caller, and two of its four inputs were structurally unreachable: `TimerHelpers.js` hardcoded `transferAccuracy` and `speedDelta` to `null`, and wrote `hintPressure` in hints-per-*second* while every consumer read hints-per-minute. All three are now derived at scoring time from `success`, `time_spent` and `hintsUsed`, which also makes historical sessions re-scorable. Speed is a delta against per-node baselines built from the learner's own non-interview attempts (`interviewBaselines.js`), taking the **max** across a compound problem's chain — the mean systematically understates the 42% of problems that chain multiple concepts, reporting every such solve as "slower than baseline".
- **Persistence** wrote interview results to `chrome.storage.local`, where they could not be queried alongside the sessions that produced them. They now land in `session_analytics.interview_analysis`.
- **The adaptive-learning loop** was broken at both ends (interview): `dashboardInterviewAnalyticsHelpers.js` read `sessionType`/`sessionId`/`timestamp`/`status === 'correct'`/`timeSpent` where the stores write `session_type`/`id`/`date`/`success`/`time_spent`, so it always reported zero interview sessions; and it never returned the `{ metrics, analytics }` shape `getInterviewInsightsForAdaptiveLearning` destructures. Weak areas were also reported as flat LC tag names and compared against focus areas held as node ids, so the redirect matched nothing. Weak areas are now node ids (`weakNodes`, `focusNodesWeight`).

#### Hint/strategy layer migrated — 2026-09-02

The hint *content* pipeline was already on the node model (`solutionChain.js` builds the ladder off each problem's verified chain; `nodePrimers.js` is node-keyed). What was still flat-tag, or simply broken, was everything around it:

- **`TagStrategyGrid`'s tracking was silently discarded.** It sent `problemId`/`hintType`/`primaryTag`/`sessionContext` while `saveHintInteraction` reads snake_case, so every primer view it wrote landed as `problem_id: "unknown"`, `hint_type: "general"`, `primary_node: undefined` — and since they all shared the literal id `"unknown"`, they collapsed into a single bucket in the `by_problem_id` index.
- **The background enrichment never landed either**, on *both* hint paths. `hintHandlers.js` looked the problem up with `getProblem`, which reads the `problems` store by its uuid primary key, but a hint interaction's `problem_id` is the LEETCODE id — so the lookup always missed; and it wrote `boxLevel`/`problemDifficulty` in camelCase against snake_case readers, so even a hit was dropped. Difficulty is no longer enriched from the DB at all: it comes from the bundled classification.
- **`primary_tag`/`related_tag` were misnamed, not miswired.** `useFloatingHintLogic.js` has always written `rung.nodes[0]`/`[1]` into them, i.e. node ids. Renamed to `primary_node`/`related_node`. `relationship_score` was deleted — it held a tag-similarity graph score that nothing has written since the ladder replaced the cross-tag tip table.
- **Hint analytics had no cell or node attribution** — only day, hint type and difficulty, none of which can answer "which pattern can't I enter unaided yet". Every interaction is now attributed at save time to its cell and full solution-chain nodes (`hintAttribution.js`, pure bundled lookups so the sub-5ms hint budget holds and a content script needs no round trip), with `reliance.byCell`/`reliance.byNode` rollups on `getSystemAnalytics`. Ladder depth is the signal that matters: one `structure` rung is a nudge, reaching `approach` is being handed the answer.
- **Dead code removed:** `StrategyCacheService.js` (390 lines, no caller outside its own test — it cached the old async strategy lookups, and reads are now synchronous over bundled constants), plus three `hintHandlers` (`getInteractionsByProblem`/`getInteractionsBySession`/`getInteractionStats`) that called module-level store imports as if they were service methods and would have thrown; nothing sent those message types.

##### Pre-solve reveals are gated by interview mode, not hidden — revised 2026-09-03

An earlier version of this section argued the pre-solve surfaces must never expose a problem's own solution chain, on the grounds that the chain is rungs 1-2 of its own hint ladder. That reasoning was wrong and has been reversed.

Hint and primer use is **recorded but never scored** — it does not affect mastery credit, node accuracy, or Leitner box movement anywhere in the app; outside hint analytics the only reader of `hintsUsed` is a session-efficiency display. So withholding the chain from a stuck learner costs them nothing the system measures and buys nothing: they grind blind or leave. The hint ladder (`FloatingHintButton`/`solutionChain.js`) already exposed the same chain pre-solve, so the invariant was not being enforced in the first place.

The restriction belongs in the mode that is explicitly a test of what transferred. `interviewConfig.primers` already encoded exactly that, and predates the cell migration: unlimited in standard, `max: 2` in interview-like, `available: false` in full-interview.

Implemented as:
- `SolutionApproaches` is revealable **before** solving, gated at the PILL rather than the section. Its two halves leak very different amounts and map onto the ladder directly: the collapsed pill shows role + complexity (rung 3, the one the ladder itself calls the most useful place to stop), while the expanded detail shows nodes + rationale (rungs 1, 2 and 4 at once). So the collapsed grid is free — knowing how many approaches exist and what they cost is a cue, not an answer — and opening a pill spends from the problem's budget and records a hint interaction at full ladder depth (`rung_level: totalRungs`, so `calculateCellHintReliance` scores it as the deepest reliance signal rather than a cheap nudge). Per-approach, so re-opening one already paid for is free. full-interview allows no reveals, so the section is absent there until solved; after solving everything is free, immediate and unrecorded.
  - A first cut put a separate "Reveal approaches" button in front of the whole section. It was redundant — the details were already behind a pill click — and it gated the wrong thing, hiding the cheap complexity cue behind the same door as the full spoiler.
- That budget is **one allowance per problem**, lifted into `ProblemDetail` and shared by both pre-solve surfaces via `revealBudget.js`. It previously lived inside `TagStrategyGrid`; leaving it there while adding a second surface would have handed out four reveals in interview-like mode instead of two.
- `TagStrategyGrid` still shows node primers rather than the chain — not as a spoiler rule, just a division of labour: primers are the cheap tier, the ladder is the progressive tier, `SolutionApproaches` is the whole-comparison tier including the alternatives the ladder never reaches. It renders only tags that resolve to a real primer (no more dead "No strategy information available" buttons) and is labelled Concepts.

One correction to the historical framing: the solution *chain* is new — it arrived with the classification pipeline, and pre-cell hints were per-tag strategy text. What predates cells is the interview gating model, not chain visibility.

### `tag_relationships` has two roles bundled together — replacing one doesn't replace both

`tag_relationships` currently stores (a) per-tag `mastery_threshold`/`min_attempts_required` (the thing `node_mastery` is meant to replace) **and** (b) a tag co-occurrence graph (`related_tags`, built by `buildTagGraphAndCounts`/`classifyTags` in `tag_relationships.js`) consumed by `calculateTagSimilarity` for problem/session selection scoring — a different responsibility. Retiring `tag_mastery` in favor of `node_mastery` only addresses (a). Whether the similarity-graph role (b) also needs a DS/technique-based equivalent (e.g., built from `pattern_stats.json`'s existing cell adjacency), or stays as flat-tag-based for now, is an open decision, not yet made.

### `problems` does NOT need `primary_ds`/`primary_technique`/`cell` denormalized — decided 2026-07-10

Originally flagged as a gap (by analogy with `tags`, which `problems` already duplicates from `standard_problems` for its `by_tags` index), then reversed on review: a join is the right call here, not a copy. `standard_problems` is small, static, bundled data — `getAllStandardProblems()` loads it once and an in-memory `Map` by id makes the join O(1) per record, the same pattern `getProblemWithOfficialDifficulty` (`problems.js`) already uses to merge `problems` + `standard_problems` at read time without denormalizing further fields. `problems` itself (one user's tracked list) is bounded and small, so there's no query-volume reason to need a `by_cell` index on the `problems` store directly. Denormalizing would also risk drift between `problems.cell` and `standard_problems.cell` if classification data is ever recomputed. Only reconsider this if a future UI feature needs to filter/group the `problems` store itself by cell at the IndexedDB index level (not just display a joined value) — nothing currently does.

### Schema-bump index bug found while scoping this

`createStandardProblemsStore(db)` (`storeCreation.js:188-197`) only adds indexes *inside* `if (!db.objectStoreNames.contains("standard_problems"))` — and its call site (`migrationOrchestrator.js:194`, inside `createCoreDataStores`) only passes `db`, not `transaction`. For every existing install (anyone who already has this store from a prior schema version), that whole block is skipped on the next upgrade, so **new indexes would silently never get created for them**. `createTagRelationshipsStore(db, transaction)` (`storeCreation.js:218-232`) already solves this exact problem next to it: get the store via `transaction.objectStore(...)` when it already exists, then run index-creation checks *outside* the create/skip branch. `createStandardProblemsStore` needs the same restructuring (and its call site needs `transaction` passed through) before adding `by_primary_ds`/`by_primary_technique`/`by_cell`.

### The `by_cell` index is dangerous without the fallback exclusion landing first

The 38 fallback problems (`cell_status: "fallback"`) were defaulted to `array::simulation` during classification (see §6). If a `by_cell` index goes live before those 38 are routed to `excluded_problems`, a query for `array::simulation` problems will silently include them as if they were real examples of that cell. The index and the exclusion seed must ship together, not in either order.

### Recalculating mastery from existing attempt history

Existing users already have attempt history in the `attempts` store, predating this taxonomy work. Whatever replaces `tag_mastery` needs a backfill/recompute pass — mirroring `calculateTagMastery()`'s existing pattern (`tag_mastery.js:330-447`, which already does a full recompute from `attempts` via `buildTagStatsFromAttempts`) — so existing users' DS/technique mastery reflects their real history on first load, rather than everyone starting at zero the moment this ships. This needs each historical attempt's problem joined to its `primary_ds`/`primary_technique` (via the merged classification data), then replayed through the volume/unique/accuracy/breadth gates in §2.
