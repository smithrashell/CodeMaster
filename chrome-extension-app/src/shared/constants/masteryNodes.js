import NODE_MASTERY_DATA from "./node_mastery.json";
import STANDARD_PROBLEMS_DATA from "./standard_problems_classified.json";

/**
 * masteryNodes — in-memory lookup layer for the DS×Technique node mastery system.
 *
 * Sources (both bundled, no DB access):
 *  - node_mastery.json: per-node mastery config (thresholds, breadth gates) for
 *    the 14 DataStructure + 26 Technique nodes. See docs/traversal-algorithm-spec.md §2.
 *  - standard_problems_classified.json: every standard problem carries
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
      cell_status: p.cell_status,
      solutions: p.solutions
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
 * The full ranked-solution chain backing a problem's mastery credit -- every
 * ds/technique its optimal (rank-1) solution actually exercises, not just
 * the single primary_ds/primary_technique pair the cell key collapses to
 * (e.g. Add Two Numbers is linked list::[simulation, math], but its cell is
 * just "linked list::simulation"). Falls back to the single primary pair
 * when solutions data is absent. Silently drops any id that isn't a
 * registered node -- covers both "none" (never registered, the direct-cell
 * sentinel) and one-off vocabulary gaps not yet added to node_mastery.json
 * (e.g. "offline processing") with the same rule, since getNodeConfig is
 * already the single source of truth for what's creditable.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {{ds: string[], techniques: string[]}|null}
 */
export function getProblemChain(problem) {
  const full = resolveProblemRecord(problem);
  if (!full) return null;
  ensureLookups();

  const solution = full.solutions?.[0];
  const rawDs = solution?.ds?.length
    ? solution.ds
    : (full.primary_ds && full.primary_ds !== "none" ? [full.primary_ds] : []);
  const rawTechniques = solution?.techniques?.length
    ? solution.techniques
    : (full.primary_technique && full.primary_technique !== "none" ? [full.primary_technique] : []);

  return {
    ds: rawDs.filter((id) => nodeConfigById.has(id)),
    techniques: rawTechniques.filter((id) => nodeConfigById.has(id))
  };
}

/**
 * A problem's full ranked solution list, exactly as classified -- every
 * solution's ds/techniques/time/space/rationale, unfiltered. Unlike
 * getProblemChain (which keeps only registered nodes, because it feeds mastery
 * credit), this is the DISPLAY view: a learner should see the real approach
 * even where part of it isn't a creditable node.
 *
 * Note the `rank` field is not unique -- Number of Islands carries two rank-1
 * entries (DFS and BFS) followed by a rank-3. Callers must treat array order,
 * not `rank`, as the authority on which solution is the optimal one.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {Array<Object>|null} Ranked solutions, or null when unclassified
 */
export function getProblemSolutions(problem) {
  const full = resolveProblemRecord(problem);
  if (!full?.solutions?.length) return null;
  return full.solutions;
}

let compoundProblemsCache = null;

/**
 * Every standard problem whose optimal (rank-1) solution chains more than
 * one ds or more than one technique -- the "Compound Problems" browsing
 * list. Uses the RAW solutions[0] chain (unlike getProblemChain, which
 * filters to registered nodes for mastery credit) -- display should show a
 * learner the true chain even if part of it isn't a creditable node yet.
 * Pure bundled-data derivation; computed once and cached at module scope
 * (mirrors ensureLookups()' caching) since the source data never changes at
 * runtime.
 * @returns {Array<{id, title, slug, difficulty, cell, ds: string[], techniques: string[]}>}
 */
export function getCompoundProblems() {
  if (compoundProblemsCache) return compoundProblemsCache;

  compoundProblemsCache = STANDARD_PROBLEMS_DATA
    .filter((p) => {
      const s = p.solutions?.[0];
      return !!s && ((s.ds?.length ?? 0) > 1 || (s.techniques?.length ?? 0) > 1);
    })
    .map((p) => ({
      id: p.id,
      title: p.title,
      slug: p.slug,
      difficulty: p.difficulty,
      cell: p.cell,
      ds: p.solutions[0].ds || [],
      techniques: p.solutions[0].techniques || []
    }));

  return compoundProblemsCache;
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
