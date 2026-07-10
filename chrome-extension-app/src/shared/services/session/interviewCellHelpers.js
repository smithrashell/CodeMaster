import { getAllCellIds, getCellStats } from "../../constants/cellStats.js";
import { getProblemClassification, isCreditable } from "../../constants/masteryNodes.js";

/**
 * interviewCellHelpers — buckets DS×Technique cells into "mastered" /
 * "near-mastery" for interview-mode problem selection, replacing the old
 * flat-tag mastered/near-mastery split. A cell has no mastery bar of its
 * own (docs/traversal-algorithm-spec.md §1) — this derives cell-level
 * buckets from its two component nodes' existing mastery records instead
 * of inventing a new mastery concept.
 */

const ENGAGED_MIN_ATTEMPTS = 3;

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
 * Joins each problem to its classified cell (via the same lookup
 * cellProblemSelection.js uses) and drops problems that never resolved to a
 * real cell (cell_status "fallback" — see docs/traversal-algorithm-spec.md
 * §6). `fetchAllProblems()` doesn't apply the `excluded_problems` exclusion
 * list the rest of the app relies on, so this is interview mode's own
 * equivalent gate: a fallback-classified problem's cell was arbitrarily
 * assigned during classification and shouldn't be tested as if it genuinely
 * belonged there.
 * @param {Array<Object>} problems - Raw problem records (need leetcode_id/id/problem_id or slug)
 * @returns {Array<Object>} Same problems, each with `_cell` attached, fallback-classified ones removed
 */
export function attachInterviewCellClassification(problems = []) {
  const result = [];
  for (const problem of problems) {
    const classification = getProblemClassification(problem);
    if (!isCreditable(classification)) continue;
    result.push({ ...problem, _cell: classification.cell });
  }
  return result;
}
