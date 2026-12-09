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
let prerequisitesByTechnique = null;

function buildLookup() {
  cellStatsById = new Map();
  for (const cell of PATTERN_STATS_DATA) {
    cellStatsById.set(cell.cell, cell);
  }

  // technique -> Set of techniques that must come first.
  //
  // Derived from PREREQUISITE edges' direction rather than stored separately:
  // an edge with direction "unlocks" names its SOURCE cell's technique as the
  // predecessor of its TARGET cell's technique. Every PREREQUISITE edge is a
  // same-DS technique pair, so this collapses cleanly to a technique-level map
  // (13 techniques carry prerequisites) with no DS dimension.
  //
  // Direction was unusable until 2026-09-01 -- 10 of 16 pairs pointed the wrong
  // way, and 5 were stored reciprocally, which made generate_pattern_stats.py's
  // first-match-wins lookup emit "unlocks" on both ends. Repaired at source in
  // tag_taxonomy.json; see scraper/fix_prerequisite_directions.py.
  prerequisitesByTechnique = new Map();
  for (const cell of PATTERN_STATS_DATA) {
    for (const edge of cell.adjacentCells || []) {
      if (edge.via !== "PREREQUISITE" || edge.direction !== "unlocks") continue;
      const target = cellStatsById.get(edge.cell);
      if (!target) continue;
      const successor = target.primary_technique;
      const predecessor = cell.primary_technique;
      if (!successor || !predecessor || successor === predecessor) continue;
      if (!prerequisitesByTechnique.has(successor)) prerequisitesByTechnique.set(successor, new Set());
      prerequisitesByTechnique.get(successor).add(predecessor);
    }
  }
}

function ensureLookup() {
  if (!cellStatsById) buildLookup();
}

/**
 * The techniques that must be met before this one, per the taxonomy's
 * PREREQUISITE edges -- e.g. "sliding window" returns ["two pointers"],
 * "backtracking" returns ["depth-first search", "enumeration", "recursion"].
 * Empty for the ~29 techniques that gate nothing.
 * @param {string} technique
 * @returns {string[]}
 */
export function getTechniquePrerequisites(technique) {
  ensureLookup();
  const prereqs = prerequisitesByTechnique.get(technique);
  return prereqs ? [...prereqs] : [];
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
