import React from "react";
import { Card, Group, Text, Badge, Stack, Box } from "@mantine/core";
import { IconChevronRight, IconChevronDown } from "@tabler/icons-react";
import { GateRow } from "./GateRow.jsx";
import { CellAttemptLog } from "./CellAttemptLog.jsx";
import { formatNodeName } from "./cellTraversalHelpers.js";
import { nodeBottleneck } from "./nodeMasteryStats.js";

const GATE_LABELS = { volume: "volume", unique: "unique", accuracy: "accuracy", breadth: "breadth" };

/** Names the actual bottleneck rather than a generic "in progress" label -- same convention as Road Ahead's per-cell imminence badge, just scoped to 1 node. */
function BottleneckBadge({ bottleneck }) {
  if (bottleneck.level === "mastered") {
    return <Badge size="sm" color="green" variant="light">Mastered</Badge>;
  }
  if (bottleneck.level === "not-started") {
    return <Badge size="sm" color="gray" variant="outline">Not started</Badge>;
  }
  if (bottleneck.level === "close") {
    const amount = bottleneck.unit === "pts" ? `${bottleneck.remaining} pt${bottleneck.remaining === 1 ? "" : "s"}` : `${bottleneck.remaining} ${bottleneck.unit}`;
    return <Badge size="sm" color="blue" variant="light">{amount} to {GATE_LABELS[bottleneck.gateKey]} gate</Badge>;
  }
  return <Badge size="sm" color="gray" variant="light">{bottleneck.openCount} gates open</Badge>;
}

/** Reuses GateRow (real value/required numbers, never a bare percent) rather than the old always-visible NodeGatesPanel card. */
function GateBreakdown({ nodeGate }) {
  return (
    <Stack gap={6} style={{ flex: "1 1 260px", minWidth: 240 }}>
      <Text size="xs" fw={700} tt="uppercase" c="dimmed">4-gate breakdown</Text>
      <GateRow label="Volume" gate={nodeGate.gates.volume} format="count" />
      <GateRow label="Unique" gate={nodeGate.gates.unique} format="count" />
      <GateRow label="Accuracy" gate={nodeGate.gates.accuracy} format="percent" />
      <GateRow label="Breadth" gate={nodeGate.gates.breadth} format="count" />
    </Stack>
  );
}

/**
 * One row in the Node Mastery list: collapsed by default (name + bottleneck
 * badge only), expands to the full 4-gate breakdown plus -- new, not
 * possible on this page before -- the actual attempted-problems log for this
 * node, via the same getNodeAttemptLog/CellAttemptLog machinery Settings'
 * grid row/column click already uses.
 *
 * The Overview page's focus card does NOT use this component -- see
 * dashboard/FocusNodeRow.jsx. It needs a denser, blocker-first header that
 * earns its much wider container, and that header would be noise in this
 * page's long scannable list. The two were briefly shared and the redesign
 * leaked here by accident. The DS/technique type badge went with it: this
 * page's tabs already separate the two axes, so the badge only ever rendered
 * for that other caller.
 */
export function NodeMasteryRow({ nodeId, nodeType, nodeGate, isExpanded, onToggle }) {
  const bottleneck = nodeBottleneck(nodeGate);
  const ChevronIcon = isExpanded ? IconChevronDown : IconChevronRight;

  return (
    <Card withBorder p={0} style={bottleneck.level === "not-started" ? { borderStyle: "dashed" } : undefined}>
      <Group justify="space-between" wrap="wrap" gap="xs" p="sm" onClick={onToggle} style={{ cursor: "pointer" }}>
        <Group gap="xs" wrap="nowrap">
          <ChevronIcon size={13} color="var(--cm-text-dimmed)" />
          <Text fw={600} size="sm">{formatNodeName(nodeId)}</Text>
        </Group>
        <BottleneckBadge bottleneck={bottleneck} />
      </Group>

      {isExpanded && nodeGate && (
        <Group align="flex-start" gap="xl" p="md" pt="sm" wrap="wrap" style={{ borderTop: "1px solid var(--cm-border)" }}>
          <GateBreakdown nodeGate={nodeGate} />
          <Box style={{ flex: "1 1 240px", minWidth: 220, borderLeft: "1px dashed var(--cm-border)", paddingLeft: 20 }}>
            <CellAttemptLog node={{ id: nodeId, nodeType }} nodeLabel={formatNodeName(nodeId)} />
          </Box>
        </Group>
      )}
    </Card>
  );
}

export default NodeMasteryRow;
