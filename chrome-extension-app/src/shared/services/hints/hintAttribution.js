import {
  getProblemClassification,
  getProblemChain,
  getProblemMetadata,
  isCreditable
} from "../../constants/masteryNodes.js";

/**
 * hintAttribution — resolves a hint interaction to the DS×Technique cell and
 * nodes it was actually spent on, so hint reliance can be asked in the same
 * vocabulary as mastery ("which cells do you lean on hints in") rather than
 * only by day, hint type and difficulty.
 *
 * Pure and bundled — every lookup here reads the in-memory classification map
 * (masteryNodes.js), no IndexedDB and no async. That matters: this runs inside
 * the hint save path, which CLAUDE.md holds to a sub-5ms budget, and it also
 * lets a content script attribute without a background round trip.
 *
 * A hint interaction's `problem_id` is the LEETCODE id, not the internal
 * `problems` uuid — both call sites pass it down from
 * `finalProblemData.leetcode_id` (ProblemDetail.jsx -> TagStrategyGrid,
 * FloatingHintButton -> useFloatingHintLogic).
 */

/**
 * The cell/node attribution for one hint interaction.
 *
 * Fallback-classified problems attribute to nothing (`isCreditable`) — the
 * classifier assigned those a cell arbitrarily, so counting hint reliance
 * against it would report a pattern the learner was never really working in.
 * Same rule interview mode applies before crediting a cell.
 * @param {number|string} leetcodeId
 * @returns {{cell:string|null, primary_ds:string|null, primary_technique:string|null, chain_nodes:string[], problem_difficulty:string|null}}
 */
export function attributeHintToCell(leetcodeId) {
  const empty = {
    cell: null,
    primary_ds: null,
    primary_technique: null,
    chain_nodes: [],
    problem_difficulty: null
  };
  if (leetcodeId === undefined || leetcodeId === null || leetcodeId === "unknown") return empty;

  const problemRef = { leetcode_id: leetcodeId };
  const classification = getProblemClassification(problemRef);
  // Difficulty comes from the bundled classification rather than the user's own
  // `problems` record: it is authoritative, needs no DB read, and keeps the
  // difficulty breakdown consistent with the cell populations it sits beside.
  const difficulty = getProblemMetadata(problemRef)?.difficulty ?? null;

  if (!isCreditable(classification)) return { ...empty, problem_difficulty: difficulty };

  const chain = getProblemChain(problemRef) || { ds: [], techniques: [] };
  return {
    cell: classification.cell,
    primary_ds: classification.primary_ds,
    primary_technique: classification.primary_technique,
    chain_nodes: [...chain.ds, ...chain.techniques],
    problem_difficulty: difficulty
  };
}

/**
 * Per-cell hint reliance across a set of interactions: how many hints were
 * spent in each cell, and how deep down the ladder they went.
 *
 * Depth is the signal worth having. One "structure" rung is a nudge; reaching
 * "approach" is being handed the answer, and a cell where that happens
 * repeatedly is one the learner cannot yet enter unaided — which is exactly
 * the thing cell selection would want to know. Reveals with no `rung_level`
 * (primer views, which are not ladder rungs) count toward volume but not depth.
 * @param {Array<Object>} interactions
 * @returns {Array<{cell:string, interactions:number, deepestRung:number, avgRungDepth:number|null, problems:number}>}
 */
export function calculateCellHintReliance(interactions = []) {
  const byCell = new Map();

  for (const interaction of interactions) {
    const cell = interaction?.cell;
    if (!cell) continue;

    if (!byCell.has(cell)) {
      byCell.set(cell, { cell, interactions: 0, deepestRung: 0, rungDepths: [], problemIds: new Set() });
    }
    const entry = byCell.get(cell);
    entry.interactions += 1;
    if (interaction.problem_id) entry.problemIds.add(interaction.problem_id);

    const rung = interaction.rung_level;
    if (typeof rung === "number") {
      entry.rungDepths.push(rung);
      if (rung > entry.deepestRung) entry.deepestRung = rung;
    }
  }

  return [...byCell.values()]
    .map((entry) => ({
      cell: entry.cell,
      interactions: entry.interactions,
      deepestRung: entry.deepestRung,
      avgRungDepth: entry.rungDepths.length
        ? entry.rungDepths.reduce((sum, d) => sum + d, 0) / entry.rungDepths.length
        : null,
      problems: entry.problemIds.size
    }))
    .sort((a, b) => b.interactions - a.interactions);
}

/**
 * Per-node hint reliance — the same question at node granularity, fanned out
 * across each problem's whole solution chain the way tag_mastery.js credits
 * mastery, so a compound problem's hint counts against every concept it
 * exercises rather than only its cell's primary pair.
 * @param {Array<Object>} interactions
 * @returns {Array<{node:string, interactions:number, problems:number}>}
 */
export function calculateNodeHintReliance(interactions = []) {
  const byNode = new Map();

  for (const interaction of interactions) {
    for (const node of interaction?.chain_nodes || []) {
      if (!byNode.has(node)) byNode.set(node, { node, interactions: 0, problemIds: new Set() });
      const entry = byNode.get(node);
      entry.interactions += 1;
      if (interaction.problem_id) entry.problemIds.add(interaction.problem_id);
    }
  }

  return [...byNode.values()]
    .map((entry) => ({ node: entry.node, interactions: entry.interactions, problems: entry.problemIds.size }))
    .sort((a, b) => b.interactions - a.interactions);
}
