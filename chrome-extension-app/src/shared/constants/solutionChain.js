import { getProblemSolutions, getProblemMetadata } from "./masteryNodes.js";
import { getStrategyForNode } from "./nodePrimers.js";

/**
 * solutionChain — turns a problem's verified solution chain into the escalating
 * hint ladder shown while solving, plus the alternative-approach view shown
 * after solving. Pure, bundled, no DB (getStrategyForNode reads the bundled
 * primer map, not IndexedDB).
 *
 * Every rung's content is a field a human already wrote about THIS problem
 * (standard_problems_classified.json -> solutions[0]); nothing here is derived
 * from corpus statistics. The ladder only decides ordering and packaging:
 *
 *   1 structure  — which data structure(s) the optimal solution builds on
 *   2 technique  — what it does with them
 *   3 cost       — the complexity to aim for (says "your nested loop isn't it"
 *                  without saying what is; the most useful rung to stop at)
 *   4 approach   — the rationale, i.e. the full spoiler
 *
 * Rungs collapse when the data isn't there (Two Sum has no technique, one
 * problem has no rationale) and `level` is always renumbered contiguously, so
 * "rung 2 of 3" means the same thing on every problem.
 */

export const RUNG_KINDS = ["structure", "technique", "cost", "approach"];

function joinNames(names) {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function structureRung(ds) {
  if (!ds.length) return null;
  return {
    kind: "structure",
    label: "Structure",
    nodes: ds,
    text: `Built on ${joinNames(ds)}.`
  };
}

function techniqueRung(techniques) {
  if (!techniques.length) return null;
  return {
    kind: "technique",
    label: "Technique",
    nodes: techniques,
    text: `Applies ${joinNames(techniques)}.`
  };
}

function costRung(solution) {
  if (!solution.time && !solution.space) return null;
  const parts = [];
  if (solution.time) parts.push(`${solution.time} time`);
  if (solution.space) parts.push(`${solution.space} space`);
  return {
    kind: "cost",
    label: "Target complexity",
    time: solution.time || null,
    space: solution.space || null,
    nodes: [],
    text: `There is a ${parts.join(", ")} solution.`
  };
}

function approachRung(solution) {
  if (!solution.rationale) return null;
  return {
    kind: "approach",
    label: "Approach",
    nodes: [],
    text: solution.rationale
  };
}

/**
 * The escalating hint ladder for one problem, derived from its optimal
 * (first-listed) solution.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {{source: 'chain', rungs: Array<Object>, totalRungs: number}|null}
 *          null when the problem isn't in the classified corpus -- callers
 *          fall back to node primers keyed on the page's own tags.
 */
export function buildHintLadder(problem) {
  const solutions = getProblemSolutions(problem);
  if (!solutions) return null;

  const optimal = solutions[0];
  const ds = optimal.ds || [];
  const techniques = optimal.techniques || [];

  const rungs = [
    structureRung(ds),
    techniqueRung(techniques),
    costRung(optimal),
    approachRung(optimal)
  ]
    .filter(Boolean)
    .map((rung, index) => ({ ...rung, level: index + 1 }));

  if (!rungs.length) return null;

  return { source: "chain", rungs, totalRungs: rungs.length };
}

/**
 * Fallback ladder for problems with no verified chain (anything outside the
 * classified corpus -- a brand new LeetCode problem, or free browsing). There
 * is no verified answer here, so there is nothing to spoil and no cost or
 * approach rung: what the page's own tags can honestly offer is the
 * recognition cue for each node they resolve to.
 * @param {string[]} tags - Raw tags off the page
 * @returns {{source: 'primer', rungs: Array<Object>, totalRungs: number}|null}
 */
function buildPrimerLadder(tags = []) {
  const rungs = getNodePrimers(tags)
    .map((primer) => ({
      kind: "cue",
      label: primer.node_type === "ds" ? "Structure" : "Technique",
      nodes: [primer.node],
      text: primer.trigger
    }))
    .map((rung, index) => ({ ...rung, level: index + 1 }));

  if (!rungs.length) return null;
  return { source: "primer", rungs, totalRungs: rungs.length };
}

/**
 * The hint ladder for a problem, preferring its verified solution chain and
 * falling back to tag-resolved node cues when the problem isn't classified.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @param {string[]} [tags] - Raw tags off the page, used only for the fallback
 * @returns {{source: 'chain'|'primer', rungs: Array<Object>, totalRungs: number}|null}
 */
export function getHintLadder(problem, tags = []) {
  return buildHintLadder(problem) || buildPrimerLadder(tags);
}

/**
 * Node-level primer for every node the optimal solution exercises -- the
 * pre-problem view. Deliberately does NOT include the chain itself: showing a
 * learner which nodes the answer uses before they start is the answer.
 * @param {string[]} nodeIds
 * @returns {Array<Object>} Primer entries (unregistered ids silently dropped)
 */
export function getNodePrimers(nodeIds = []) {
  const seen = new Set();
  const primers = [];
  for (const id of nodeIds) {
    const key = String(id).toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = getStrategyForNode(key);
    if (entry) primers.push(entry);
  }
  return primers;
}

/**
 * Alternative approaches to a problem -- everything after the optimal one,
 * for the post-solve view. Keyed on array position rather than the `rank`
 * field, which is not unique (see getProblemSolutions).
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {Array<{ds, techniques, time, space, rationale, label}>}
 */
export function getAlternativeSolutions(problem) {
  const solutions = getProblemSolutions(problem);
  if (!solutions || solutions.length < 2) return [];
  return solutions.slice(1).map((s) => ({
    label: s.label || "alternative",
    ds: s.ds || [],
    techniques: s.techniques || [],
    time: s.time || null,
    space: s.space || null,
    rationale: s.rationale || null
  }));
}

/**
 * The optimal solution plus its alternatives, with problem display metadata --
 * one call for the post-solve panel.
 * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
 * @returns {{problem: Object, optimal: Object, alternatives: Array}|null}
 */
export function getSolutionComparison(problem) {
  const solutions = getProblemSolutions(problem);
  if (!solutions) return null;
  const optimal = solutions[0];
  return {
    problem: getProblemMetadata(problem),
    optimal: {
      label: optimal.label || "optimal",
      ds: optimal.ds || [],
      techniques: optimal.techniques || [],
      time: optimal.time || null,
      space: optimal.space || null,
      rationale: optimal.rationale || null
    },
    alternatives: getAlternativeSolutions(problem)
  };
}
