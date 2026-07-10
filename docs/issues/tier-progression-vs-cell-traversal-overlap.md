# Open question: tier progression vs. cell-based traversal overlap

## Summary

The app now has two systems that both answer some version of "what should the user be working on":

1. **Tier progression** (`tagServices.js`: `getCurrentTier`/`getCurrentLearningState`) — groups tags into tiers (Core Concept → Fundamental Technique → Advanced Technique, sourced from `tag_relationships`'s `by_classification` index), tracks which tags in the current tier are mastered, and produces `focusTags`/`allTagsInCurrentTier`. Already partially adapted to node-mastery (tier math is scoped to `getAllNodeIds()`, `mastered` reads the node-mastery flag from `tag_mastery`), so it's a hybrid, not pure legacy.
2. **Cell-based traversal** (`cellSelection.js`) — tracks which specific DS×technique cell(s) are active, using friction/adjacency to decide moves, independent of "tiers."

These aren't redundant in the trivial sense (one function nobody calls) — `TagService.getCurrentLearningState`/`getCurrentTier`/`FocusCoordinationService.getFocusDecision` are referenced across ~14 files: dashboard display (`dashboardService.js`, `dashboardCoreHelpers.js`, focus-areas settings), session creation and adaptive logic (`sessions.js`, `sessionsAdaptive.js`, `sessionService.js`), and `attemptsService.js`. This is a core, load-bearing system, unlike `pattern_ladders` (see `docs/issues/dead-tag-ladder-selection-code.md`), which had shrunk to one real remaining consumer.

## What's genuinely unclear

- Does the dashboard still need a "tier"/"focus tags" concept once cell-based traversal exists, or should the dashboard surface active-cell state instead (or both, for different purposes)?
- Is `focusTags`/`allTagsInCurrentTier` (tier progression's output) still meaningfully consumed anywhere now that `fetchAdditionalProblems` no longer uses tag-based selection? Or is it now feeding dashboard/session-adaptive code that's *also* due for reconsideration?
- If tier progression is kept, should it be re-derived from cell/node state instead of `tag_relationships`'s classification data, to avoid two independent sources of truth for "what's the user working on"?

## Why not resolved yet

Untangling this touches session creation and dashboard code directly — real design work with a large blast radius, not a side effect of wiring cell-based selection into problem selection. Deliberately deferred; needs its own scoping pass before any code changes.

## Decision (2026-07-10)

For the grid UI redesign: **active-cell state (DS×technique) is the primary surface**, tier progression is secondary/supplementary display only. Rationale: now that cell-based traversal drives actual problem selection, a tier-progression "advance tier" signal carries less decision-relevant information than it did when tier/ladder selection was live — it's still worth showing (e.g. as a badge or side panel), but the grid/active-cell view is what the learner should read to know "what am I working on and why."

Still open, not resolved by this decision:
- Whether `focusTags`/`allTagsInCurrentTier` should be re-derived from cell/node state instead of `tag_relationships` classification data (two sources of truth question).
- Whether session-adaptive code (`sessions.js`, `sessionsAdaptive.js`) that currently consumes tier state should also shift toward cell state, or is fine staying tier-based since it's a different concern (session assembly vs. dashboard display).
