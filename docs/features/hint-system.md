# Hint System

Progressive, per-problem hints built from each problem's own verified solution. Hints are recorded but never scored.

## The ladder

While solving, the hint button reveals one **rung** at a time, built from the problem's optimal solution (`solutions[0]` in the bundled classification). Rungs unlock in order, so the cheapest cue comes first and the spoiler last:

| Rung | Source | Example (Longest Substring Without Repeating Characters) |
|------|--------|-----------------------------------------------------------|
| 1 · Structure | `ds[]` | "Built on hash table and string." |
| 2 · Technique | `techniques[]` | "Applies sliding window." |
| 3 · Target complexity | `time` / `space` | "There is a O(n) time, O(min(n, m)) space solution." |
| 4 · Approach | `rationale` | The full explanation of the optimal approach |

Rungs drop out when the data is not there (Two Sum has no technique, so it has three rungs) and the rest are renumbered, so "2 of 3" always means the same thing. Rung 3 is the useful place to stop: it says the nested-loop solution is not the answer without saying what is.

**Fallback.** A problem outside the classified corpus has no chain. The ladder then falls back to one recognition cue per node that the page's own tags resolve to (`source: 'primer'`). These claim nothing about the actual solution.

The ladder is built by `getHintLadder` in `src/shared/constants/solutionChain.js` and shown by `content/components/strategy/FloatingHintButton.jsx`.

## Where hints appear

| Surface | Component | Shows |
|---|---|---|
| Before solving | `content/components/problem/TagStrategyGrid.jsx` ("Concepts") | Node primers: a recognition cue and a how-to strategy for each concept the page's tags resolve to. Not the problem's own chain |
| While solving | `FloatingHintButton.jsx` | The rung ladder |
| Before and after solving | `content/components/problem/SolutionApproaches.jsx` | The optimal approach and every recorded alternative, each with its complexity trade-off |

`SolutionApproaches` is gated by mode, not hidden:

- The collapsed pills, which show the role and complexity, are free.
- Opening a pill shows its nodes and rationale. Before the problem is solved, that spends from the reveal budget and records a hint at full ladder depth. Re-opening a pill you already paid for is free.
- After solving, everything is free and unrecorded, outside interview modes.

Many problems have a genuinely different alternative: Trapping Rain Water has three (two pointers, DP with prefix sums, monotonic stack).

## Interview modes restrict reveals

Hint use never lowers mastery credit, so standard mode shows everything freely. The restriction lives in interview modes, which are the test of what transferred (`INTERVIEW_CONFIGS` in `interviewService.js`):

| Mode | Hint ladder | Primers and approach reveals |
|---|---|---|
| `standard` | unlimited | unlimited |
| `interview-like` | 2 rungs | 2 in total |
| `full-interview` | none | none |

The two pre-solve surfaces, primers and approach pills, draw on **one** shared allowance per problem (`content/components/problem/revealBudget.js`). The ladder has its own count (`floatingHintHelpers.js`). If the session's interview config fails to reach the content script, the limits fall back to the mode's defaults, never to unlimited. The reasoning is in the [traversal spec](../traversal-algorithm-spec.md) under "Pre-solve reveals are gated by interview mode, not hidden".

## Data

- **Per-problem chain:** `src/shared/constants/standard_problems_classified.json`, `solutions[]`, read through `masteryNodes.js` and `solutionChain.js`. `rank` is not unique (Number of Islands has two `rank: 1` entries, DFS and BFS), so array order decides which solution is optimal.
- **Node primers:** `src/shared/constants/strategy_data.json`, read through `nodePrimers.js`. One entry per registered mastery node, each with an `overview`, a `strategy` and a hand-written `trigger`, which is the recognition cue and sits behind a toggle in the card.

To regenerate the primers:

```bash
node scripts/generate_strategy_data.js
```

Run it from the repo root. All prose is written by hand inside the generator. Regenerating makes the file cover exactly the registered mastery nodes, and it fails loudly if a node has no content.

Nothing on any hint surface is computed from corpus statistics. The ladder's cost rung gives the real time and space of *this* problem when it is useful, which a node-wide average would only duplicate.

## Recording

Each reveal is saved as a `hint_interactions` record by `HintInteractionService.saveHintInteraction`. Besides the usual fields (problem, session, hint type, action, timestamp), it stores:

- `rung_level`, `rung_total` and `ladder_source` for ladder reveals.
- `cell`, `primary_ds`, `primary_technique` and `chain_nodes`, filled in by `attributeHintToCell` (`shared/services/hints/hintAttribution.js`) from the bundled classification, with no database read. Problems outside the corpus, or classified only as a fallback, attribute to nothing.

The hint analytics then report reliance per cell (`calculateCellHintReliance`: how many hints, and how deep down the ladder) and per node (`calculateNodeHintReliance`). Depth is the signal worth having: a structure rung is a nudge, while reaching the approach rung is being handed the answer.

**Recorded, not scored.** Being told "reach for a hash table" is the cell system delivering the association it exists to teach, so it does not weaken mastery credit. Storing the rung keeps "solved cold" distinguishable from "solved after a cue".

---

**Related:** [Traversal algorithm spec](../traversal-algorithm-spec.md) · [Adaptive sessions](adaptive-sessions.md#interview-modes) · [Database schema](../architecture/database-schema.md)
