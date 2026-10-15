import React from "react";
import { Link } from "react-router-dom";
import { Card, Title, Text, Group, Anchor, Divider } from "@mantine/core";
import { computeNodeMasteryKpis, findClosestInProgressNode } from "../cells/nodeMasteryStats.js";
import { formatNodeName } from "../cells/cellTraversalHelpers.js";

function Stat({ value, color, label, sub }) {
  return (
    <div style={{ flex: 1 }}>
      <Text fw={700} size="xl" c={color}>{value}</Text>
      <Text size="xs" c="dimmed">{label}</Text>
      {sub && <Text size="xs" c="dimmed" mt={2}>{sub}</Text>}
    </div>
  );
}

/** Learning Path's slim pointer into the full Node Mastery page -- 3 counts plus whichever node is closest to closing, not a re-detailed browser of all 40 nodes. */
export function NodeMasteryStatusSummary({ nodeGates }) {
  const kpis = computeNodeMasteryKpis(nodeGates);
  const closest = findClosestInProgressNode(nodeGates);
  const closestLabel = closest
    ? `closest: ${formatNodeName(closest.nodeId)}, ${closest.remaining} ${closest.unit} to go`
    : undefined;

  return (
    <Card withBorder p="lg">
      <Group justify="space-between" mb="md">
        <Title order={4}>Node Mastery Snapshot</Title>
        <Anchor component={Link} to="/strategy/node-mastery" size="sm">View all {kpis.total} nodes &rarr;</Anchor>
      </Group>
      <Group gap="xl">
        <Stat value={`${kpis.masteredCount} / ${kpis.total}`} color="green" label="Mastered" />
        <Divider orientation="vertical" />
        <Stat value={kpis.inProgressCount} color="orange" label="In progress" sub={closestLabel} />
        <Divider orientation="vertical" />
        <Stat value={kpis.notStartedCount} color="dimmed" label="Not started" />
      </Group>
    </Card>
  );
}

export default NodeMasteryStatusSummary;
