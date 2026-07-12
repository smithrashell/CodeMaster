import { Card, Title, Group, Text, Badge, Button, Stack } from "@mantine/core";
import { IconTarget, IconEdit } from "@tabler/icons-react";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
} from "../../components/cells/cellTraversalHelpers.js";
import { ActiveCellDetail } from "../../components/cells/ActiveCellDetail.jsx";

const SECTION_HEIGHT = 700;

/**
 * What your next session will actually focus on -- the DS x Technique
 * active cell(s), same data the Overview widget and Settings grid show.
 * Replaces the old flat-tag system/user focus-area display; editing still
 * happens on the Settings grid, not here.
 */
export function FocusPrioritiesSection({ isOnboarding, navigate }) {
  const cellState = useCellTraversalState();
  useCellTraversalLifecycle(cellState);
  const { traversalState, loading, error } = cellState;
  const activeCells = traversalState?.activeCells;

  return (
    <Card withBorder p="lg" h={SECTION_HEIGHT}>
      <Group gap="xs" mb="md" justify="space-between">
        <Group gap="xs">
          <IconTarget size={20} style={{ color: 'var(--mantine-color-dimmed)' }} />
          <Title order={4}>Focus Priorities</Title>
          {isOnboarding && (
            <Badge color="orange" size="xs">Onboarding</Badge>
          )}
        </Group>
        <Button
          variant="subtle"
          size="xs"
          leftSection={<IconEdit size={12} />}
          onClick={() => navigate('/settings/general')}
        >
          Configure
        </Button>
      </Group>

      {loading ? (
        <Text size="sm" c="dimmed">Loading...</Text>
      ) : error ? (
        <Text size="sm" c="red">{error}</Text>
      ) : !activeCells || activeCells.length === 0 ? (
        <Text size="sm">No active session focus yet. Complete a session to get started.</Text>
      ) : (
        <Stack gap="md">
          <Text size="xs" c="dimmed">
            What your next session will actually focus on -- chosen automatically based on mastery, performance, and adjacency.
          </Text>
          <Group grow align="stretch" gap="md" wrap="wrap">
            <ActiveCellDetail activeCells={activeCells} nodeGates={traversalState?.nodeGates} highlightedCell={null} />
          </Group>
        </Stack>
      )}
    </Card>
  );
}
