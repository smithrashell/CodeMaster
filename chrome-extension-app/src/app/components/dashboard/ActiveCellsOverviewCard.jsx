import React from "react";
import { Card, Group, Text, Button, Loader } from "@mantine/core";
import { IconTarget, IconSettings } from "@tabler/icons-react";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
} from "../cells/cellTraversalHelpers.js";
import { ActiveCellDetail } from "../cells/ActiveCellDetail.jsx";

/**
 * Overview-page equivalent of the Settings grid's active-cell cards -- read
 * only (no override picker, no full 164-cell grid), just "what am I actively
 * practicing right now." Replaces the old flat-tag FocusAreasDisplay.
 */
export function ActiveCellsOverviewCard({ onNavigateToSettings }) {
  const cellState = useCellTraversalState();
  useCellTraversalLifecycle(cellState);

  const { traversalState, loading, error } = cellState;
  const activeCells = traversalState?.activeCells;

  return (
    <Card withBorder>
      <Group gap="xs" mb="md" justify="space-between">
        <Group gap="xs">
          <IconTarget size={16} />
          <Text size="sm" fw={500}>Current Focus Areas</Text>
        </Group>
        {onNavigateToSettings && (
          <Button size="xs" variant="subtle" onClick={onNavigateToSettings}>
            Configure Next Session
          </Button>
        )}
      </Group>

      {loading ? (
        <Group justify="center" p="md">
          <Loader size="sm" />
        </Group>
      ) : error ? (
        <Text size="sm" c="red">{error}</Text>
      ) : !activeCells || activeCells.length === 0 ? (
        <>
          <Text size="sm" mb="xs">No active session focus</Text>
          <Text size="xs" mb="md">
            Start a practice session to see current focus areas, or configure focus areas for your next session
          </Text>
          {onNavigateToSettings && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconSettings size={14} />}
              onClick={onNavigateToSettings}
            >
              Set Focus for Next Session
            </Button>
          )}
        </>
      ) : (
        <Group grow align="stretch" gap="md" wrap="wrap">
          <ActiveCellDetail activeCells={activeCells} nodeGates={traversalState?.nodeGates} highlightedCell={null} />
        </Group>
      )}
    </Card>
  );
}
