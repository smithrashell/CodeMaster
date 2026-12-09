# 💡 Hint System

**Status:** ✅ Chain-derived (rewritten 2026-09-02)

Progressive, per-problem strategy hints derived from each problem's verified solution chain.

## Overview

Hints escalate along a **ladder** built from the problem's own optimal solution. Rungs unlock in order, so the cheapest hint comes first and the spoiler comes last:

| Rung | Source (`solutions[0]`) | Example — Longest Substring Without Repeating Characters |
|------|-------------------------|----------------------------------------------------------|
| 1 · Structure | `ds[]` | "Built on hash table and string." |
| 2 · Technique | `techniques[]` | "Applies sliding window." |
| 3 · Target complexity | `time` / `space` | "There is a O(n) time, O(min(n, m)) space solution." |
| 4 · Approach | `rationale` | Full explanation of the optimal approach |

Rungs collapse when the data isn't there (Two Sum has no technique, so it's a 3-rung ladder) and levels are renumbered contiguously, so "2 of 3" always means the same thing.

**Rung 3 is the useful one to stop at:** it says a nested-loop solution isn't the answer without saying what is.

## Why it replaced the tag-based system

The previous system stitched hints from per-tag text plus a `strategies[].when` table of cross-tag tips. Measured against the 204 live DS×Technique cells, that table had:

- a real tip for **58** cells
- generic filler for **22** ("Apply hash table with counting to combine their complementary strengths")
- nothing at all for **110**

...with the filler landing on the highest-traffic cells (`array::sliding window`, `hash table::counting`, `binary tree::depth-first search`). Every problem, meanwhile, already carried a hand-written per-problem `rationale`, complexity, and node chain.

## Surfaces

| Surface | Component | Shows |
|---------|-----------|-------|
| Pre-problem | `components/problem/TagStrategyGrid.jsx` | Node primers only — never the problem's chain, which would be the answer |
| In-problem | `components/strategy/FloatingHintButton.jsx` | The rung ladder |
| Post-solve | `components/problem/SolutionApproaches.jsx` | Optimal + alternative approaches, gated on a successful attempt |

750 of the 2,986 classified problems carry a genuinely different alternative approach (Trapping Rain Water has three: two pointers, DP + prefix sum, monotonic stack).

## Data

**Per-problem chain:** `shared/constants/standard_problems_classified.json` → `solutions[]`, read via `shared/constants/solutionChain.js`.

> `rank` is **not unique** — Number of Islands has two `rank: 1` entries (DFS and BFS). Array order, not `rank`, decides which solution is optimal.

**Node primers:** `shared/constants/strategy_data.json` (42 nodes), read via `shared/constants/nodePrimers.js`. Each entry carries `overview`, `strategy`, and a hand-written `trigger` — the recognition cue, collapsed behind a toggle in the card so the primer stays scannable.

Regenerate with:

```bash
node scripts/generate_strategy_data.js
```

All prose is hand-authored inside the generator and is never invented; regenerating exists to guarantee the file covers exactly the registered mastery nodes, failing loudly if one has no content.

Nothing on any hint surface is derived from corpus statistics. An earlier version of this file carried a per-node `complexity_profile` averaged over rank-1 solution times; it was cut because the ladder's cost rung already gives the learner *this* problem's real time and space at the moment it's useful, which a node-wide average only duplicates, earlier and less accurately.

**Fallback:** problems outside the classified corpus have no chain, so the ladder falls back to tag-resolved node cues (`source: 'primer'`), which claim nothing about the actual solution.

## Telemetry

`hint_interactions` records `rung_level`, `rung_total`, and `ladder_source` per reveal.

**This is recorded, not scored.** Being told "reach for a hash table" is the cell system delivering the association it exists to teach, so it must not weaken mastery credit. Storing the rung keeps "solved cold" distinguishable from "solved after a cue" if that ever becomes worth surfacing.

## Not yet updated

`interviewService.js` still counts hint reveals as flat "hints used" and has not been revisited since the node mastery system landed. Capping *rungs* rather than cards would make its limits meaningful, but that belongs with a deliberate interview-mode pass.

---

**Related Documentation:**
- [Traversal Algorithm Spec](../traversal-algorithm-spec.md)
- [Database API](../api/database-api.md)

**Last Updated:** 2026-09-02
