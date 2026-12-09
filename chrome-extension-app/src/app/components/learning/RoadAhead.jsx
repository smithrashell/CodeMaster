import React from "react";
import { Card, Group, Text, Badge, Stack, SimpleGrid } from "@mantine/core";
import { IconArrowRight, IconSparkles } from "@tabler/icons-react";
import { GateRow } from "../cells/GateRow.jsx";
import { formatNodeName } from "../cells/cellTraversalHelpers.js";

const GATE_LABELS = { volume: "Volume", unique: "Unique", accuracy: "Accuracy", breadth: "Breadth" };
const DIFFICULTY_COLOR = { easy: "var(--cm-status-easy)", medium: "var(--cm-status-medium)", hard: "var(--cm-status-hard)" };

function splitCellLabel(cellId) {
  const [ds, technique] = cellId.split("::");
  return `${formatNodeName(ds)} × ${formatNodeName(technique)}`;
}

function windowedAccuracy(recentResults) {
  if (!Array.isArray(recentResults) || recentResults.length === 0) return null;
  return Math.round((recentResults.filter(Boolean).length / recentResults.length) * 100);
}

/** How close this cell is to its next move, named after the actual bottleneck rather than a generic "in progress" label. */
function ImminenceBadge({ imminence }) {
  if (imminence.level === "none") {
    return <Badge size="sm" color="green">Ready to advance</Badge>;
  }
  if (imminence.level === "close") {
    const b = imminence.bottleneck;
    const amount = b.unit === "pts" ? `${b.remaining} pt${b.remaining === 1 ? "" : "s"}` : `${b.remaining} ${b.unit}`;
    return <Badge size="sm" color="blue" variant="light">{amount} from unlocking</Badge>;
  }
  return <Badge size="sm" color="gray" variant="light">Still early</Badge>;
}

/** Only the gates still unmet, soonest-to-close first -- reuses GateRow so the real value/required numbers and meter match every other mastery display in the app. */
function GapList({ gaps }) {
  if (gaps.length === 0) {
    return <Text size="xs" c="dimmed">Every gate on both nodes is met -- this cell is ready to move on.</Text>;
  }

  const shown = gaps.slice(0, 2);
  const hiddenCount = gaps.length - shown.length;

  return (
    <Stack gap={6}>
      {shown.map((g) => (
        <GateRow
          key={`${g.nodeId}-${g.gateKey}`}
          label={`${formatNodeName(g.nodeId)} ${GATE_LABELS[g.gateKey]}`}
          gate={{ value: g.value, required: g.required, ok: false, applicable: true }}
          format={g.gateKey === "accuracy" ? "percent" : "count"}
        />
      ))}
      {hiddenCount > 0 && (
        <Text size="xs" c="dimmed">+{hiddenCount} more gate{hiddenCount === 1 ? "" : "s"} open</Text>
      )}
    </Stack>
  );
}

/** current cell -> (once its gap closes) -> ranked next cell -> a dimmer, read-only preview one hop further. Never an override picker -- that stays in Settings. */
function ForwardChain({ fromCell, next, furtherOut }) {
  if (!next.top) {
    return <Text size="xs" c="dimmed">No adjacent cell ranked yet.</Text>;
  }

  return (
    <Group gap="xs" wrap="wrap" align="flex-start" mt={20} pt={10} style={{ borderTop: "1px dashed var(--cm-border)" }}>
      <Badge variant="light" color="cyan" size="sm">{splitCellLabel(fromCell)}</Badge>
      <IconArrowRight size={14} color="var(--cm-text-dimmed)" />
      <Stack gap={2}>
        <Badge color="green" size="sm">{splitCellLabel(next.top)}</Badge>
        {next.alt && <Text size="xs" c="dimmed">alt: {splitCellLabel(next.alt)}</Text>}
      </Stack>
      {furtherOut.length > 0 && (
        <>
          <IconArrowRight size={13} color="var(--cm-text-dimmed)" style={{ opacity: 0.5 }} />
          <Group gap={6}>
            {furtherOut.map((f) => (
              <Badge key={f.cell} variant="outline" color="gray" size="sm">{splitCellLabel(f.cell)}</Badge>
            ))}
          </Group>
        </>
      )}
    </Group>
  );
}

