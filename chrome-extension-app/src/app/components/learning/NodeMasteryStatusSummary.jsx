import React from "react";
import { Card, Title, Text, Stack } from "@mantine/core";
import { computeNodeMasteryKpis } from "../cells/nodeMasteryStats.js";

/** Learning Path's compact replacement for the old flat-tag MasteryStatus card -- same counts the Node Mastery page's KPI header shows, via the same shared helper. */
export function NodeMasteryStatusSummary({ nodeGates }) {
  const kpis = computeNodeMasteryKpis(nodeGates);

  return (
    <Card withBorder p="lg" h={280}>
      <Title order={4} mb="md">Node Mastery Status</Title>
      <Stack gap="md">
        <div>
          <Text size="sm" mb="xs">Mastered Nodes</Text>
          <Text fw={500} size="lg" c="green">
            {kpis.masteredCount} / {kpis.total}
          </Text>
        </div>
        <div>
          <Text size="sm" mb="xs">In Progress</Text>
          <Text fw={500} size="lg" c="orange">
            {kpis.inProgressCount}
          </Text>
        </div>
        <div>
          <Text size="sm" mb="xs">Not Started</Text>
          <Text fw={500} size="lg" c="red">
            {kpis.notStartedCount}
          </Text>
        </div>
      </Stack>
    </Card>
  );
}

export default NodeMasteryStatusSummary;
