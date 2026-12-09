import { formatNodeName } from "./cellTraversalHelpers.js";

/**
 * Mastered / in-progress / not-started counts across a nodeGates payload --
 * shared by the Node Mastery page's KPI header and Learning Path's summary
 * card so the two pages can't drift on what "in progress" means.
 */
export function computeNodeMasteryKpis(nodeGates) {
  const nodes = Object.values(nodeGates || {});
  const masteredCount = nodes.filter((n) => n.mastered).length;
  const notStartedCount = nodes.filter((n) => !n.mastered && n.gates.volume.value === 0).length;
  const inProgressCount = nodes.length - masteredCount - notStartedCount;
  const overallMastery = nodes.length > 0 ? Math.round((masteredCount / nodes.length) * 100) : 0;

  return { total: nodes.length, masteredCount, inProgressCount, notStartedCount, overallMastery };
}

const GATE_UNITS = { volume: "attempts", unique: "problems", breadth: "nodes", accuracy: "pts" };

/** Every still-unmet gate on one node, each with a real remaining count in its own unit (accuracy in points, not a raw fraction). */
function unmetGatesForNode(nodeGate) {
  if (!nodeGate) return [];
  return Object.keys(GATE_UNITS)
    .map((gateKey) => ({ gateKey, gate: nodeGate.gates[gateKey] }))
    .filter(({ gate }) => gate && gate.applicable !== false && !gate.ok)
    .map(({ gateKey, gate }) => ({
      gateKey,
      unit: GATE_UNITS[gateKey],
      value: gate.value,
      required: gate.required,
      remaining: gateKey === "accuracy" ? Math.max(0, Math.round((gate.required - gate.value) * 100)) : Math.max(0, gate.required - gate.value),
    }))
    .filter((gap) => gap.remaining > 0);
}

/**
 * The in-progress node with the smallest remaining gap on any single gate --
 * i.e. the node closest to being mastered. Skips mastered nodes (nothing
 * left to close) and never-attempted nodes (not "close," just untouched).
 */
export function findClosestInProgressNode(nodeGates) {
  let best = null;
  for (const [nodeId, node] of Object.entries(nodeGates || {})) {
    if (node.mastered || node.gates.volume.value === 0) continue;
    for (const gap of unmetGatesForNode(node)) {
      if (!best || gap.remaining < best.remaining) {
        best = { nodeId, gateKey: gap.gateKey, remaining: gap.remaining, unit: gap.unit };
      }
    }
  }
  return best;
}

/**
 * One node's status for the collapsed-row summary -- "mastered" /
 * "not-started" / "close" (at most 2 gates open) / "far" (more than 2 open).
 * Same convention as Road Ahead's per-cell imminence in
 * cellTraversalService.js, just scoped to 1 node instead of the 2 that back a
 * cell.
 *
 * Every in-progress level names the same thing: the gate with the biggest
 * remaining count, i.e. the one gate that will still be blocking after all the
 * others close. "far" used to report only openCount, which left rows with 3+
 * open gates with no gate to point a meter at; the count is still returned
 * alongside so the two levels stay distinguishable.
 */
export function nodeBottleneck(nodeGate) {
  if (!nodeGate) return { level: "not-started" };
  if (nodeGate.mastered) return { level: "mastered" };
  if (nodeGate.gates.volume.value === 0) return { level: "not-started" };

  const gaps = unmetGatesForNode(nodeGate);
  if (gaps.length === 0) return { level: "mastered" };

  const gap = gaps.reduce((max, g) => (g.remaining > max.remaining ? g : max), gaps[0]);
  return {
    level: gaps.length > 2 ? "far" : "close",
    openCount: gaps.length,
    gateKey: gap.gateKey,
    remaining: gap.remaining,
    unit: gap.unit,
  };
}

/**
 * How many of a node's gates are cleared, out of how many actually apply to
 * it -- the "3 of 4 gates" tally in a node row header. Gates marked
 * applicable:false are excluded from BOTH sides, so a node with no breadth
 * requirement reads "3 of 3", never a permanently unreachable "3 of 4".
 */
export function countPassedGates(nodeGate) {
  const applicable = Object.keys(GATE_UNITS)
    .map((gateKey) => nodeGate?.gates?.[gateKey])
    .filter((gate) => gate && gate.applicable !== false);

  return { passed: applicable.filter((gate) => gate.ok).length, total: applicable.length };
}

/**
 * Mutually-exclusive, exhaustive bucket counts for one set of node ids (a
 * single tab's worth -- DS or technique), for the filter chip row. Buckets
 * are the same ones nodeBottleneck resolves to, so a chip's count can never
 * drift from what clicking it actually shows.
 */
export function computeNodeFilterCounts(nodeIds, nodeGates) {
  const counts = { all: nodeIds.length, mastered: 0, closeToMastery: 0, inProgress: 0, notStarted: 0 };
  for (const id of nodeIds) {
    const level = nodeBottleneck(nodeGates?.[id]).level;
    if (level === "mastered") counts.mastered += 1;
    else if (level === "close") counts.closeToMastery += 1;
    else if (level === "far") counts.inProgress += 1;
    else counts.notStarted += 1;
  }
  return counts;
}

/** Filters node ids down to the bucket a filter chip represents; "all" is a no-op. */
export function filterNodeIdsByBucket(nodeIds, nodeGates, bucket) {
  if (bucket === "all") return nodeIds;
  return nodeIds.filter((id) => {
    const level = nodeBottleneck(nodeGates?.[id]).level;
    if (bucket === "closeToMastery") return level === "close";
    if (bucket === "inProgress") return level === "far";
    if (bucket === "notStarted") return level === "not-started";
    if (bucket === "mastered") return level === "mastered";
    return true;
  });
}

/** Unmastered nodes first (what still needs attention), alphabetical within each group. */
export function sortNodeIdsUnmasteredFirst(nodeIds, nodeGates) {
  return [...nodeIds].sort((a, b) => {
    const masteredA = nodeGates?.[a]?.mastered ?? false;
    const masteredB = nodeGates?.[b]?.mastered ?? false;
    if (masteredA !== masteredB) return masteredA ? 1 : -1;
    return formatNodeName(a).localeCompare(formatNodeName(b));
  });
}

/**
 * Unique {nodeId, nodeType} pairs across all active cells' real DS/technique
 * nodes -- for the Overview page's individual-card-per-node focus display.
 * Skips the "none" direct-use placeholder axis (not a real node) and any
 * cell whose stats couldn't be resolved. A node shared by 2 concurrently
 * active cells (e.g. same DS, different technique) is included once, not
 * twice -- first cell wins, though nodeType can never actually disagree
 * between occurrences since a given node id is always the same axis.
 */
export function collectActiveFocusNodes(activeCells) {
  const seen = new Map();
  for (const cell of activeCells || []) {
    const stats = cell.cellStats;
    if (!stats) continue;
    if (stats.primary_ds && stats.primary_ds !== "none" && !seen.has(stats.primary_ds)) {
      seen.set(stats.primary_ds, { nodeId: stats.primary_ds, nodeType: "ds" });
    }
    if (stats.primary_technique && stats.primary_technique !== "none" && !seen.has(stats.primary_technique)) {
      seen.set(stats.primary_technique, { nodeId: stats.primary_technique, nodeType: "technique" });
    }
  }
  return Array.from(seen.values());
}
