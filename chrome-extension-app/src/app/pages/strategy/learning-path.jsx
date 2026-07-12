import React from "react";
import { Container, Grid, Card, Title, Text, Group, Button } from "@mantine/core";
import { IconRefresh } from "@tabler/icons-react";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
  loadCellTraversalState,
} from "../../components/cells/cellTraversalHelpers.js";
import { CellTraversalExplorer } from "../../components/cells/CellTraversalExplorer.jsx";
import { ActiveCellsSummary } from "../../components/learning/ActiveCellsSummary.jsx";
import { NodeMasteryStatusSummary } from "../../components/learning/NodeMasteryStatusSummary.jsx";
import LearningEfficiencyAnalytics from "../../components/learning/LearningEfficiencyAnalytics.jsx";

export function LearningPath() {
  const cellState = useCellTraversalState();
  useCellTraversalLifecycle(cellState);
  const { traversalState, error } = cellState;

  return (
    <Container size="xl" p="md">
      <Group justify="space-between" mb="md">
        <Title order={2}>Learning Path</Title>
        <Button
          leftSection={<IconRefresh size={16} />}
          variant="light"
          onClick={() => loadCellTraversalState(cellState)}
          size="sm"
        >
          Refresh
        </Button>
      </Group>

      {error && (
        <Text c="red" mb="md">Error loading learning path data: {error}</Text>
      )}

      <Card withBorder p="lg" mb="md">
        <CellTraversalExplorer
          title="Your Learning Path"
          tooltip="The real DS x Technique cells you've moved through, what's active now, and what's ranked next -- driven by the same traversal algorithm as your sessions."
        />
      </Card>

      <Grid gutter="md">
        <Grid.Col span={{ base: 12, md: 6 }}>
          <ActiveCellsSummary activeCells={traversalState?.activeCells} />
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 6 }}>
          <NodeMasteryStatusSummary nodeGates={traversalState?.nodeGates} />
        </Grid.Col>
      </Grid>

      <Grid gutter="md" mt="md">
        <Grid.Col span={12}>
          <LearningEfficiencyAnalytics />
        </Grid.Col>
      </Grid>
    </Container>
  );
}