function RoadAheadCard({ activeCell, entry }) {
  const accuracy = windowedAccuracy(activeCell?.progress?.recent_results);
  const attempts = activeCell?.progress?.recent_results?.length ?? 0;
  const difficulty = activeCell?.progress?.current_difficulty ?? "easy";

  return (
    <Card withBorder p="md">
      <Group justify="space-between" mb={6} wrap="wrap">
        <Group gap="xs">
          <Text fw={700}>{splitCellLabel(entry.fromCell)}</Text>
          {activeCell?.role && (
            <Badge size="xs" color={activeCell.role === "primary" ? "green" : "violet"} variant="light">
              {activeCell.role}
            </Badge>
          )}
        </Group>
        <ImminenceBadge imminence={entry.imminence} />
      </Group>

      <Group gap={6} mb="sm">
        <Text size="xs" fw={600} tt="capitalize" c={DIFFICULTY_COLOR[difficulty] ?? "dimmed"}>{difficulty}</Text>
        {accuracy !== null && (
          <Text size="xs" c="dimmed">&middot; recent accuracy, last {attempts}: <b>{accuracy}%</b></Text>
        )}
      </Group>

      <GapList gaps={entry.gaps} />
      <ForwardChain fromCell={entry.fromCell} next={entry.next} furtherOut={entry.furtherOut} />
    </Card>
  );
}

/**
 * Only rendered while there's just 1 real active cell -- a genuine forward
 * projection of what the second one would be if concurrency promotes right
 * now, using the exact same candidate advanceActiveCells would actually
 * pick. Dashed border and "Projected" badge keep it visually distinct from
 * the real active-cell cards beside it; the 2 GateRow lines are the real
 * promotion trigger from cellSelection.js (attempts floor + accuracy
 * threshold), not a re-invented meter.
 */
function ProjectedSecondaryCard({ projected }) {
  return (
    <Card withBorder p="md" style={{ borderStyle: "dashed" }}>
      <Group justify="space-between" mb={6} wrap="wrap">
        <Group gap="xs">
          <IconSparkles size={16} color="var(--cm-text-dimmed)" />
          <Text fw={700} c="dimmed">{splitCellLabel(projected.projectedCell)}</Text>
          <Badge size="xs" color="gray" variant="outline">Projected</Badge>
        </Group>
        {projected.readyToPromote
          ? <Badge size="sm" color="green">Ready to activate</Badge>
          : <Badge size="sm" color="gray" variant="light">Not active yet</Badge>}
      </Group>

      <Text size="xs" c="dimmed" mb="sm">
        If a second cell activates alongside {splitCellLabel(projected.fromCell)}, this is the one the algorithm
        would pick -- based on {splitCellLabel(projected.fromCell)}&apos;s own recent performance below.
      </Text>

      <Stack gap={6}>
        <GateRow
          label="Attempts"
          gate={{ value: projected.attempts, required: projected.attemptsRequired, ok: projected.attemptsNeeded === 0, applicable: true }}
          format="count"
        />
        <GateRow
          label="Accuracy"
          gate={{ value: projected.accuracy, required: projected.accuracyThreshold, ok: projected.accuracyMet, applicable: true }}
          format="percent"
        />
      </Stack>
    </Card>
  );
}

/**
 * Learning Path's hero section: for each active cell, what's still unmet
 * and -- once it is -- which cell the algorithm ranks the learner into next,
 * plus a read-only one-hop-further preview. Forward-looking by design, so it
 * never re-shows the historical route (Settings' grid already has a path
 * overlay for that) and never lets you set an override (that stays in
 * Settings too) -- this page answers "if I close this gap, where do I go."
 * While there's only 1 real active cell, also projects what a second one
 * would be, so the 2-card layout isn't something you only ever see once
 * concurrency has already happened.
 */
export function RoadAhead({ activeCells, roadAhead, projectedSecondary }) {
  const entries = roadAhead || [];
  const activeCellByCell = new Map((activeCells || []).map((c) => [c.cell, c]));

  if (entries.length === 0) {
    return (
      <Card withBorder p="lg">
        <Text ta="center" c="dimmed">No active cells yet. Complete a session to get started!</Text>
      </Card>
    );
  }

  const showsTwoColumns = entries.length > 1 || !!projectedSecondary;

  return (
    <SimpleGrid cols={{ base: 1, lg: showsTwoColumns ? 2 : 1 }} spacing="md">
      {entries.map((entry) => (
        <RoadAheadCard key={entry.fromCell} activeCell={activeCellByCell.get(entry.fromCell)} entry={entry} />
      ))}
      {entries.length === 1 && projectedSecondary && (
        <ProjectedSecondaryCard projected={projectedSecondary} />
      )}
    </SimpleGrid>
  );
}

export default RoadAhead;
