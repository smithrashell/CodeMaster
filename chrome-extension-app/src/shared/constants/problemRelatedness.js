import STANDARD_PROBLEMS_DATA from "./standard_problems_classified.json";
import { getProblemChain } from "./masteryNodes.js";

/**
 * problemRelatedness — in-memory structural relatedness graph over the
 * ground-truth DS×Technique chains (bundled, no DB access, same pattern as
 * masteryNodes.js/cellStats.js).
 *
 * Replaces the old problem_relationships store's STRUCTURAL half (which
 * problems are even related), previously guessed from tag co-occurrence via
 * calculateTagSimilarity. Relatedness here comes from real verified solution
 * data instead: two problems are related when their solution chains
 * (getProblemChain — every ds/technique the optimal approach actually
 * exercises) share at least one node. Same-cell problems naturally rank
 * highest since they already share both primary/routing nodes.
 *
 * Per-user personalization (how well THIS learner does on related nodes)
 * lives one layer up, in db/stores/node_relationships.js + relatedProblemSelection.js
 * — this module only ever answers "what's structurally related," never
 * anything user-specific.
 */

let nodeToProblemIds = null;
let problemsByCell = null;
let problemById = null;

function buildIndexes() {
  nodeToProblemIds = new Map();
  problemsByCell = new Map();
  problemById = new Map();

  for (const p of STANDARD_PROBLEMS_DATA) {
    problemById.set(String(p.id), p);

    if (p.cell) {
      if (!problemsByCell.has(p.cell)) problemsByCell.set(p.cell, []);
      problemsByCell.get(p.cell).push(p);
    }

    const chain = getProblemChain({ id: p.id });
    if (!chain) continue;
    for (const nodeId of [...chain.ds, ...chain.techniques]) {
      if (!nodeToProblemIds.has(nodeId)) nodeToProblemIds.set(nodeId, new Set());
      nodeToProblemIds.get(nodeId).add(p.id);
    }
  }
}

function ensureIndexes() {
  if (!nodeToProblemIds) buildIndexes();
}

function toDisplayRecord(p, overlap) {
  return { id: p.id, title: p.title, slug: p.slug, difficulty: p.difficulty, cell: p.cell, overlap };
}

/**
 * A problem's real chain nodes (every ds + technique its optimal verified
 * solution exercises) as one unordered set, via getProblemChain.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {Set<string>}
 */
export function getChainNodeSet(problem) {
  const chain = getProblemChain(problem);
  if (!chain) return new Set();
  return new Set([...chain.ds, ...chain.techniques]);
}

/**
 * Shared-node count between two chain-node sets. The core relatedness score:
 * same-cell problems automatically score highest since they already share
 * both primary/routing nodes, no special-casing needed.
 * @param {Set<string>} setA
 * @param {Set<string>} setB
 * @returns {number}
 */
export function scoreNodeOverlap(setA, setB) {
  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
  let count = 0;
  for (const node of setA) {
    if (setB.has(node)) count++;
  }
  return count;
}

/**
 * Problems structurally related to `problem` via shared chain nodes, ranked
 * by shared-node count descending. Only ever considers problems sharing >=1
 * node (via the node index), never a full-corpus scan.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @param {Object} [options]
 * @param {Array<number|string>} [options.excludeIds] - ids to exclude (problem's own id is always excluded automatically)
 * @returns {Array<{id, title, slug, difficulty, cell, overlap}>}
 */
export function getStructuralCandidates(problem, { excludeIds = [] } = {}) {
  ensureIndexes();
  const chainSet = getChainNodeSet(problem);
  if (chainSet.size === 0) return [];

  const excludeSet = new Set(excludeIds.map(String));
  const ownId = problem?.id ?? problem?.leetcode_id ?? problem?.problem_id;
  if (ownId !== undefined && ownId !== null) excludeSet.add(String(ownId));

  const candidateIds = new Set();
  for (const nodeId of chainSet) {
    const ids = nodeToProblemIds.get(nodeId);
    if (!ids) continue;
    for (const id of ids) candidateIds.add(id);
  }

  const scored = [];
  for (const id of candidateIds) {
    if (excludeSet.has(String(id))) continue;
    const candidate = problemById.get(String(id));
    if (!candidate) continue;
    const overlap = scoreNodeOverlap(chainSet, getChainNodeSet({ id }));
    if (overlap <= 0) continue;
    scored.push(toDisplayRecord(candidate, overlap));
  }

  scored.sort((a, b) => b.overlap - a.overlap);
  return scored;
}

/**
 * Real problems classified into a specific cell -- the same-cell pool a
 * caller (relatedProblemSelection.js) walks as an adjacent-cell fallback
 * (via cellStats.js's getAdjacentCells/cellSelection.js's rankAdjacentCells,
 * which need real DB state this pure module deliberately doesn't have)
 * when a problem's own chain nodes return too few structural candidates.
 * @param {string} cellId
 * @param {Object} [options]
 * @param {Array<number|string>} [options.excludeIds]
 * @returns {Array<{id, title, slug, difficulty, cell, overlap: 0}>}
 */
export function getProblemsInCell(cellId, { excludeIds = [] } = {}) {
  ensureIndexes();
  const excludeSet = new Set(excludeIds.map(String));
  const pool = problemsByCell.get(cellId) || [];
  return pool
    .filter((p) => !excludeSet.has(String(p.id)))
    .map((p) => toDisplayRecord(p, 0));
}
