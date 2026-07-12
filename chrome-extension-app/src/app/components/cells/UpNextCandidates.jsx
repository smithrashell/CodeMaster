import React from "react";
import { Card, Group, Text, Button, Stack } from "@mantine/core";
import { IconX } from "@tabler/icons-react";
import { formatNodeName } from "./cellTraversalHelpers.js";

function splitCell(cellId) {
  const [ds, technique] = cellId.split("::");
  return { ds: formatNodeName(ds), technique: formatNodeName(technique) };
}

function CandidateGroup({ group, onPick, onClear, applyingOverride }) {
  const from = splitCell(group.fromCell);

  return (
    <Card withBorder p="sm">
      <Group justify="space-between" mb="xs">
        <Text size="sm" fw={500}>Up next after {from.ds} × {from.technique}</Text>
        {group.currentOverride && (
          <Button
            size="xs"
            variant="subtle"
            color="gray"
            leftSection={<IconX size={12} />}
            onClick={() => onClear(group.fromCell)}
            disabled={applyingOverride}
          >
            Clear pick
          </Button>
        )}
      </Group>

      {group.candidates.length === 0 ? (
        <Text size="xs" c="dimmed">No adjacent cells available.</Text>
      ) : (
        <Group gap="xs">
          {group.candidates.map((candidate) => {
            const isPicked = group.currentOverride === candidate.cell;
            const label = splitCell(candidate.cell);
            return (
              <Button
                key={candidate.cell}
                size="xs"
                variant={isPicked ? "filled" : "light"}
                color={isPicked ? "violet" : "blue"}
                disabled={applyingOverride}
                onClick={() => onPick(group.fromCell, candidate.cell)}
              >
                {label.ds} × {label.technique}
              </Button>
            );
          })}
        </Group>
      )}
    </Card>
  );
}

/**
 * The one bounded-choice surface: for each active cell, the algorithm's own
 * top-ranked next candidates, pickable but never overridable beyond that set.
 * Picking applies immediately (no Save button) -- it's a directive for the
 * next move out of this cell, not a tuned preference. Leaving it unset means
 * the system picks its own top-ranked candidate exactly as it does today.
 */
export function UpNextCandidates({ upNextCandidates, onPick, onClear, applyingOverride }) {
  if (!upNextCandidates || upNextCandidates.length === 0) return null;

  return (
    <Stack gap="sm">
      <Text size="xs" c="dimmed">
        These are ranked by the algorithm. Picking one only takes effect once this cell is ready to move on --
        leave it alone and the system picks its own top choice automatically.
      </Text>
      {upNextCandidates.map((group) => (
        <CandidateGroup
          group={group}
          onPick={onPick}
          onClear={onClear}
          applyingOverride={applyingOverride}
          key={group.fromCell}
        />
      ))}
    </Stack>
  );
}
