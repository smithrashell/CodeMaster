import PATTERN_STATS_DATA from "./pattern_stats.json";

/**
 * cellStats — in-memory lookup layer over the bundled pattern_stats.json
 * (164 DS×Technique cells: population by difficulty, and friction-weighted
 * adjacency to neighboring cells). No DB access, mirrors masteryNodes.js's
 * approach for the same reason: this data is static and already fully
 * resident in memory via the bundled JSON import, so there's no need to
 * round-trip through IndexedDB for "what does this cell look like."
 *
 * See docs/traversal-algorithm-spec.md — this is the data source §3 (cell
 * selection) and §5 (difficulty stepping) are designed around.
 */

let cellStatsById = null;

function buildLookup() {
  cellStatsById = new Map();
  for (const cell of PATTERN_STATS_DATA) {
    cellStatsById.set(cell.cell, cell);
  }
}

function ensureLookup() {
  if (!cellStatsById) buildLookup();
}

/**
 * Returns the full pattern_stats record for a cell, or null if unknown.
 * @param {string} cellId - e.g. "array::two pointers"
 * @returns {{cell:string, primary_ds:string, primary_technique:string, totalProblems:number, problemCounts:{easy:number,medium:number,hard:number}, cellStatus:string, adjacentCells:Array}|null}
 */
export function getCellStats(cellId) {
  ensureLookup();
  return cellStatsById.get(cellId) || null;
}

/**
 * Returns a cell's problem population by difficulty — what
 * cell_progress.js's evaluateDifficultyStep/initializeCellProgress need to
 * know which difficulties actually exist for a cell.
 * @param {string} cellId
 * @returns {{easy:number, medium:number, hard:number}|null}
 */
export function getCellProblemCounts(cellId) {
  return getCellStats(cellId)?.problemCounts ?? null;
}

/**
 * Returns a cell's friction-weighted neighbors — the candidate set for
 * cell-selection movement (docs/traversal-algorithm-spec.md §3).
 * @param {string} cellId
 * @returns {Array<{cell:string, via:string, direction:string|null, friction:number, totalProblems:number}>}
 */
export function getAdjacentCells(cellId) {
  return getCellStats(cellId)?.adjacentCells ?? [];
}

/**
 * Returns whether a cell is a real (confirmed/novel) cell as opposed to one
 * that never actually resolved cleanly during classification.
 * @param {string} cellId
 * @returns {string|null} "confirmed" | "novel" | null (unknown cell)
 */
export function getCellStatus(cellId) {
  return getCellStats(cellId)?.cellStatus ?? null;
}

/**
 * Returns every known cell id.
 * @returns {string[]}
 */
export function getAllCellIds() {
  ensureLookup();
  return Array.from(cellStatsById.keys());
}
