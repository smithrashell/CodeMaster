import NODE_MASTERY_DATA from "./node_mastery.json";
import STANDARD_PROBLEMS_DATA from "./LeetCode_Tags_Combined.json";

/**
 * masteryNodes — in-memory lookup layer for the DS×Technique node mastery system.
 *
 * Sources (both bundled, no DB access):
 *  - node_mastery.json: per-node mastery config (thresholds, breadth gates) for
 *    the 14 DataStructure + 26 Technique nodes. See docs/traversal-algorithm-spec.md §2.
 *  - LeetCode_Tags_Combined.json: every standard problem carries
 *    primary_ds / primary_technique / cell / cell_status from the classification pipeline.
 *
 * Node ids are the same normalized (lowercase) tag strings the tag_mastery
 * store already keys on, so node records live in tag_mastery under their node id.
 */

let classificationById = null;
let classificationBySlug = null;
let nodeConfigById = null;

function buildLookups() {
  classificationById = new Map();
  classificationBySlug = new Map();
  for (const p of STANDARD_PROBLEMS_DATA) {
    // Carries both the classification fields (getProblemClassification's public
    // contract) and display metadata (getProblemMetadata's) in one cached record --
    // one lookup per problem, two public views over it.
    const cls = {
      id: p.id,
      title: p.title,
      slug: p.slug,
      difficulty: p.difficulty,
      primary_ds: p.primary_ds,
      primary_technique: p.primary_technique,
      cell: p.cell,
      cell_status: p.cell_status
    };
    classificationById.set(String(p.id), cls);
    if (p.slug) classificationBySlug.set(p.slug, cls);
  }

  nodeConfigById = new Map();
  for (const node of NODE_MASTERY_DATA.dsNodes) {
    nodeConfigById.set(node.id, { ...node, node_type: "ds" });
  }
  for (const node of NODE_MASTERY_DATA.techniqueNodes) {
    nodeConfigById.set(node.id, { ...node, node_type: "technique" });
  }
}

function ensureLookups() {
  if (!nodeConfigById) buildLookups();
}

/**
 * Resolves a problem object (by leetcode-id-space identifiers first, then
 * slug) to its cached record -- shared by getProblemClassification and
 * getProblemMetadata so both public views use exactly one lookup path.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {Object|null}
 */
function resolveProblemRecord(problem) {
  if (!problem) return null;
  ensureLookups();
  const numericId = problem.leetcode_id ?? problem.id ?? problem.problem_id;
  if (numericId !== undefined && numericId !== null) {
    const byId = classificationById.get(String(numericId));
    if (byId) return byId;
  }
  if (problem.slug) {
    const bySlug = classificationBySlug.get(problem.slug);
    if (bySlug) return bySlug;
  }
  return null;
}

/**
 * Resolves a problem object to its DS×Technique classification.
 * Tries leetcode-id-space identifiers first, then slug.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {{primary_ds, primary_technique, cell, cell_status}|null}
 */
export function getProblemClassification(problem) {
  const full = resolveProblemRecord(problem);
  if (!full) return null;
  return {
    primary_ds: full.primary_ds,
    primary_technique: full.primary_technique,
    cell: full.cell,
    cell_status: full.cell_status
  };
}

/**
 * Resolves a problem object to its display metadata -- same resolution as
 * getProblemClassification, different fields, for UI surfaces that need to
 * show what a problem *is* (title/difficulty) rather than what cell it's
 * classified into.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {{id, title, slug, difficulty}|null}
 */
export function getProblemMetadata(problem) {
  const full = resolveProblemRecord(problem);
  if (!full) return null;
  return { id: full.id, title: full.title, slug: full.slug, difficulty: full.difficulty };
}

/**
 * A classification is creditable when it resolved to a real cell.
 * Fallback-classified problems (cell_status "fallback") were defaulted to
 * array::simulation by the classifier and must not credit mastery.
 * @param {Object|null} classification - From getProblemClassification
 * @returns {boolean}
 */
export function isCreditable(classification) {
  return !!classification && classification.cell_status !== "fallback";
}

/**
 * Per-node mastery config: masteryThreshold, minAttemptsRequired,
 * minUniqueRequired, breadthGate {type, minRequired, ...}, node_type.
 * @param {string} nodeId - Normalized node id (e.g. "array", "two pointers")
 * @returns {Object|null}
 */
export function getNodeConfig(nodeId) {
  ensureLookups();
  return nodeConfigById.get(nodeId) || null;
}

export function isDsNode(nodeId) {
  return getNodeConfig(nodeId)?.node_type === "ds";
}

export function isTechniqueNode(nodeId) {
  return getNodeConfig(nodeId)?.node_type === "technique";
}

export function getAllNodeIds() {
  ensureLookups();
  return Array.from(nodeConfigById.keys());
}

export function getDsNodeIds() {
  ensureLookups();
  return NODE_MASTERY_DATA.dsNodes.map((n) => n.id);
}

export function getTechniqueNodeIds() {
  ensureLookups();
  return NODE_MASTERY_DATA.techniqueNodes.map((n) => n.id);
}

/**
 * Leetcode ids of all fallback-classified problems (no clean cell).
 * Used to seed the excluded_problems store so they never enter sessions.
 * @returns {number[]}
 */
export function getUnclassifiedProblemIds() {
  return STANDARD_PROBLEMS_DATA
    .filter((p) => p.cell_status === "fallback")
    .map((p) => p.id);
}
