import { getActiveCells, rankAdjacentCells, buildCellDecisionHelpers } from "./cellSelection.js";
import { getCellProgress, DIFFICULTY_ORDER, availableDifficulties, normalizeMaxDifficulty } from "./cell_progress.js";
import { getCellProblemCounts, getAdjacentCells, getTechniquePrerequisites } from "../../constants/cellStats.js";
import { BOX_INTERVALS } from "../../utils/leitner/leitnerHelpers.js";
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
    // Tag with the ACTIVE cell this pick was allocated to -- deliberately not
    // p.cell, which differs whenever selectProblemsForCellWithFallback borrows
    // from an adjacent cell to fill a share. Callers that over-fetch and then
    // re-rank need the allocation, not the classification, to keep this
    // split intact (see selectNewProblems' takeAcrossCells).
    selected.push(...cellPicks.map((p) => ({ ...p, _sourceCell: activeCells[i].cell })));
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
 * "ready" once every node in it has at least one real attempt somewhere,
 * AND every prerequisite of those nodes does too.
 *
 * Not a mastery bar -- just rules out serving a problem whose optimal
 * solution leans on a node the learner has never touched at all (e.g.
 * Permutations II, array::sorting, chains [array, hash table]::[sorting,
 * backtracking] -- shouldn't be someone's first-ever exposure to
 * backtracking). A problem with no real chain data (getProblemChain returns
 * null, or its chain is empty) is always ready -- nothing extra to be
 * unready about.
 *
 * The prerequisite half exists because this check operates one level too
 * shallow on its own: it would happily serve a sliding-window problem to
 * someone who has touched `sliding window` once but never met `two pointers`.
 * 35% of problems chain a technique beyond their own cell, so readiness
 * genuinely varies WITHIN a cell -- which is why this belongs here and not
 * only in rankAdjacentCells, where the cell's primary technique makes it a
 * constant across every problem in the cell.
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
    const nodes = [...chain.ds, ...chain.techniques];
    if (!nodes.every((id) => attemptedNodeIds.has(id))) return false;
    return chain.techniques.every((technique) =>
      getTechniquePrerequisites(technique).every((prereq) => attemptedNodeIds.has(prereq))
    );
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

/**
 * Splits a problem count across the active cells, weighted toward the primary.
 * Exported so a caller that over-fetches and re-ranks can reproduce the same
 * allocation when it narrows back down -- otherwise ranking silently discards
 * the split.
 * @param {number} count
 * @param {number} numActiveCells
 * @returns {number[]}
 */
