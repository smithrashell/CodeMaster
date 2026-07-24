import { getActiveCells, rankAdjacentCells, buildCellDecisionHelpers } from "./cellSelection.js";
import { getCellProgress, DIFFICULTY_ORDER, availableDifficulties, normalizeMaxDifficulty } from "./cell_progress.js";
import { getCellProblemCounts, getAdjacentCells } from "../../constants/cellStats.js";
import { getAllTagMastery } from "./tag_mastery.js";
import { getProblemChain } from "../../constants/masteryNodes.js";
import logger from "../../utils/logging/logger.js";

/**
 * cellProblemSelection — translates the cell-selection engine's decisions
 * (cellSelection.js: which cell(s) are active) into real, servable
 * standard_problems records. This is the missing link between "you should
 * be working on array::two pointers at Medium" and an actual LeetCode
 * problem to hand the user.
 *
 * When an active cell can't fill its share, the fallback stays entirely
 * within the DS×Technique model: it walks that cell's rankAdjacentCells
 * neighbors (same friction/population/unmastered-preference ranking the
 * traversal algorithm itself uses) pulling more problems from each until
 * the quota is met or candidates run out. No tag/ladder pipeline, no random
 * selection — if the active cell and its whole neighborhood are genuinely
 * out of servable problems, this returns fewer than requested.
 */

// Primary/expansion share split, ceil(0.6) -- same ratio the now-removed
// tag-based selection used to use (see docs/issues/dead-tag-ladder-selection-code.md).
const PRIMARY_CELL_SHARE = 0.6;

/**
 * Selects real, unattempted standard_problems from the currently active
 * cell(s), falling back to adjacent cells (never outside the DS×Technique
 * model) when an active cell can't fill its share.
 * @param {number} count - total new problems wanted this session
 * @param {Object[]} availableProblems - standard_problems already filtered for attempted-exclusion (loadAvailableProblemsForSelection's availableProblems, NOT difficulty-capped -- that's applied per-cell below)
 * @param {string} [settingsMaxDifficulty] - settings.maxDifficulty, the hard ceiling from the Goals/Progress page
 * @param {string} [newProblemDifficultyCap] - the adaptive new-problem circuit breaker cap (sessionsEscapeHatch.js), composed as a second ceiling alongside settingsMaxDifficulty -- never applied as a pool pre-filter, so a cell's own computed target difficulty is always evaluated against the real pool first
 * @returns {Promise<Object[]>} selected standard_problems records, length <= count
 */
export async function selectProblemsFromActiveCells(count, availableProblems, settingsMaxDifficulty, newProblemDifficultyCap) {
  if (count <= 0) return [];

  const activeCells = await getActiveCells();
  if (!activeCells || activeCells.length === 0) return [];

  const { isCellMastered, getNodeCloseness, isChainReady } = await buildCellRankingHelpers();
  const selectionContext = {
    availableProblems,
    settingsMaxDifficulty,
    newProblemDifficultyCap,
    isCellMastered,
    getNodeCloseness,
    isChainReady,
  };
  const shares = splitCountAcrossCells(count, activeCells.length);
  const selected = [];
  const usedIds = new Set();

  for (let i = 0; i < activeCells.length; i++) {
    const cellPicks = await selectProblemsForCellWithFallback(activeCells[i].cell, shares[i], usedIds, selectionContext);
    cellPicks.forEach((p) => usedIds.add(p.id));
    selected.push(...cellPicks);
  }

  logger.info(
    `Cell-based selection: ${selected.length}/${count} from active cells (${activeCells.map((c) => c.cell).join(", ")})`
  );

  return selected;
}

/**
 * Fetches real mastery records once and derives the candidate-ranking
 * closures (isCellMastered, getNodeCloseness, isChainReady) rankAdjacentCells
 * and the per-cell problem picker need -- shared by every caller in this
 * file so the "same ranking the traversal algorithm itself uses" claim in
 * this module's docstring stays true, including the mastery-closeness
 * tiebreak (docs/traversal-algorithm-spec.md §3), not just the
 * friction/pool-size/mastered parts.
 * @returns {Promise<{isCellMastered:(cellId:string)=>boolean, getNodeCloseness:(nodeId:string)=>number, isChainReady:(problem:Object)=>boolean}>}
 */
async function buildCellRankingHelpers() {
  const masteryRecords = await getAllTagMastery();
  const { isCellMastered, getNodeCloseness } = buildCellDecisionHelpers([], masteryRecords);
  const isChainReady = buildChainReadinessCheck(masteryRecords);
  return { isCellMastered, getNodeCloseness, isChainReady };
}

/**
 * A compound problem's full solution chain (getProblemChain -- every
 * ds/technique it actually exercises, not just the cell's primary pair) is
 * "ready" once every node in it has at least one real attempt somewhere.
 * Not a mastery bar -- just rules out serving a problem whose optimal
 * solution leans on a node the learner has never touched at all (e.g.
 * Permutations II, array::sorting, chains [array, hash table]::[sorting,
 * backtracking] -- shouldn't be someone's first-ever exposure to
 * backtracking). A problem with no real chain data (getProblemChain returns
 * null, or its chain is empty) is always ready -- nothing extra to be
 * unready about.
 * @param {Object[]} masteryRecords - getAllTagMastery() output
 * @returns {(problem:Object) => boolean}
 */
