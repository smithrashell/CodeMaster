import React from "react";
import { Link } from "react-router-dom";
import { Container, Grid, Title, Text, Group, Button, Anchor } from "@mantine/core";
import { IconRefresh } from "@tabler/icons-react";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
  loadCellTraversalState,
} from "../../components/cells/cellTraversalHelpers.js";
import { RoadAhead } from "../../components/learning/RoadAhead.jsx";
import { CellGridExplorer } from "../../components/cells/CellGridExplorer.jsx";
import { NodeMasteryStatusSummary } from "../../components/learning/NodeMasteryStatusSummary.jsx";
import LearningEfficiencyAnalytics from "../../components/learning/LearningEfficiencyAnalytics.jsx";

export function LearningPath() {
  const cellState = useCellTraversalState();
  useCellTraversalLifecycle(cellState);
  const { traversalState, error } = cellState;

  return (
    <Container size="xl" p="md">
      <Group justify="space-between" mb={4}>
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
      <Text size="sm" c="dimmed" mb="md">
        What it takes to move past what you&apos;re on now, and exactly where that leads. To change what you&apos;re
        focused on, use <Anchor component={Link} to="/settings/general" size="sm">Settings</Anchor>.
      </Text>

      {error && (
        <Text c="red" mb="md">Error loading learning path data: {error}</Text>
      )}

      <RoadAhead
        activeCells={traversalState?.activeCells}
        roadAhead={traversalState?.roadAhead}
        projectedSecondary={traversalState?.projectedSecondary}
      />

      <Grid gutter="md" mt="md">
        <Grid.Col span={12}>
          <CellGridExplorer traversalState={traversalState} />
        </Grid.Col>
      </Grid>

      <Grid gutter="md" mt="md">
        <Grid.Col span={12}>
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