export function splitCountAcrossCells(count, numActiveCells) {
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

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// A review that has slipped a full interval past its due date is treated as
// urgent and ranked ahead of merely-due ones regardless of cell affinity.
const URGENT_INTERVALS_OVERDUE = 1;

// Affinity tiers, finest first. Primary and secondary are separated (they used
// to share one bucket) so the primary thread's reviews win the limited slots
// when both active cells have candidates.
const AFFINITY_PRIMARY = 0;
const AFFINITY_SECONDARY = 1;
const AFFINITY_ADJACENT = 2;
const AFFINITY_OTHER = 3;

/**
 * The interval this review was actually scheduled with, in days: the gap
 * between the attempt that scheduled it and the date it came due.
 *
 * Derived from the record's own dates rather than re-deriving it from a box
 * table, because no table can reproduce it -- `calculateNextReviewDate`
 * (leitnerHelpers.js) computes `BOX_INTERVALS[box] * (stability / 2)`, so the
 * same box level yields wildly different intervals depending on the problem's
 * stability, and the two Leitner modules disagree about the table AND the
 * indexing anyway. Subtracting the dates sidesteps all of it and stays correct
 * if the scheduler is ever retuned.
 */
function scheduledIntervalDays(problem, dueAt) {
  const scheduledFrom = new Date(problem.last_attempt_date || problem.lastAttemptDate).getTime();
  if (Number.isFinite(scheduledFrom) && dueAt > scheduledFrom) {
    return (dueAt - scheduledFrom) / MS_PER_DAY;
  }

  // Fallback only: the shared box table gives the BASE interval, without the
  // stability multiplier the scheduler actually applied, so it's an
  // approximation used when the dates can't tell us the real one.
  const rawBoxLevel = Math.round(problem.box_level || problem.boxLevel || 1);
  const boxLevel = Math.min(Math.max(rawBoxLevel, 1), BOX_INTERVALS.length);
  return BOX_INTERVALS[boxLevel - 1];
}

/** How late a review is, in multiples of the interval it was scheduled with; 0 when it isn't late or carries no usable schedule. */
function intervalsOverdue(problem, now) {
  const scheduled = problem.review_schedule || problem.ReviewSchedule;
  if (!scheduled) return 0;

  const dueAt = new Date(scheduled).getTime();
  if (!Number.isFinite(dueAt)) return 0;

  return Math.max(0, (now - dueAt) / MS_PER_DAY / scheduledIntervalDays(problem, dueAt));
}

/** Tiers a problem's cell against the active thread(s): primary, secondary, adjacent to either, or unrelated. */
function buildAffinityScorer(activeCells) {
  const roleByCell = new Map(activeCells.map((c) => [c.cell, c.role]));
  // Adjacency is symmetric, so two active cells sharing an axis are neighbors
  // of each other -- hash table::counting and array::counting both appear in
  // the raw union. Active cells are filtered out here so the set holds only
  // cells the higher tiers don't already cover, rather than leaving the
  // distinction to the lookup order below (same outcome, one less invariant
  // to preserve if these checks are ever reordered).
  const adjacentCellIds = new Set();
  for (const activeCell of activeCells) {
    for (const neighbor of getAdjacentCells(activeCell.cell)) {
      if (!roleByCell.has(neighbor.cell)) adjacentCellIds.add(neighbor.cell);
    }
  }

  return (problem) => {
    if (!problem.cell) return AFFINITY_OTHER;
    if (roleByCell.has(problem.cell)) {
      return roleByCell.get(problem.cell) === "primary" ? AFFINITY_PRIMARY : AFFINITY_SECONDARY;
    }
    if (adjacentCellIds.has(problem.cell)) return AFFINITY_ADJACENT;
    return AFFINITY_OTHER;
  };
}

/**
 * Orders already-due reviews for slot assignment: urgency band first, cell
 * affinity within a band, then how many of its own intervals a review is
 * overdue (most first), and the caller's incoming order as the final tiebreak.
 *
 * The overdue-magnitude key is what puts a shaky problem ahead of a solid one
 * inside the same band: a failed review carries a ~1 day interval, so 54 days
 * late is 54 intervals, while a solved problem on a 57-day interval that is 57
 * days late is about 1. Ordering by calendar days (the incoming order) ranked
 * the solid one first. This is a stand-in for lowest-retrievability-first once
 * the scheduler tracks stability properly.
 *
 * **Urgency outranks affinity, and that ordering is the point.** The earlier
 * version sorted on affinity alone and justified it as a safe tiebreak because
 * "every problem here is already equally due." They are all due, but they are
 * not equally *overdue* -- and since callers take only the first N (learning
 * reviews get ~30% of remaining session slots), an affinity-only sort let a
 * review that came due this morning in the active cell take the slot ahead of
 * one three weeks past due elsewhere, indefinitely. That is the retention
 * failure ScheduleService deliberately refuses to filter for
 * (scheduleService.js's no-tier-filtering rationale), reintroduced one layer
 * up. Lateness is measured against each problem's own box interval rather than
 * in flat days, so a box-1 problem two days late (two intervals) correctly
 * outranks a box-5 problem two days late (a fourteenth of one).
 *
 * Review *timing* is still untouched -- nothing here reschedules, delays or
 * skips a review, it only decides which of the due ones fill limited slots.
 * See docs/issues/escape-hatch-metadata-and-session-safety.md.
 * @param {Object[]} problems - due reviews, each carrying `cell`/`review_schedule`/`box_level` when known
 * @returns {Promise<Object[]>} same problems, stably re-ordered
 */
export async function rankDueReviews(problems) {
  if (!problems || problems.length === 0) return problems;

  const activeCells = await getActiveCells();
  if (!activeCells || activeCells.length === 0) return problems;

  const affinityScore = buildAffinityScorer(activeCells);
  const now = Date.now();

  return problems
    .map((problem, index) => {
      const overdue = intervalsOverdue(problem, now);
      return {
        problem,
        index,
        overdue,
        urgency: overdue >= URGENT_INTERVALS_OVERDUE ? 0 : 1,
        affinity: affinityScore(problem)
      };
    })
    .sort((a, b) => a.urgency - b.urgency || a.affinity - b.affinity || b.overdue - a.overdue || a.index - b.index)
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
