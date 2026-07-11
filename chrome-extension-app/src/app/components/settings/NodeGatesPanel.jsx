import React from "react";
import { Group, Text, Badge, Stack } from "@mantine/core";
import { IconTrophy } from "@tabler/icons-react";
import { GateRow } from "./GateRow.jsx";
import { formatNodeName } from "./cellTraversalHelpers.js";

/**
 * What each gate actually measures -- breadth especially isn't
 * self-explanatory (it's a "does this transfer beyond one context" check,
 * not a volume/accuracy number), so every gate gets a real explanation
 * rather than leaving only the label to speak for itself. Breadth's meaning
 * depends on which axis the node sits on: for a DS node it counts distinct
 * techniques paired with it; for a technique node it counts distinct DS
 * paired with it.
 */
function buildGateDescription(gateKey, nodeType) {
  switch (gateKey) {
    case "volume":
      return "Total attempts made on problems in this Data Structure or Technique.";
    case "unique":
      return "Distinct individual problems solved -- repeat attempts on the same problem only count once.";
    case "accuracy":
      return "Your success rate on the most recent attempts, compared to the threshold required to call this mastered.";
    case "breadth":
      return nodeType === "ds"
        ? "How many different techniques you've paired with this data structure. Proves the skill transfers beyond one trick, not just repeats of the same technique."
        : "How many different data structures you've applied this technique to. Proves the skill transfers beyond one context, not just one data structure.";
    default:
      return null;
  }
}

/** All 4 real mastery gates (volume, unique, accuracy, breadth) for one DS or technique node -- replaces the old single ambiguous "100%" bar. */
export function NodeGatesPanel({ label, nodeGate }) {
  const name = formatNodeName(label);

  if (!nodeGate) {
    return (
      <Stack gap="xs">
        <Text size="sm" fw={500}>{name}</Text>
        <Text size="xs" c="dimmed">No mastery data yet</Text>
      </Stack>
    );
  }

  const nodeType = nodeGate.nodeType;

  return (
    <Stack gap="xs">
      <Group gap={6} justify="space-between">
        <Text size="sm" fw={500}>{name}</Text>
        {nodeGate.mastered && (
          <Badge size="xs" color="green" leftSection={<IconTrophy size={11} />}>Mastered</Badge>
        )}
      </Group>
      <GateRow label="Volume" gate={nodeGate.gates.volume} format="count" description={buildGateDescription("volume", nodeType)} />
      <GateRow label="Unique" gate={nodeGate.gates.unique} format="count" description={buildGateDescription("unique", nodeType)} />
      <GateRow label="Accuracy" gate={nodeGate.gates.accuracy} format="percent" description={buildGateDescription("accuracy", nodeType)} />
      <GateRow label="Breadth" gate={nodeGate.gates.breadth} format="count" description={buildGateDescription("breadth", nodeType)} />
    </Stack>
  );
}
