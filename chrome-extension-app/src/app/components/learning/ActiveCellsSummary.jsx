import React from "react";
import { Card, Title, Text, Stack, Group, Badge } from "@mantine/core";
import { formatNodeName } from "../cells/cellTraversalHelpers.js";

/** Learning Path's compact replacement for the old flat-tag CurrentFocusAreas card. */
export function ActiveCellsSummary({ activeCells }) {
  const cells = activeCells || [];

  return (
    <Card withBorder p="lg" h={280}>
      <Title order={4} mb="md">Active Cells</Title>
      <Stack gap="md">
        {cells.map((cell) => {
          const [ds, technique] = cell.cell.split("::");
          return (
            <Group key={cell.cell} justify="space-between" wrap="nowrap">
              <Group gap="xs" wrap="nowrap">
                <Text fw={500} truncate>{formatNodeName(ds)} × {formatNodeName(technique)}</Text>
                {cell.role && (
                  <Badge size="xs" color={cell.role === "primary" ? "green" : "violet"} variant="light">
                    {cell.role}
                  </Badge>
                )}
              </Group>
              <Text size="sm" c="dimmed">
                {cell.progress?.current_difficulty ?? "easy"}
              </Text>
            </Group>
          );
        })}
        {cells.length === 0 && (
          <Text ta="center">No active cells yet. Complete a session to get started!</Text>
        )}
      </Stack>
    </Card>
  );
}

export default ActiveCellsSummary;
