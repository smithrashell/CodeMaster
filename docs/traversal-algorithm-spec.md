# Traversal Algorithm — Design Spec

**Status:** Design complete, not yet implemented.
**Depends on:** `data/tag_taxonomy.json` (40 nodes), `data/pattern_stats.json` (164 cells + adjacency), `data/classified_problems.json` (2,986 problems).
**Follows:** `session-2026-07-02-ds-technique-matrix-insights.md` and the 2026-07-03 classification pipeline session.

This spec defines how a learner moves through the DS×Technique cell graph and how mastery is judged. It intentionally does not touch app code — wiring this onto IndexedDB (`tag_relationships`, `tag_mastery`, `excluded_problems`) is a separate, later phase.

---

## 1. State tracked per learner

**Per DS node** (14 total — `array`, `hash table`, `matrix`, `string`, `graph`, `binary tree`, `trie`, `heap (priority queue)`, `linked list`, `binary search tree`, `tree`, `queue`, `stack`, `doubly-linked list`):
- `total_attempts`, `successful_attempts`
- `recent_results` — ring buffer, size `MASTERY_WINDOW_SIZE = 20` (existing constant, `Utils.js:247`)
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

---

## 2. Mastery gates

Reuses `calculateMasteryThreshold` / `calculateMinimumAttempts` (`tag_relationships.js:317-371`) **unchanged** — no new formula was invented. They're fed:
- `problemCounts` aggregated per DS/technique from `pattern_stats.json` (summed across that node's cells), instead of per flat LC tag.
- `classification` from `tag_taxonomy.json`'s existing per-node `classification` field (already populated — `Core Concept` / `Fundamental Technique` / `Advanced Technique`), instead of the hardcoded placeholder `storeTagGraph` currently passes in before `classifyTags()` patches it.

| Gate | DS node | Technique node |
|---|---|---|
| Volume | `total_attempts ≥ minAttempts` | `total_attempts ≥ minAttempts` |
| Unique | `unique_problems ≥ ceil(minAttempts × 0.7)` | same |
| Accuracy | windowed ratio (last ≤20) `≥ masteryThreshold` | same |
| **Breadth (new)** | `techniques_touched.size ≥ max(2, ceil(0.25 × techniqueCountForThisDS))` | `ds_touched.size ≥ min(2, availableDsCount)` |

The breadth gate is new — `calculateMinimumAttempts` only covers volume and difficulty-tier coverage, nothing about which techniques/DS the attempts were spread across. It has to live alongside these functions' output (in the equivalent of `updateMasteryStatus`/`getMasteryRequirements`), not inside them.

The DS breadth gate started as `ceil(sqrt(n))`, but that scales *sublinearly* — it gave `array` (24 techniques) the weakest percentage requirement of any DS node (20.8%), the opposite of what you'd want for the single largest, most-encountered DS in the dataset. Switched to a flat 25% coverage floor instead, so the four biggest hub DS nodes (`array`/`hash table`/`matrix`/`string`) all land in the same ~25–29% band rather than the biggest one requiring the least. The technique breadth gate (`min(2, availableDsCount)`) was deliberately *not* given the same treatment — it's answering a different question (has this technique been shown to generalize beyond one DS context?) where 2 contexts is sufficient evidence of transfer regardless of how many total DS contexts a technique could theoretically appear in; requiring more just because more happen to exist doesn't test anything additional.

Demotion hysteresis matches the existing `tag_mastery.js` pattern: once mastered, an accuracy dip only un-masters if it falls more than 10 points below threshold. Volume/unique/breadth gates never regress once earned.

### Computed values (from current data)

Materialized in `data/node_mastery.json` (14 DS nodes + 26 technique nodes, includes `breadthGate` per node) — treat that file as the source of truth going forward; the tables below are a readable snapshot of the volume/unique/threshold columns only.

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
   2. **Within the same friction tier, gap-closing candidates first** (see "Gap-directed ranking" below) — a candidate that would touch a DS/technique combo not yet counted toward either of the current cell's two nodes' breadth gates outranks one that wouldn't.
   3. Within remaining ties, `totalProblems` descending — biggest pool wins ties. This encodes "master the largest groups first" and is why early movement naturally stays inside `array`/`hash table`/`string`/`matrix` (early on, breadth gates are unsatisfied on every axis, so the gap-closing tiebreak doesn't discriminate yet and this is the tiebreak that actually decides).
   4. Within remaining ties, deprioritize cells whose DS *and* technique are both already mastered (no new signal left to gain there).
3. "Stay in the active cell" is always a friction-0 option whenever unattempted problems remain in it, and takes priority over moving on when recent performance is weak (§4) — performance overrides movement rather than the algorithm blindly hopping to the next cheapest cell regardless of how the learner is doing.
4. **Start state**: begin at `array::none` — the new-DS onboarding redirect (below) applies to the very first cell exactly as it does to any later first-touch of a DS, since a brand-new learner has zero attempts on every DS including `array`. `array::counting` — the highest-adjacency, highest-population cell overall (min degree 7 among all cells, every other cell reachable within 2 hops) — becomes reachable immediately afterward, as `array`'s own highest-ranked, gap-closing first move out of `array::none`.

### Gap-directed ranking (breadth-aware tiebreak)

**Problem this fixes:** the original three-step ranking (friction, then pool size, then mastered-deprioritization) lets a big-pool, same-DS candidate keep winning long after the point where diversification was supposed to become natural. §2's breadth gates (`ds_touched`/`techniques_touched`) are tracked continuously on every attempt, independent of whether a node is fully mastered yet — but the original ranking never looked at that data until a node crossed the *entire* mastery bar, by which point a hub DS like `array` could have absorbed a long run of attempts. Good, sustained performance was more likely to deepen the same hub DS further (bigger pools keep winning) than to broaden into new DS/technique territory — the opposite of what the breadth gates are trying to measure.

**The fix:** use the breadth-gate data that's already being tracked as a ranking signal, not just a pass/fail check at full mastery. For the active cell `DS_a::Tech_b`, a candidate move is **gap-closing** if:

- it's a **technique-axis move** (same DS, new technique `Tech_c`) **and** `DS_a`'s breadth gate isn't satisfied yet (this always closes `DS_a`'s gap a little, since any new technique counts toward `techniques_touched`), **or**
- it's a **DS-axis move** (same technique, new DS `DS_d`) **and** `Tech_b`'s breadth gate isn't satisfied yet (same logic, for `ds_touched`)

Once a node's breadth gate is satisfied, moves along that axis stop being flagged as gap-closing for it — the ranking then falls through to the normal `totalProblems`/mastered tiebreaks for that axis. This makes the mechanism **self-limiting**: it nudges toward closing a small, finite requirement (2 DS contexts for a technique; a 25% technique-coverage floor for a DS) and then gets out of the way. It is not a general-purpose "keep wandering" rule, and it never fires on a node that's already satisfied its own breadth requirement.

**Bound on friction — this does not make movement more expensive.** Gap-closing is a tiebreak *within* the cheapest friction tier the algorithm was already going to consider — it never promotes a friction-4 (diagonal) move over a friction-2 option, and it never fires when every candidate is already gap-irrelevant. It only changes *which* same-cost neighbor gets picked next. A learner doing well still only ever moves one axis at a time to an adjacent cell; the difference is that once one axis's breadth requirement is already met, the algorithm stops re-rewarding more depth on that same axis and instead picks the cheapest neighbor that still owes coverage on the other axis. Concretely: it converts "the biggest pool always wins" into "the biggest pool wins among moves that still teach the algorithm something new about this learner's breadth" — same movement cost, better-targeted destination.

**Scope — local, not a global planner.** The gap check only evaluates the *active* cell's own two nodes against its *adjacent* candidates — it does not scan the whole 164-cell graph for the most under-covered node anywhere in the taxonomy. This is a natural fit, not a limitation: movement is adjacency-only everywhere else in this design (§3.1), so a gap-directed signal that only ever asks "which of my current neighbors still owes me something" is the local analogue of the global property (organic breadth coverage) the design already wanted.

**Concurrency (§4) uses the same rule.** When promoting a second concurrent cell, the secondary candidate is picked with the same gap check against the primary cell's two nodes — prefer a secondary whose DS isn't yet in the primary technique's `ds_touched` (or vice versa) — rather than a separate ad hoc "diversify DS on promotion" rule. One mechanism, two call sites.

**Learning-science grounding.** This follows the variability-of-practice / contextual-interference literature (Battig; Schmidt's schema theory): a technique rehearsed in only one structural context risks a context-bound trick rather than a transferable skill, and deliberately routing practice through additional distinct contexts once the first is comfortable is what strengthens the generalized schema. It's the same "desirable difficulty" logic §5's probe-and-retry difficulty stepping already relies on (Bjork), applied to context-switching instead of problem difficulty — productive as long as it stays bounded and self-terminating, which the self-limiting property above ensures.

**Backstop, not primary mechanism.** An attempt-windowed stagnation escape hatch (distinct DS count over the last ~20-30 attempts stays low despite strong windowed accuracy) remains worth keeping as a defensive fallback for the edge case where every gap-closing candidate happens to be otherwise deprioritized (e.g., already exhausted) — but with gap-directed ranking in place as the primary mechanism, this should rarely need to trigger.

### New-DS onboarding redirect (direct-cell entry point)

**Decided in the 2026-07-14 ground-truth session** (decisions #6/#7 on `ds::none` / `none::technique` cells): a `DS::none` cell — a problem solved by the data structure's native operation alone, no technique layered on top — is the purest non-diagonal move available for building fluency with a DS in isolation, and should be visited before any of that DS's technique-paired cells the first time a learner meets that DS. This section turns that stated intent into an actual selection rule.

**The rule:** whenever the ranking in §3.2 would move the learner to a cell `D::T` where DS node `D` has `total_attempts == 0`, and a populated `D::none` cell exists in `pattern_stats.json`, redirect the destination to `D::none` instead. `D::T` remains reachable immediately afterward with no extra mechanism needed — gap-directed ranking (above) already treats *any* technique-axis move out of a freshly-onboarded DS as gap-closing, since `D`'s `techniques_touched` breadth gate is necessarily unsatisfied right after a first attempt. Only the entry needed a new rule; the exit already falls out of the existing ranking.

**Symmetric for techniques:** a technique node `T` with `total_attempts == 0` and a populated `none::T` cell gets the same redirect before any of `T`'s DS-paired cells, for the same reason on the opposite axis.

**Not universal — only where the data supports it.** Not every DS has a `::none` cell to redirect to: `graph` has none in the current corpus (a graph is never operated on without *some* traversal/algorithm technique layered on), so a first-touch move to any `graph::*` cell proceeds unmodified. Same for 8 of the 26 technique nodes, which have no `none::` instance either. The redirect is conditional on `D::none` (or `none::T`) actually being a populated cell, never assumed to exist.

**Amends §1's "tops out" trigger for direct cells.** §1 defines topping out as "mastery gates on its DS *and* technique node are both already satisfied" — a `D::none` cell has no technique node in play at all, so this reduces to the one applicable node's gate alone: `D::none` tops out (forcing the onward move above) once `D`'s own mastery gates are satisfied, full stop, rather than waiting on a second node that doesn't exist for this cell.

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