export function buildChainReadinessCheck(masteryRecords) {
  const attemptedNodeIds = new Set(
    masteryRecords.filter((m) => (m.total_attempts ?? 0) > 0).map((m) => m.tag)
  );
  return (problem) => {
    const chain = getProblemChain(problem);
    if (!chain) return true;
    return [...chain.ds, ...chain.techniques].every((id) => attemptedNodeIds.has(id));
  };
}

/**
 * Picks up to `count` real problems for one active cell, falling back to
 * its ranked adjacent cells (docs/traversal-algorithm-spec.md §3 ranking:
 * friction ascending, mastery-closeness descending, population descending,
 * unmastered preferred) if the cell itself can't fill the share. Never
 * reaches outside the cell graph.
 */
async function selectProblemsForCellWithFallback(cellId, count, usedIds, selectionContext) {
  const { availableProblems, settingsMaxDifficulty, newProblemDifficultyCap, isCellMastered, getNodeCloseness, isChainReady } = selectionContext;
  const difficultyCeilings = { settingsMaxDifficulty, newProblemDifficultyCap };
  const picks = await selectProblemsForCell(cellId, count, availableProblems, usedIds, difficultyCeilings, isChainReady);
  if (picks.length >= count) return picks;

  const localUsedIds = new Set([...usedIds, ...picks.map((p) => p.id)]);
  const candidates = rankAdjacentCells(cellId, isCellMastered, getNodeCloseness);

  for (const candidate of candidates) {
    if (picks.length >= count) break;
    const morePicks = await selectProblemsForCell(
      candidate.cell, count - picks.length, availableProblems, localUsedIds, difficultyCeilings, isChainReady
    );
    morePicks.forEach((p) => localUsedIds.add(p.id));
    picks.push(...morePicks);
  }

  return picks;
}

function splitCountAcrossCells(count, numActiveCells) {
  if (numActiveCells <= 1) return [count];
  const primaryCount = Math.ceil(count * PRIMARY_CELL_SHARE);
  return [primaryCount, count - primaryCount];
}

/**
 * Picks up to `count` real problems from a single cell: current_difficulty
 * first, then other difficulties within the SAME cell (staying in-cell
 * beats leaving it — the spec's friction-0 "stay" preference), never above
 * the more restrictive of settings.maxDifficulty and the adaptive
 * new-problem circuit breaker cap. Returns [] if the cell's real pool has
 * nothing left at any allowed difficulty.
 *
 * Within each difficulty tier, chain-ready problems (isChainReady -- every
 * ds/technique the problem's real solution touches has at least one real
 * attempt somewhere) are preferred over chain-cold ones -- a SOFT
 * preference, not a hard filter: a chain-cold compound problem can still
 * surface if it's genuinely the only thing left at that difficulty, same
 * "never a hard block with no escape hatch" house style as
 * rankAdjacentCells' own tiebreak chain.
 */
async function selectProblemsForCell(cellId, count, availableProblems, usedIds, difficultyCeilings, isChainReady = () => true) {
  if (count <= 0) return [];

  const cellPool = availableProblems
    .filter((p) => p.cell === cellId && !usedIds.has(p.id))
    .sort((a, b) => Number(isChainReady(b)) - Number(isChainReady(a)));
  if (cellPool.length === 0) return [];

  const { settingsMaxDifficulty, newProblemDifficultyCap } = difficultyCeilings;
  const targetDifficulty = await getCellTargetDifficulty(cellId);
  const ceilingIdx = Math.min(
    DIFFICULTY_ORDER.indexOf(normalizeMaxDifficulty(settingsMaxDifficulty)),
    DIFFICULTY_ORDER.indexOf(normalizeMaxDifficulty(newProblemDifficultyCap))
  );

  const orderedDifficulties = [targetDifficulty, ...DIFFICULTY_ORDER.filter((d) => d !== targetDifficulty)]
    .filter((d) => DIFFICULTY_ORDER.indexOf(d) <= ceilingIdx);

  const picks = [];
  for (const difficulty of orderedDifficulties) {
    if (picks.length >= count) break;
    for (const problem of cellPool) {
      if (picks.length >= count) break;
      const problemDifficulty = (problem.difficulty || "Medium").toLowerCase();
      if (problemDifficulty !== difficulty) continue;
      if (picks.some((p) => p.id === problem.id)) continue;
      picks.push(problem);
    }
  }

  return picks;
}

