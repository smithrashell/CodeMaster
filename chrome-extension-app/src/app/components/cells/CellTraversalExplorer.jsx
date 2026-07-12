import React from "react";
import { Card, Alert, Stack, Group, Title, Loader, Tooltip, Box, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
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

const HIGHLIGHT_DURATION_MS = 1200;

function LoadingCard({ title }) {
  return (
    <Group gap="xs" mb="md">
      <IconTarget size={20} />
      <Title order={4}>{title}</Title>
      <Group justify="center" p="xl" style={{ flex: 1 }}>
        <Loader size="md" />
      </Group>
    </Group>
  );
}

/**
 * Owns the grid's whole selection concept: one specific cell (clicking a
 * populated square) OR one DS/technique axis (clicking a row/column header)
 * -- never both at once, since the attempt-log panel below can only show
 * one target. Clicking a cell that's already active scrolls to and
 * flash-highlights its existing "Active" card instead of rendering a
 * duplicate panel below the grid.
 */
function useGridSelection(activeCells) {
  const [selectedCell, setSelectedCell] = React.useState(null);
  const [selectedAxis, setSelectedAxis] = React.useState(null); // { type: "ds"|"technique", id }
  const [highlightedCell, setHighlightedCell] = React.useState(null);
  const activeCellIds = React.useMemo(() => new Set((activeCells || []).map((c) => c.cell)), [activeCells]);

  const onSelectCell = (cellId) => {
    if (activeCellIds.has(cellId)) {
      document.getElementById(`active-cell-${cellId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedCell(cellId);
      setTimeout(() => setHighlightedCell(null), HIGHLIGHT_DURATION_MS);
      return;
    }
    setSelectedAxis(null);
    setSelectedCell(cellId);
  };

  const onSelectAxis = (type, id) => {
    setSelectedCell(null);
    // Clicking the already-selected row/column again clears it.
    setSelectedAxis((prev) => (prev?.type === type && prev?.id === id ? null : { type, id }));
  };

  return {
    selectedCell: activeCellIds.has(selectedCell) ? null : selectedCell,
    selectedAxis,
    highlightedCell,
    onSelectCell,
    onSelectAxis,
  };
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
 * width.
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

/**
 * The full DS x Technique cell-traversal experience (active cell detail,
 * up-next candidates with override picker, the annotated grid + real path
 * overlay, and a per-cell attempt log) -- shared body for every page that
 * wants to show "what am I practicing and why," not just the Settings grid.
 */
export function CellTraversalExplorer({
  title = "Focus Areas",
  tooltip = "Shows the DS x Technique cell(s) you're actively practicing. Chosen automatically based on mastery, performance, and adjacency.",
}) {
  const {
    traversalState, setTraversalState,
    loading, setLoading,
    error, setError,
    applyingOverride, setApplyingOverride,
  } = useCellTraversalState();

  const setters = { setTraversalState, setLoading, setError, setApplyingOverride };
  useCellTraversalLifecycle(setters);

  const { selectedCell, selectedAxis, highlightedCell, onSelectCell, onSelectAxis } =
    useGridSelection(traversalState?.activeCells);
  const selectedGridCell = traversalState?.grid?.find((c) => c.cell === selectedCell);

  // Selecting a row/column axis takes over the attempt log entirely --
  // no fallback to the active cell while an axis is selected.
  const cellForLog = !selectedAxis ? (selectedCell ?? traversalState?.activeCells?.[0]?.cell ?? null) : null;
  const [logDs, logTechnique] = cellForLog ? cellForLog.split("::") : [];
  const cellForLogLabel = cellForLog ? `${formatNodeName(logDs)} × ${formatNodeName(logTechnique)}` : null;

  const nodeForLog = selectedAxis ? { id: selectedAxis.id, nodeType: selectedAxis.type } : null;
  const nodeForLogLabel = selectedAxis ? formatNodeName(selectedAxis.id) : null;

  // Mobile-first: no top offset by default, only added once the viewport is
  // genuinely wide enough for the log to sit beside the grid instead of
  // wrapping below it. That point is much higher than the content's own
  // ~1300px grid + ~260px log width suggests, because AppLayout's fixed
  // 360px sidebar plus its 40px content padding eat into the viewport before
  // any of this component's own width is available -- a max-width query
  // against raw viewport width (no sidebar awareness) was the bug. Default
  // "not wide" is also the safe direction for the first render: it can only
  // ever be missing the offset when side-by-side (a minor visual nit), never
  // show a phantom 250px gap when actually stacked.
  const isWideEnoughForSideBySide = useMediaQuery("(min-width: 2100px)", undefined, { getInitialValueInEffect: false });

  if (loading) {
    return <LoadingCard title={title} />;
  }

  return (
    <Stack gap="md">
      <Group gap="xs">
        <IconTarget size={20} />
        <Title order={4}>{title}</Title>
        <Tooltip label={tooltip}>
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
        <Box style={{ flex: "0 1 auto", minWidth: 0, maxWidth: "100%" }}>
          <CellGrid
            grid={traversalState?.grid || []}
            path={traversalState?.path}
            selectedCell={selectedCell}
            onSelectCell={onSelectCell}
            selectedAxis={selectedAxis}
            onSelectAxis={onSelectAxis}
          />
        </Box>
        <CellAttemptLog
          cell={cellForLog}
          cellLabel={cellForLogLabel}
          node={nodeForLog}
          nodeLabel={nodeForLogLabel}
          sideBySide={isWideEnoughForSideBySide}
        />
      </Group>
    </Stack>
  );
}
