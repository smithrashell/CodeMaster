import React from "react";
import { Group, Text, Progress, Stack, Tooltip } from "@mantine/core";
import { IconCheck, IconX, IconInfoCircle } from "@tabler/icons-react";

function formatGateNumbers(gate, format) {
  if (format === "percent") {
    return `${Math.round(gate.value * 100)}% / ${Math.round(gate.required * 100)}% required`;
  }
  return `${gate.value} / ${gate.required}`;
}

/** One mastery-gate line: pass/fail icon, real numbers (never an isolated percent), a meter, and an explanation of what the gate actually measures. */
export function GateRow({ label, gate, format = "count", description }) {
  if (gate.applicable === false) {
    return (
      <Group gap={6} wrap="nowrap">
        <Text size="xs" c="dimmed" style={{ minWidth: 70 }}>{label}</Text>
        <Text size="xs" c="dimmed">Not required for this node</Text>
      </Group>
    );
  }

  const percentOfRequirement = gate.required > 0 ? Math.min(100, Math.round((gate.value / gate.required) * 100)) : 100;

  return (
    <Stack gap={2}>
      <Group gap={6} justify="space-between" wrap="nowrap">
        <Group gap={4} wrap="nowrap">
          {gate.ok ? <IconCheck size={13} color="var(--cm-success)" /> : <IconX size={13} color="var(--cm-text-dimmed)" />}
          <Text size="xs" fw={500}>{label}</Text>
          {description && (
            <Tooltip label={description} multiline w={240} withinPortal>
              <IconInfoCircle size={12} color="var(--cm-text-dimmed)" style={{ cursor: "help" }} />
            </Tooltip>
          )}
        </Group>
        <Text size="xs" c="dimmed">{formatGateNumbers(gate, format)}</Text>
      </Group>
      <Progress value={percentOfRequirement} size="xs" color={gate.ok ? "green" : "gray"} />
    </Stack>
  );
}
