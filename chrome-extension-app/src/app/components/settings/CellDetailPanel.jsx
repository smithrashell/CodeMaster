import React from "react";
import { Card, Group, Badge, Text, SimpleGrid } from "@mantine/core";
import { IconTrophy } from "@tabler/icons-react";
import { NodeGatesPanel } from "./NodeGatesPanel.jsx";
import { formatNodeName } from "./cellTraversalHelpers.js";

function windowedAccuracy(recentResults) {
  if (!Array.isArray(recentResults) || recentResults.length === 0) return null;
  return Math.round((recentResults.filter(Boolean).length / recentResults.length) * 100);
}

function DetailHeader({ detail }) {
  const dsName = formatNodeName(detail.cellStats?.primary_ds);
  const techniqueName = formatNodeName(detail.cellStats?.primary_technique);

  return (
    <Group justify="space-between" mb="xs" wrap="wrap">
      <Group gap="xs">
        <Text fw={500}>{dsName} × {techniqueName}</Text>
        {detail.role && (
          <Badge size="sm" color={detail.role === "primary" ? "green" : "violet"} variant="light">
            {detail.role === "primary" ? "Primary" : "Secondary"}
          </Badge>
        )}
      </Group>
      <Group gap={6}>
        {detail.isMastered && (
          <Badge size="sm" color="green" leftSection={<IconTrophy size={12} />}>Topped out</Badge>
        )}
        {detail.isExhausted && !detail.isMastered && (
          <Badge size="sm" color="yellow">Exhausted</Badge>
        )}
      </Group>
    </Group>
  );
}

/**
 * Shared rendering for BOTH an active cell and a clicked (arbitrary) grid
 * cell: header, cell-scoped recent accuracy, and the 4-gate DS/technique
 * mastery breakdown -- explicitly separated so the two different-scope
 * percentages (this cell's recent performance vs. long-run node mastery)
 * are never shown as if they were the same number.
 */
export function CellDetailPanel({ detail, nodeGates, title }) {
  const accuracy = windowedAccuracy(detail.progress?.recent_results);
  const attempts = detail.progress?.recent_results?.length ?? 0;
  const dsGate = nodeGates?.[detail.cellStats?.primary_ds] ?? null;
  const techniqueGate = nodeGates?.[detail.cellStats?.primary_technique] ?? null;

  return (
    <Card withBorder p="sm" style={{ width: "100%", height: "100%" }}>
      {title && <Text size="xs" fw={600} c="dimmed" mb={4}>{title}</Text>}
      <DetailHeader detail={detail} />

      <Text size="sm" mb={4}>
        Difficulty: <Text component="span" fw={500}>{detail.progress?.current_difficulty ?? "easy"}</Text>
      </Text>
      {accuracy !== null && (
        <Text size="xs" c="dimmed" mb="sm">
          Recent accuracy (this cell, last {attempts} attempts): <Text component="span" fw={500}>{accuracy}%</Text>
        </Text>
      )}

      <Text size="xs" c="dimmed" mb="sm">
        Gates below track long-run mastery per Data Structure / Technique — a different scope than this cell&apos;s recent accuracy above.
      </Text>

      <SimpleGrid cols={2} spacing="md">
        <NodeGatesPanel label={detail.cellStats?.primary_ds} nodeGate={dsGate} />
        <NodeGatesPanel label={detail.cellStats?.primary_technique} nodeGate={techniqueGate} />
      </SimpleGrid>
    </Card>
  );
}
