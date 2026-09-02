import React from "react";
import { Group, Text, Progress } from "@mantine/core";
import { countPassedGates } from "./nodeMasteryStats.js";

/** Gate ids are already display words ("accuracy", "breadth"), so no label map is needed here -- the expanded breakdown owns the long-form copy. */
function gateLabel(gateKey) {
  return gateKey.charAt(0).toUpperCase() + gateKey.slice(1);
}

/** Real value/required numbers -- accuracy shown against its requirement, never as a bare percent. */
function formatGateNumbers(gateKey, gate) {
  if (gateKey === "accuracy") {
    return `${Math.round(gate.value * 100)} / ${Math.round(gate.required * 100)}%`;
  }
  return `${gate.value} / ${gate.required}`;
}

/**
 * A cleared node fills green, an untouched one shows a bare track, and an
 * in-progress one fills to the blocking gate's share of its requirement. The
 * meter is drawn in every state so a list of rows keeps one horizontal rhythm
 * instead of some rows collapsing to text.
 */
function meterProps(bottleneck, blockingGate) {
  if (bottleneck.level === "mastered") return { value: 100, color: "green" };
  if (!blockingGate) return { value: 0, color: "gray" };
  const percentOfRequirement = blockingGate.required > 0
    ? Math.min(100, Math.round((blockingGate.value / blockingGate.required) * 100))
    : 100;
  return { value: percentOfRequirement, color: "blue" };
}

/**
 * The middle of a node row header: how many gates are cleared, and a single
 * meter for the one gate still blocking mastery.
 *
 * Deliberately one mark, not four. An earlier version put all 4 gates here as
 * a meter strip, which filled the header's dead space but drew three
 * already-passed gates at the same weight as the one that matters -- the row
 * read as clutter and the actual blocker did not stand out. Cleared gates now
 * collapse into the "3 of 4 gates" tally and the full per-gate numbers live in
 * the expanded breakdown; only the blocker keeps a bar, and it grows to fill
 * whatever width the header has left.
 *
 * Returns a fragment, not a wrapper -- the tally and the blocker unit are
 * separate flex children of the header row.
 */
export function NodeBlockerSummary({ nodeGate, bottleneck }) {
  if (!nodeGate?.gates) return null;

  const { passed, total } = countPassedGates(nodeGate);
  const blockingGate = bottleneck.gateKey ? nodeGate.gates[bottleneck.gateKey] : null;
  const meter = meterProps(bottleneck, blockingGate);

  return (
    <>
      <Text size="xs" c="dimmed" style={{ flex: "0 0 auto", fontVariantNumeric: "tabular-nums" }}>
        {passed} of {total} gates
      </Text>

      <Group gap="xs" wrap="nowrap" style={{ flex: "1 1 240px", minWidth: 150 }}>
        {blockingGate && (
          <Text size="xs" c="dimmed" style={{ flex: "0 0 auto" }}>
            {gateLabel(bottleneck.gateKey)}
          </Text>
        )}
        <Progress
          value={meter.value}
          color={meter.color}
          size={4}
          radius="xl"
          style={{ flex: "1 1 auto" }}
          styles={{ root: { backgroundColor: "var(--cm-border)" } }}
        />
        {blockingGate && (
          <Text size="xs" style={{ flex: "0 0 auto", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {formatGateNumbers(bottleneck.gateKey, blockingGate)}
          </Text>
        )}
      </Group>
    </>
  );
}

export default NodeBlockerSummary;
