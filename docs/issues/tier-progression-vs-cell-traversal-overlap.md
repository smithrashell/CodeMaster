# Open question: tier progression vs. cell-based traversal overlap

> **Resolved 2026-07-24. Historical record.** Tier progression and the `tag_taxonomy` store were deleted (migration v54). The dashboard and the focus logic use the cell and node model only. The text below is the original question and the decisions along the way.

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

## Decision (2026-07-11): dashboard-display side fully resolved — cell/node replaces tier/tag everywhere it was shown

User directive: the cell/node system should fully replace tier/tag mastery as what the *dashboard displays* — extending the same call already made for the Settings grid (2026-07-10 decision above) to the rest of the app. Explicitly scoped to display only, not to `TagService`/`tag_mastery`/`FocusCoordinationService` themselves, which remain load-bearing for session assembly per the "why not resolved yet" section above — that data-model question is still open.

Converted, in order:
- **Overview page** — `FocusAreasDisplay.jsx` (flat-tag focus areas + graduation status) replaced by `ActiveCellsOverviewCard.jsx` (active-cell state via `cellTraversalService.js`).
- **Strategy → Tag Mastery page → renamed Node Mastery** — tier tabs/pie charts/per-tag table (`MasteryDashboard.jsx`) replaced by a DS/Technique-node grid of `NodeGatesPanel` cards (all 40 nodes' 4-gate breakdown).
- **Strategy → Learning Path page** — tier kanban (`LearningPathVisualization.jsx` + `useLearningPathData.js`) replaced by the same `CellGrid` + path overlay + active-cell/up-next composition the Settings grid uses, extracted into a shared `CellTraversalExplorer.jsx` (`app/components/cells/`) so neither page duplicates the ~150 lines of grid/selection logic.
- **Progress → Goals page** — "Focus Priorities"/"Active Session Focus" cards (flat-tag `learningPlan.focus.*`) replaced by an active-cell display. This also required removing `goals.jsx`'s `focusPriorities` state/ref round-trip entirely: it previously re-derived `settings.focusAreas` from `appState.learningPlan.focus.*` and wrote it back into `saveSettings()`'s payload on every unrelated save (cadence/guardrail changes) — once the tag-based `focus.*` fields were removed from `generateGoalsData`, that round-trip would have silently overwritten `settings.focusAreas` with a hardcoded fallback array on the next debounced save. Fixed by simply not touching `focusAreas` in the settings patch at all (the existing `...currentSettings` spread already preserves it) rather than trying to keep the round-trip alive with cell data.

Not converted, found mid-pass and deliberately left alone (real dashboard code, not identified in the original 4-surface scoping, and each has its own decision the user hasn't made yet):
- **Progress → Learning Progress page** (`/progress/learning-progress`, distinct from Strategy → Learning Path) — `LearningStateDetails.jsx` still shows a "Current Tier" badge sourced from `learningState.currentTier` (`TagService.getCurrentLearningState()`, via `dashboardCoreHelpers.js`'s `fetchDashboardData()`). This is why `generateMasteryData`/the `learningState` fetch in the shared `getDashboardStatistics()` pipeline could **not** be removed in this pass, unlike `getTagMasteryData` (which had zero remaining consumers after the Node Mastery page conversion and was deleted along with its handler/mock plumbing).
- `dashboardHandlers.js`'s `getGoalsData` handler still calls `FocusCoordinationService.getFocusDecision()` and builds `focusAreas`/`userFocusAreas`/`systemFocusTags`/`focusDecision` to pass into `getGoalsData` — now dead computation since `generateGoalsData` no longer reads any of it, but left in place rather than chased further in this pass.

## Resolved (2026-07-24): the "not converted" items above are done too

Both loose ends from the 2026-07-11 decision were cleared by the tag_taxonomy/tier removal: `LearningStateDetails.jsx` no longer shows a "Current Tier" badge (`currentTier`/`getTagMasteryData` are gone from the codebase entirely, outside dead references in `mockDataService.js`), and `dashboardHandlers.js`'s `getGoalsData` no longer calls `FocusCoordinationService.getFocusDecision()` at all.

The underlying data-model question this doc opened with is also settled, not just the display side: `tag_relationships`/`tag_taxonomy` was deleted outright (migration v54), and `TagService.getCurrentTier()`/`getCurrentLearningState()` — still called by `dashboardCoreHelpers.js` and still load-bearing — no longer do tier math internally. They now rank focus areas by mastery-closeness over the bundled node pool (`tagServicesHelpers.js`'s `calculateMasteryCloseness`), the same DS×Technique vocabulary the cell system uses. The function names are the only thing "tier" left behind. `FocusCoordinationService` itself is down to one reference (`sessionLimits.js`) from the ~14 files cited above.
