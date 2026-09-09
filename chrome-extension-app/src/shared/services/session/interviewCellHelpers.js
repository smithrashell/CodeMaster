import { getAllCellIds, getCellStats, getAdjacentCells, getCellProblemCounts } from "../../constants/cellStats.js";
import { getProblemClassification, getProblemMetadata, isCreditable } from "../../constants/masteryNodes.js";
import { availableDifficulties } from "../../db/stores/cell_progress.js";

/**
 * interviewCellHelpers — buckets DS×Technique cells into "mastered" /
 * "near-mastery" for interview-mode problem selection, replacing the old
 * flat-tag mastered/near-mastery split. A cell has no mastery bar of its
 * own (docs/traversal-algorithm-spec.md §1) — this derives cell-level
 * buckets from its two component nodes' existing mastery records instead
 * of inventing a new mastery concept.
 */

const ENGAGED_MIN_ATTEMPTS = 3;

/**
 * Mastered cells needed before an interview is worth running. Full-interview's
 * mastered bucket is 60% of a 3-4 problem session — 2 to 3 problems, hintless.
 * Sourcing all of them from a single mastered cell tests one pattern under
 * pressure, not readiness.
 *
 * Lives here rather than in interviewService because the level-up scheduler in
 * sessionInterviewHelpers gates on the same bar: "enough mastered cells that an
 * interview measures transfer". Two copies would drift.
 */
export const MIN_MASTERED_CELLS_FOR_FULL = 2;

function isEngaged(record) {
  return !!record && record.total_attempts >= ENGAGED_MIN_ATTEMPTS && record.successful_attempts > 0;
}

/**
 * Buckets every known cell by how "known" its two component nodes are.
 * @param {Array<{tag:string, mastered:boolean, total_attempts:number, successful_attempts:number}>} tagMasteryRecords
 *   Raw tag_mastery records (DS/technique node records, keyed by node id in `tag`).
 * @returns {{masteredCells: string[], nearMasteryCells: string[]}}
 *   mastered: both component nodes mastered.
 *   near-mastery: not mastered, and either one component node is mastered
 *   or both have at least minimal engagement (mirrors the old per-tag
 *   near-mastery threshold, applied per axis).
 */
export function getCellMasteryBuckets(tagMasteryRecords = []) {
  const byNodeId = new Map();
  for (const record of tagMasteryRecords) {
    if (record?.tag) byNodeId.set(record.tag, record);
  }

  const masteredCells = [];
  const nearMasteryCells = [];

  for (const cellId of getAllCellIds()) {
    const stats = getCellStats(cellId);
    if (!stats) continue;

    const dsRecord = byNodeId.get(stats.primary_ds);
    const techRecord = byNodeId.get(stats.primary_technique);
    const dsMastered = !!dsRecord?.mastered;
    const techMastered = !!techRecord?.mastered;

    if (dsMastered && techMastered) {
      masteredCells.push(cellId);
      continue;
    }

    const oneAxisMastered = dsMastered || techMastered;
    const bothAxesEngaged = isEngaged(dsRecord) && isEngaged(techRecord);
    if (oneAxisMastered || bothAxesEngaged) {
      nearMasteryCells.push(cellId);
    }
  }

  return { masteredCells, nearMasteryCells };
}

/**
 * The cells a learner should be STRETCHED into during an interview — the
 * "challenging"/"wildcard" slice of a mode's problemMix.
 *
 * Derived from pattern_stats adjacency rather than "whatever problems were
 * left over after the mastered and near-mastery buckets took their share",
 * which is what interview selection used to fall back to. Leftovers are
 * arbitrary: they can include cells sharing no axis at all with anything the
 * learner has practiced, which tests recall of something never taught rather
 * than transfer of something learned. A real interview stretch is one step
 * off known ground — exactly what the adjacency graph encodes.
 *
 * Ranked the same way rankAdjacentCells ranks movement candidates
 * (docs/traversal-algorithm-spec.md §3): friction ascending, then population
 * descending. Cells already in the mastered or near-mastery buckets are
 * excluded — those aren't a stretch, and they already have their own share.
 * @param {string[]} masteredCells
 * @param {string[]} nearMasteryCells
 * @returns {string[]} stretch cell ids, best-first
 */
