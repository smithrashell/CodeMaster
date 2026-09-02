import React, { useState } from "react";
import { Card, Group, Text, Button, Loader, Stack } from "@mantine/core";
import { IconTarget, IconSettings } from "@tabler/icons-react";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
} from "../cells/cellTraversalHelpers.js";
import { FocusNodeRow } from "./FocusNodeRow.jsx";
import { collectActiveFocusNodes } from "../cells/nodeMasteryStats.js";

/**
 * Overview-page focus display: one individual card per DS/technique node
 * currently in play across the active cell(s) -- 2 cards for a normal
 * paired cell, 1 for a direct-use cell (its "none" axis isn't a real node,
 * so it never gets a phantom card). Replaces both the old flat-tag
 * FocusAreasDisplay and the later combined-cell-card version of this
 * component.
 *
 * Rows are FocusNodeRow, this card's own component -- NOT the Node Mastery
 * page's NodeMasteryRow, which these started out sharing. That sharing meant
 * a header redesign aimed at this card's full-width container silently
 * changed the Node Mastery page too; see FocusNodeRow's own notes for why the
 * two containers want different header densities.
 *
 * A plain full-width Stack, deliberately. An earlier pass laid these out as
 * a wrapping multi-column grid to hide the dead space in a sparse row
 * header, but that only worked while every row was collapsed: the expanded
 * one had to span the full grid width for its detail panel, so clicking a
 * card snapped the whole layout back to the wide, gappy shape the grid was
 * working around. FocusNodeRow's header now holds its shape at full width, so
 * the grid has nothing left to fix and the list no longer re-flows on click.
 */
export function ActiveCellsOverviewCard({ onNavigateToSettings }) {
  const cellState = useCellTraversalState();
  useCellTraversalLifecycle(cellState);
  const [expanded, setExpanded] = useState(() => new Set());

  const toggleExpanded = (nodeId) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const { traversalState, loading, error } = cellState;
  const activeCells = traversalState?.activeCells;
  const nodeGates = traversalState?.nodeGates;
  const focusNodes = activeCells ? collectActiveFocusNodes(activeCells) : [];

  return (
    <Card withBorder>
      <Group gap="xs" mb="md" justify="space-between">
        <Group gap="xs">
          <IconTarget size={16} />
          <Text size="sm" fw={500}>Current Focus Areas</Text>
        </Group>
        {onNavigateToSettings && (
          <Button size="xs" variant="subtle" onClick={onNavigateToSettings}>
            Configure Next Session
          </Button>
        )}
      </Group>

      {loading ? (
        <Group justify="center" p="md">
          <Loader size="sm" />
        </Group>
      ) : error ? (
        <Text size="sm" c="red">{error}</Text>
      ) : focusNodes.length === 0 ? (
        <>
          <Text size="sm" mb="xs">No active session focus</Text>
          <Text size="xs" mb="md">
            Start a practice session to see current focus areas, or configure focus areas for your next session
          </Text>
          {onNavigateToSettings && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconSettings size={14} />}
              onClick={onNavigateToSettings}
            >
              Set Focus for Next Session
            </Button>
          )}
        </>
      ) : (
        <Stack gap="xs">
          {focusNodes.map(({ nodeId, nodeType }) => (
            <FocusNodeRow
              key={nodeId}
              nodeId={nodeId}
              nodeType={nodeType}
              nodeGate={nodeGates?.[nodeId]}
              isExpanded={expanded.has(nodeId)}
              onToggle={() => toggleExpanded(nodeId)}
            />
          ))}
        </Stack>
      )}
    </Card>
  );
}