/**
 * Selects up to `count` replacement problems at a specific, caller-chosen
 * difficulty, sourced from the given cells and (if a cell can't fill its
 * share) their ranked adjacent cells -- never outside the DS×Technique
 * model. Used by the session-safety guardrail rebalance
 * (problemServiceSession.js's rebalanceSessionForPoorPerformance) so a
 * poor-performance Hard-problem swap for a cell-sourced new problem stays
 * inside the cell graph instead of falling back to tag/ladder scoring.
 *
 * Unlike selectProblemsForCell (which targets a cell's OWN current_difficulty),
 * this targets an explicit difficulty the caller supplies, since the guardrail
 * already decided what difficulty the replacement should be.
 * @param {string[]} cellIds - cells the removed problems came from (deduped internally)
 * @param {number} count - total replacements wanted
 * @param {string} difficulty - target difficulty, e.g. "Medium" (case-insensitive)
 * @param {Object[]} availableProblems - standard_problems already filtered for attempted-exclusion
 * @param {Set} excludeIds - ids already used elsewhere in the session/rebalance
 * @returns {Promise<Object[]>} selected standard_problems records, length <= count
 */
export async function selectReplacementProblemsForCells(cellIds, count, difficulty, availableProblems, excludeIds) {
  if (count <= 0 || !cellIds || cellIds.length === 0) return [];

  const { isCellMastered, getNodeCloseness, isChainReady } = await buildCellRankingHelpers();
  const usedIds = new Set(excludeIds);
  const picks = [];
  const uniqueCellIds = [...new Set(cellIds)];

  for (const cellId of uniqueCellIds) {
    if (picks.length >= count) break;
    const cellPicks = pickFromCellAtDifficulty(cellId, count - picks.length, availableProblems, usedIds, difficulty, isChainReady);
    cellPicks.forEach((p) => usedIds.add(p.id));
    picks.push(...cellPicks);
  }

  for (const cellId of uniqueCellIds) {
    if (picks.length >= count) break;
    const candidates = rankAdjacentCells(cellId, isCellMastered, getNodeCloseness);
    for (const candidate of candidates) {
      if (picks.length >= count) break;
      const morePicks = pickFromCellAtDifficulty(candidate.cell, count - picks.length, availableProblems, usedIds, difficulty, isChainReady);
      morePicks.forEach((p) => usedIds.add(p.id));
      picks.push(...morePicks);
    }
  }

  return picks;
}

// Same soft chain-readiness preference as selectProblemsForCell above, applied
// to guardrail-rebalance replacements too -- a rebalance swap shouldn't
// reintroduce a chain-cold compound problem the primary selection path would
// have deprioritized.
function pickFromCellAtDifficulty(cellId, count, availableProblems, usedIds, difficulty, isChainReady = () => true) {
  if (count <= 0) return [];
  const targetDifficulty = (difficulty || "Medium").toLowerCase();
  return availableProblems
    .filter((p) => p.cell === cellId && !usedIds.has(p.id) && (p.difficulty || "Medium").toLowerCase() === targetDifficulty)
    .sort((a, b) => Number(isChainReady(b)) - Number(isChainReady(a)))
    .slice(0, count);
}

/**
 * Ranks review-eligible problems by proximity to the currently active
 * cell(s) -- same cell first, then adjacent cells, then everything else --
 * as a STABLE tiebreak only. This never reorders across genuinely different
 * review urgency; callers must only use it on problems that are already
 * equally eligible (e.g. all "due today"), since it decides which of those
 * equally-due problems get picked when there are more than fit in the
 * session, never whether or when a review happens. See
 * docs/issues/escape-hatch-metadata-and-session-safety.md for why review
 * *timing* must stay untouched.
 * @param {Object[]} problems - review-eligible problems, each carrying a `cell` field when known
 * @returns {Promise<Object[]>} same problems, stably re-ordered by cell affinity
 */
export async function rankReviewsByActiveCellAffinity(problems) {
  if (!problems || problems.length === 0) return problems;

  const activeCells = await getActiveCells();
  if (!activeCells || activeCells.length === 0) return problems;

  const activeCellIds = new Set(activeCells.map((c) => c.cell));
  const adjacentCellIds = new Set();
  activeCellIds.forEach((cellId) => {
    getAdjacentCells(cellId).forEach((neighbor) => adjacentCellIds.add(neighbor.cell));
  });

  const affinityScore = (problem) => {
    if (!problem.cell) return 2;
    if (activeCellIds.has(problem.cell)) return 0;
    if (adjacentCellIds.has(problem.cell)) return 1;
    return 2;
  };

  return problems
    .map((problem, index) => ({ problem, index, score: affinityScore(problem) }))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.problem);
}

/**
 * A cell's target difficulty is its cell_progress.current_difficulty if
 * it's already been visited; a never-visited cell (no record yet) targets
 * the lowest difficulty it actually has problems for — same rule
 * initializeCellProgress applies on first real credit.
 */
async function getCellTargetDifficulty(cellId) {
  const cellProgress = await getCellProgress(cellId);
  if (cellProgress?.current_difficulty) return cellProgress.current_difficulty;

  const problemCounts = getCellProblemCounts(cellId);
  return availableDifficulties(problemCounts)[0] || "easy";
}
