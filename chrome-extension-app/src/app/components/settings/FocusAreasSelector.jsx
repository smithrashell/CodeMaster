import React from "react";
import { Card, Alert, Stack, Group, Title, Loader, Tooltip, Box, Text } from "@mantine/core";
import { IconTarget, IconInfoCircle, IconClick } from "@tabler/icons-react";
import {
  useCellTraversalState,
  useCellTraversalLifecycle,
  applyNextCellOverride,
  clearNextCellOverride,
  buildCellDetailFromGridCell,
  formatNodeName,
} from "./cellTraversalHelpers.js";
import { ActiveCellDetail } from "./ActiveCellDetail.jsx";
import { UpNextCandidates } from "./UpNextCandidates.jsx";
import { CellGrid } from "./CellGrid.jsx";
import { CellDetailPanel } from "./CellDetailPanel.jsx";
import { CellAttemptLog } from "./CellAttemptLog.jsx";
// Note: Using Chrome messaging for all service calls to comply with extension architecture
// All database access goes through background script

const HIGHLIGHT_DURATION_MS = 1200;

function LoadingCard() {
  return (
    <Card withBorder p="md">
      <Group gap="xs" mb="md">
        <IconTarget size={20} />
        <Title order={4}>Focus Areas</Title>
      </Group>
      <Group justify="center" p="xl">
        <Loader size="md" />
      </Group>
    </Card>
  );
}

/**
 * Clicking a cell that's already one of the active cells scrolls to and
 * flash-highlights its existing "Active" card instead of rendering a
 * duplicate panel below the grid.
 */
function useCellSelection(activeCells) {
  const [selectedCell, setSelectedCell] = React.useState(null);
  const [highlightedCell, setHighlightedCell] = React.useState(null);
  const activeCellIds = React.useMemo(() => new Set((activeCells || []).map((c) => c.cell)), [activeCells]);

  const onSelectCell = (cellId) => {
    if (activeCellIds.has(cellId)) {
      document.getElementById(`active-cell-${cellId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedCell(cellId);
      setTimeout(() => setHighlightedCell(null), HIGHLIGHT_DURATION_MS);
      return;
    }
    setSelectedCell(cellId);
  };

  return { selectedCell: activeCellIds.has(selectedCell) ? null : selectedCell, highlightedCell, onSelectCell };
}

/** Shown in place of the Selected card until the user actually clicks a cell -- keeps the Active card at a stable half-width instead of stretching to fill the row. */
function SelectionPlaceholder() {
  return (
    <Card withBorder p="sm" style={{ width: "100%", height: "100%" }}>
      <Stack justify="center" align="center" gap={6} style={{ height: "100%", minHeight: 140 }}>
        <IconClick size={22} color="var(--cm-text-dimmed)" />
        <Text size="sm" c="dimmed" ta="center">Select a cell to see its mastery stats</Text>
      </Stack>
    </Card>
  );
}

/**
 * Every active cell (1 or 2, depending on concurrency) plus the Selected
 * card (or a placeholder until one is picked) -- one card each, all equal
 * width. Mantine's Group `grow` gives every child equal flex-basis, so 1
 * active + placeholder is 2 equal cards, 2 active + a selection is 3, etc. --
 * the math isn't hardcoded to "2 boxes," it just reflects however many
 * cards actually exist right now.
 */
function TopCellPanels({ activeCells, nodeGates, highlightedCell, selectedGridCell }) {
  return (
    <Group grow align="stretch" gap="md" wrap="wrap">
      <ActiveCellDetail activeCells={activeCells} nodeGates={nodeGates} highlightedCell={highlightedCell} />
      <Box style={{ minWidth: 320 }}>
        {selectedGridCell
          ? <CellDetailPanel detail={buildCellDetailFromGridCell(selectedGridCell)} nodeGates={nodeGates} title="Selected" />
          : <SelectionPlaceholder />}
      </Box>
    </Group>
  );
}

export function FocusAreasSelector() {
  const {
    traversalState, setTraversalState,
    loading, setLoading,
    error, setError,
    applyingOverride, setApplyingOverride,
  } = useCellTraversalState();

  const setters = { setTraversalState, setLoading, setError, setApplyingOverride };
  useCellTraversalLifecycle(setters);

  const { selectedCell, highlightedCell, onSelectCell } = useCellSelection(traversalState?.activeCells);
  const selectedGridCell = traversalState?.grid?.find((c) => c.cell === selectedCell);

  const cellForLog = selectedCell ?? traversalState?.activeCells?.[0]?.cell ?? null;
  const [logDs, logTechnique] = cellForLog ? cellForLog.split("::") : [];
  const cellForLogLabel = cellForLog ? `${formatNodeName(logDs)} × ${formatNodeName(logTechnique)}` : null;

  if (loading) {
    return <LoadingCard />;
  }

  return (
    <Card withBorder p="md">
      <Stack gap="md">
        <Group gap="xs">
          <IconTarget size={20} />
          <Title order={4}>Focus Areas</Title>
          <Tooltip label="Shows the DS x Technique cell(s) you're actively practicing. Chosen automatically based on mastery, performance, and adjacency.">
            <IconInfoCircle size={16} style={{ cursor: "help" }} />
          </Tooltip>
        </Group>

        {error && (
          <Alert color="red" variant="light">{error}</Alert>
        )}

        <TopCellPanels
          activeCells={traversalState?.activeCells}
          nodeGates={traversalState?.nodeGates}
          highlightedCell={highlightedCell}
          selectedGridCell={selectedGridCell}
        />

        <UpNextCandidates
          upNextCandidates={traversalState?.upNextCandidates}
          onPick={(fromCell, toCell) => applyNextCellOverride(fromCell, toCell, setters)}
          onClear={(fromCell) => clearNextCellOverride(fromCell, setters)}
          applyingOverride={applyingOverride}
        />

        <Group align="flex-start" gap="lg" wrap="wrap">
          <Box style={{ flexShrink: 0 }}>
            <CellGrid
              grid={traversalState?.grid || []}
              path={traversalState?.path}
              selectedCell={selectedCell}
              onSelectCell={onSelectCell}
            />
          </Box>
          <CellAttemptLog cell={cellForLog} cellLabel={cellForLogLabel} />
        </Group>
      </Stack>
    </Card>
  );
}
