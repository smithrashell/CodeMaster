import React from "react";
import { Stack, Text } from "@mantine/core";
import { GateRow } from "./GateRow.jsx";

/**
 * What each gate actually measures, in the order the mastery evaluator checks
 * them (evaluateMasteryGates / updateMasteryStatus in
 * db/stores/tag_mastery.js). Surfaced as GateRow's info-icon tooltips --
 * "Breadth 2 / 2" is meaningless without knowing breadth counts *partner
 * nodes*, and "Accuracy" is a recent-window rate, not a lifetime one.
 */
const GATE_DESCRIPTIONS = {
  volume: "Total attempts logged on this node, repeats included. The requirement scales with how many problems the node actually spans.",
  unique: "Distinct problems attempted on this node -- re-solving the same problem does not move this one.",
  accuracy: "Success rate over your recent attempts on this node (lifetime rate until there is a recent window).",
  breadth: "How many different partner nodes you have paired this one with -- techniques for a data structure, data structures for a technique.",
};

/**
 * The full per-gate detail, for a node row's expanded panel. Sized to a
 * narrower column than the attempt log beside it: this list is 4 short lines
 * and a fixed height, while the log is unbounded, so an even split just left a
 * tall void under the gates.
 */
export function NodeGateBreakdown({ nodeGate }) {
  return (
    <Stack gap={6} style={{ flex: "0 1 300px", minWidth: 240 }}>
      <Text size="xs" fw={700} tt="uppercase" c="dimmed">4-gate breakdown</Text>
      <GateRow label="Volume" gate={nodeGate.gates.volume} format="count" description={GATE_DESCRIPTIONS.volume} />
      <GateRow label="Unique" gate={nodeGate.gates.unique} format="count" description={GATE_DESCRIPTIONS.unique} />
      <GateRow label="Accuracy" gate={nodeGate.gates.accuracy} format="percent" description={GATE_DESCRIPTIONS.accuracy} />
      <GateRow label="Breadth" gate={nodeGate.gates.breadth} format="count" description={GATE_DESCRIPTIONS.breadth} />
    </Stack>
  );
}

export default NodeGateBreakdown;
