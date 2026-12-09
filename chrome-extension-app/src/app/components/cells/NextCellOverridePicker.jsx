import React from "react";
import { Alert, Loader, Group, Title, Tooltip, Text } from "@mantine/core";
import { IconTarget, IconInfoCircle } from "@tabler/icons-react";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
  applyNextCellOverride,
  clearNextCellOverride,
} from "./cellTraversalHelpers.js";
import { UpNextCandidates } from "./UpNextCandidates.jsx";

/**
 * Settings' Focus Areas control -- the one surface that actually changes
 * what you're focused on: pick or clear which cell the algorithm moves you
 * to next, per active cell. The grid, route, cell detail, and attempt log
 * all moved to the Learning Path page, which is read-only by design (see
 * RoadAhead.jsx) -- this stays the only place with an override picker.
 */
export function NextCellOverridePicker() {
  const {
    traversalState, setTraversalState,
    loading, setLoading,
    error, setError,
    applyingOverride, setApplyingOverride,
  } = useCellTraversalState();

  const setters = { setTraversalState, setLoading, setError, setApplyingOverride };
  useCellTraversalLifecycle(setters);

  if (loading) {
    return (
      <Group justify="center" p="xl">
        <Loader size="md" />
      </Group>
    );
  }

  return (
    <>
      <Group gap="xs" mb="md">
        <IconTarget size={20} />
        <Title order={4}>Focus Areas</Title>
        <Tooltip label="Pick which DS x Technique cell the algorithm moves you to next, for each cell you're actively practicing. Leave it alone and the system picks its own top-ranked choice.">
          <IconInfoCircle size={16} style={{ cursor: "help" }} />
        </Tooltip>
      </Group>

      {error && <Alert color="red" variant="light" mb="md">{error}</Alert>}

      {traversalState?.upNextCandidates?.length > 0 ? (
        <UpNextCandidates
          upNextCandidates={traversalState?.upNextCandidates}
          onPick={(fromCell, toCell) => applyNextCellOverride(fromCell, toCell, setters)}
          onClear={(fromCell) => clearNextCellOverride(fromCell, setters)}
          applyingOverride={applyingOverride}
        />
      ) : (
        <Text size="sm" c="dimmed">No active cells yet -- complete a session to start picking what comes next.</Text>
      )}
    </>
  );
}

export default NextCellOverridePicker;
