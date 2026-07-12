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

/** Unmastered nodes first (what still needs attention), alphabetical within each group. */
export function sortNodeIdsUnmasteredFirst(nodeIds, nodeGates) {
  return [...nodeIds].sort((a, b) => {
    const masteredA = nodeGates?.[a]?.mastered ?? false;
    const masteredB = nodeGates?.[b]?.mastered ?? false;
    if (masteredA !== masteredB) return masteredA ? 1 : -1;
    return formatNodeName(a).localeCompare(formatNodeName(b));
  });
}
