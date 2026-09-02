import React from "react";
import { Card, Group, Text, Badge, Box } from "@mantine/core";
import { IconChevronRight, IconChevronDown } from "@tabler/icons-react";
import { CellAttemptLog } from "../cells/CellAttemptLog.jsx";
import { NodeBlockerSummary } from "../cells/NodeBlockerSummary.jsx";
import { NodeGateBreakdown } from "../cells/NodeGateBreakdown.jsx";
import { formatNodeName } from "../cells/cellTraversalHelpers.js";
import { nodeBottleneck } from "../cells/nodeMasteryStats.js";

const TYPE_BADGE = {
  ds: { label: "Data Structure", color: "indigo" },
  technique: { label: "Technique", color: "grape" },
};

/** DS and technique nodes are mixed together in this list with no tab grouping to tell them apart, so the axis has to be marked on the row itself. */
function TypeBadge({ nodeType }) {
  const meta = TYPE_BADGE[nodeType];
  if (!meta) return null;
  return <Badge size="sm" color={meta.color} variant="outline">{meta.label}</Badge>;
}

/**
 * The row's verdict: how much is left, in the bottleneck gate's own unit.
 *
 * Says only the amount -- the blocker summary beside it already names the gate
 * ("Accuracy") and the tally already says how many gates are open, so a
 * "15 pts to accuracy gate" / "3 gates open" wording (which is what the Node
 * Mastery page's row still uses, correctly, since it has no summary beside it)
 * would just repeat its neighbours here.
 */
function BlockerBadge({ bottleneck }) {
  if (bottleneck.level === "mastered") {
    return <Badge size="sm" color="green" variant="light">Mastered</Badge>;
  }
  if (bottleneck.level === "not-started") {
    return <Badge size="sm" color="gray" variant="outline">Not started</Badge>;
  }
  const amount = bottleneck.unit === "pts"
    ? `${bottleneck.remaining} pt${bottleneck.remaining === 1 ? "" : "s"}`
    : `${bottleneck.remaining} ${bottleneck.unit}`;
  return <Badge size="sm" color="blue" variant="light">{amount} to go</Badge>;
}

/**
 * One focus node on the Overview page's Current Focus Areas card.
 *
 * Deliberately NOT the Node Mastery page's NodeMasteryRow, though it started
 * as a copy of it. The two live in very different containers and want
 * different headers:
 *
 * - Node Mastery is a long, filterable, scrollable list of ~40 nodes in a
 *   narrow column. A sparse header (name + one badge) is the right density
 *   there -- the list is for finding a node, and detail is one click away.
 * - This card holds 1-2 rows across the full dashboard width. The same sparse
 *   header left ~800px of dead space per row, and there is no "find a node"
 *   task here -- you already know which nodes these are, you want to know how
 *   far along they are.
 *
 * So this header answers three things and stops: which node, how far along
 * ("3 of 4 gates"), what is blocking and by how much (one meter, for the
 * blocking gate only -- cleared gates collapse into the tally rather than
 * drawing their own already-passed bars). It holds one fixed shape in every
 * state, so expanding a row never re-flows what is already on screen; expand
 * appends the full breakdown and the attempt log below.
 */
export function FocusNodeRow({ nodeId, nodeType, nodeGate, isExpanded, onToggle }) {
  const bottleneck = nodeBottleneck(nodeGate);
  const ChevronIcon = isExpanded ? IconChevronDown : IconChevronRight;

  return (
    <Card withBorder p={0} style={bottleneck.level === "not-started" ? { borderStyle: "dashed" } : undefined}>
      <Group justify="space-between" wrap="wrap" gap="md" p="sm" onClick={onToggle} style={{ cursor: "pointer" }}>
        <Group gap="xs" wrap="nowrap" style={{ flex: "0 0 auto" }}>
          <ChevronIcon size={13} color="var(--cm-text-dimmed)" />
          <Text fw={600} size="sm">{formatNodeName(nodeId)}</Text>
          <TypeBadge nodeType={nodeType} />
        </Group>

        <NodeBlockerSummary nodeGate={nodeGate} bottleneck={bottleneck} />

        <Box style={{ flex: "0 0 auto" }}>
          <BlockerBadge bottleneck={bottleneck} />
        </Box>
      </Group>

      {isExpanded && nodeGate && (
        <Group align="flex-start" gap="xl" p="md" pt="sm" wrap="wrap" style={{ borderTop: "1px solid var(--cm-border)" }}>
          <NodeGateBreakdown nodeGate={nodeGate} />
          <Box style={{ flex: "1 1 240px", minWidth: 220, borderLeft: "1px dashed var(--cm-border)", paddingLeft: 20 }}>
            <CellAttemptLog node={{ id: nodeId, nodeType }} nodeLabel={formatNodeName(nodeId)} />
          </Box>
        </Group>
      )}
    </Card>
  );
}

export default FocusNodeRow;