export function rankInterviewStretchCells(masteredCells = [], nearMasteryCells = []) {
  const known = new Set([...masteredCells, ...nearMasteryCells]);
  const best = new Map();

  for (const cellId of known) {
    for (const edge of getAdjacentCells(cellId)) {
      if (known.has(edge.cell)) continue;
      // A stretch cell can neighbor several known cells; keep its cheapest
      // route in, since that's the one the learner would actually take.
      const existing = best.get(edge.cell);
      if (!existing || edge.friction < existing.friction) {
        best.set(edge.cell, { cell: edge.cell, friction: edge.friction, totalProblems: edge.totalProblems });
      }
    }
  }

  return [...best.values()]
    .sort((a, b) => a.friction - b.friction || b.totalProblems - a.totalProblems)
    .map((entry) => entry.cell);
}

/**
 * The difficulty an interview should test each cell at: the tier the learner
 * is actually working at in that cell (cell_progress.current_difficulty), or
 * — for a cell with no progress record — the lowest tier that cell actually
 * has problems for, the same rule initializeCellProgress applies on first
 * credit. Never a hardcoded "easy": cells like array::monotonic queue have no
 * Easy or Medium problems at all.
 *
 * Interview mode deliberately reads current_difficulty rather than stepping
 * it: an interview measures where the learner already is, it isn't practice
 * that should move them up or down a tier.
 * @param {string[]} cellIds
 * @param {Array<{cell:string, current_difficulty?:string}>} cellProgressRecords
 * @returns {Map<string, string>} cell id -> "easy" | "medium" | "hard"
 */
export function buildCellDifficultyTargets(cellIds = [], cellProgressRecords = []) {
  const progressByCell = new Map();
  for (const record of cellProgressRecords) {
    if (record?.cell) progressByCell.set(record.cell, record);
  }

  const targets = new Map();
  for (const cellId of cellIds) {
    const current = progressByCell.get(cellId)?.current_difficulty;
    if (current) {
      targets.set(cellId, current);
      continue;
    }
    targets.set(cellId, availableDifficulties(getCellProblemCounts(cellId))[0] || "easy");
  }
  return targets;
}

/**
 * Joins each problem to its classified cell (via the same lookup
 * cellProblemSelection.js uses) and drops problems that never resolved to a
 * real cell (cell_status "fallback" — see docs/traversal-algorithm-spec.md
 * §6). `fetchAllProblems()` doesn't apply the `excluded_problems` exclusion
 * list the rest of the app relies on, so this is interview mode's own
 * equivalent gate: a fallback-classified problem's cell was arbitrarily
 * assigned during classification and shouldn't be tested as if it genuinely
 * belonged there.
 *
 * Also attaches `_difficulty`, normalized to this module's lowercase tier
 * representation. It prefers the BUNDLED classification's difficulty over
 * whatever the user's own `problems` record happens to carry, so difficulty
 * targeting agrees with the problemCounts pattern_stats reports for the same
 * cell — the two would otherwise be derived from different sources.
 * @param {Array<Object>} problems - Raw problem records (need leetcode_id/id/problem_id or slug)
 * @returns {Array<Object>} Same problems, each with `_cell`/`_difficulty` attached, fallback-classified ones removed
 */
export function attachInterviewCellClassification(problems = []) {
  const result = [];
  for (const problem of problems) {
    const classification = getProblemClassification(problem);
    if (!isCreditable(classification)) continue;
    const difficulty = getProblemMetadata(problem)?.difficulty || problem.difficulty || "Medium";
    result.push({ ...problem, _cell: classification.cell, _difficulty: String(difficulty).toLowerCase() });
  }
  return result;
}
