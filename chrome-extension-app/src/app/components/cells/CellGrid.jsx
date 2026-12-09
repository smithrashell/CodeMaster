import React, { useMemo, useState, useRef, useEffect, useCallback } from "react";
import { Box, Text, Button, Group } from "@mantine/core";
import { CellGridCell } from "./CellGridCell.jsx";
import { GridLegend } from "./GridLegend.jsx";
import { GridCaption, GridTip } from "./GridExplanation.jsx";
import { formatNodeName } from "./cellTraversalHelpers.js";
import { AXIS_SELECTION_BAND_STYLE } from "./cellStatusVisuals.js";

// Header row gets real height for the rotated technique labels (up to ~21 chars);
// data rows stay compact. A uniform row height here is what caused the earlier clipping bug.
const HEADER_ROW_HEIGHT = 150;
const DATA_ROW_HEIGHT = 36;
const LABEL_COLUMN_WIDTH = 160;
const TECHNIQUE_COLUMN_WIDTH = 44;
const GRID_GAP = 3;

// "none" (the direct-cell sentinel -- a ds::none or none::technique cell)
// deliberately never becomes a row/column here. Direct-use problems already
// surface through the normal row/column attempt log (a DS's primary_ds match
// already includes its ::none problems) -- see CellAttemptLog.jsx's
// direct-only toggle, which is where they're meant to be browsed instead.
export function buildAxes(grid) {
  const dsSet = new Set();
  const techniqueSet = new Set();
  grid.forEach((cell) => {
    if (cell.primary_ds !== "none") dsSet.add(cell.primary_ds);
    if (cell.primary_technique !== "none") techniqueSet.add(cell.primary_technique);
  });
  return {
    dsList: Array.from(dsSet).sort(),
    techniqueList: Array.from(techniqueSet).sort(),
  };
}

function ColumnHeaders({ techniqueList, hoveredTechnique, selectedAxis, onSelectAxis }) {
  return (
    <>
      <Box />
      {techniqueList.map((technique) => {
        const isSelected = selectedAxis?.type === "technique" && selectedAxis.id === technique;
        return (
          <Box
            key={technique}
            title={formatNodeName(technique)}
            onClick={() => onSelectAxis("technique", technique)}
            style={{
              writingMode: "vertical-rl",
              transform: "rotate(180deg)",
              fontSize: 13,
              fontWeight: technique === hoveredTechnique || isSelected ? 600 : 400,
              color: technique === hoveredTechnique || isSelected ? "var(--cm-text)" : "var(--cm-text-dimmed)",
              whiteSpace: "nowrap",
              display: "flex",
              alignItems: "flex-end",
              justifyContent: "center",
              paddingBottom: 6,
              cursor: "pointer",
              borderRadius: 4,
            }}
          >
            {formatNodeName(technique)}
          </Box>
        );
      })}
    </>
  );
}

/** One DS row: its clickable label plus every technique cell across that row. */
function DsRow({
  ds, techniqueList, cellByKey, hoveredDs, hoveredTechnique, selectedCell, selectedAxis,
  showPath, pathStopByCell, onSelectCell, onSelectAxis, onHover, onHoverEnd, registerCellRef,
}) {
  const isDsSelected = selectedAxis?.type === "ds" && selectedAxis.id === ds;

  return (
    <React.Fragment>
      <Box
        title={formatNodeName(ds)}
        onClick={() => onSelectAxis("ds", ds)}
        style={{
          fontSize: 14,
          fontWeight: ds === hoveredDs || isDsSelected ? 600 : 400,
          color: "var(--cm-text)",
          display: "flex",
          alignItems: "center",
          cursor: "pointer",
          borderRadius: 4,
          paddingLeft: 4,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {formatNodeName(ds)}
      </Box>
      {techniqueList.map((technique) => {
        const key = `${ds}::${technique}`;
        const cell = cellByKey.get(key) ?? { cell: key, isPopulated: false, primary_ds: ds, primary_technique: technique };
        return (
          <CellGridCell
            key={technique}
            cell={cell}
            isRowHovered={ds === hoveredDs}
            isColHovered={technique === hoveredTechnique}
            isSelected={cell.cell === selectedCell}
            pathStopNumber={showPath ? pathStopByCell.get(cell.cell) : undefined}
            onClick={onSelectCell}
            onHover={onHover}
            onHoverEnd={onHoverEnd}
            cellRef={registerCellRef}
          />
        );
      })}
    </React.Fragment>
  );
}

/** Computes cell-center coordinates for the route line, relative to the grid wrapper. */
function computePathLine(path, cellElsRef, wrapEl) {
  if (!path || path.length < 2 || !wrapEl) return null;
  const wrapRect = wrapEl.getBoundingClientRect();
  const pts = [];
  for (const stop of path) {
    const el = cellElsRef.current.get(stop.cell);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    pts.push({ x: r.left - wrapRect.left + r.width / 2, y: r.top - wrapRect.top + r.height / 2 });
  }
  if (pts.length < 2) return null;
  return "M " + pts.map((p) => `${p.x} ${p.y}`).join(" L ");
}

/**
 * One continuous translucent strip over an entire selected DS row or
 * technique column (including its own header label) -- a single overlay,
 * not a style repeated per cell. Deliberately `position: absolute` (pixel
 * math against the same fixed track-size constants the grid template uses),
 * NOT a CSS Grid item placed via gridRow/gridColumn -- an item placed inside
 * this grid, even DOM-ordered last, still gets folded into the browser's
 * auto-placement pass alongside every auto-placed cell/label, which shifted
 * every later auto-placed row by one cell (a cascading "diagonal" offset).
 * `position: absolute` removes it from grid layout entirely, same trick the
 * path-line SVG below already uses. Pointer events disabled so clicks still
 * reach the cells/label underneath.
 */
function AxisSelectionBand({ selectedAxis, dsList, techniqueList }) {
  if (!selectedAxis) return null;

  if (selectedAxis.type === "ds") {
    const rowIndex = dsList.indexOf(selectedAxis.id);
    if (rowIndex === -1) return null;
    const top = HEADER_ROW_HEIGHT + rowIndex * DATA_ROW_HEIGHT + (rowIndex + 1) * GRID_GAP;
    return (
      <Box
        style={{
          position: "absolute",
          top,
          left: 0,
          right: 0,
          height: DATA_ROW_HEIGHT,
          zIndex: 5,
          ...AXIS_SELECTION_BAND_STYLE,
        }}
      />
    );
  }

  const colIndex = techniqueList.indexOf(selectedAxis.id);
  if (colIndex === -1) return null;
  const left = LABEL_COLUMN_WIDTH + colIndex * TECHNIQUE_COLUMN_WIDTH + (colIndex + 1) * GRID_GAP;
  return (
    <Box
      style={{
        position: "absolute",
        left,
        top: 0,
        bottom: 0,
        width: TECHNIQUE_COLUMN_WIDTH,
        zIndex: 5,
        ...AXIS_SELECTION_BAND_STYLE,
      }}
    />
  );
}

/** The full DS x Technique matrix: 14 rows x 26 columns, sparse cells dimmed, active cell(s) highlighted, hover/click/route interactive. */
export function CellGrid({ grid, selectedCell, onSelectCell, selectedAxis, onSelectAxis, path }) {
  const [hoveredDs, setHoveredDs] = useState(null);
  const [hoveredTechnique, setHoveredTechnique] = useState(null);
  const [showPath, setShowPath] = useState(false);
  const [pathD, setPathD] = useState(null);

  const { dsList, techniqueList } = useMemo(() => buildAxes(grid), [grid]);
  const cellByKey = useMemo(
    () => new Map(grid.map((cell) => [`${cell.primary_ds}::${cell.primary_technique}`, cell])),
    [grid]
  );
  const pathStopByCell = useMemo(() => {
    const map = new Map();
    (path || []).forEach((stop, i) => map.set(stop.cell, i + 1));
    return map;
  }, [path]);

  const wrapRef = useRef(null);
  const cellElsRef = useRef(new Map());
  const registerCellRef = useCallback((cellId, el) => {
    if (el) cellElsRef.current.set(cellId, el);
    else cellElsRef.current.delete(cellId);
  }, []);

  useEffect(() => {
    setPathD(showPath ? computePathLine(path, cellElsRef, wrapRef.current) : null);
    if (!showPath) return;
    const recompute = () => setPathD(computePathLine(path, cellElsRef, wrapRef.current));
    window.addEventListener("resize", recompute);
    return () => window.removeEventListener("resize", recompute);
  }, [showPath, path, grid]);

  const handleHover = (ds, technique) => {
    setHoveredDs(ds);
    setHoveredTechnique(technique);
  };
  const handleHoverEnd = () => {
    setHoveredDs(null);
    setHoveredTechnique(null);
  };

  return (
    <Box>
      <Text size="sm" fw={500} mb={4}>DS × Technique Grid</Text>
      <GridCaption />
      <Group justify="space-between" align="flex-end" mb="sm" wrap="wrap">
        <GridLegend />
        {path && path.length > 0 && (
          <Button
            size="xs"
            variant={showPath ? "filled" : "light"}
            color="orange"
            onClick={() => setShowPath((s) => !s)}
          >
            {showPath ? "Hide my route" : `Show my route (${path.length} stops)`}
          </Button>
        )}
      </Group>
      <Box style={{ overflowX: "auto", paddingRight: 15 }}>
        <Box
          ref={wrapRef}
          style={{
            position: "relative",
            display: "grid",
            gridTemplateColumns: `160px repeat(${techniqueList.length}, 44px)`,
            gridTemplateRows: `${HEADER_ROW_HEIGHT}px repeat(${dsList.length}, ${DATA_ROW_HEIGHT}px)`,
            gap: 3,
            paddingBottom: 8,
          }}
        >
          <ColumnHeaders
            techniqueList={techniqueList}
            hoveredTechnique={hoveredTechnique}
            selectedAxis={selectedAxis}
            onSelectAxis={onSelectAxis}
          />

          {dsList.map((ds) => (
            <DsRow
              key={ds}
              ds={ds}
              techniqueList={techniqueList}
              cellByKey={cellByKey}
              hoveredDs={hoveredDs}
              hoveredTechnique={hoveredTechnique}
              selectedCell={selectedCell}
              selectedAxis={selectedAxis}
              showPath={showPath}
              pathStopByCell={pathStopByCell}
              onSelectCell={onSelectCell}
              onSelectAxis={onSelectAxis}
              onHover={handleHover}
              onHoverEnd={handleHoverEnd}
              registerCellRef={registerCellRef}
            />
          ))}

          <AxisSelectionBand selectedAxis={selectedAxis} dsList={dsList} techniqueList={techniqueList} />

          {showPath && pathD && (
            <svg style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "visible" }}>
              <path d={pathD} fill="none" stroke="var(--cm-accent)" strokeWidth="2.2" strokeDasharray="6 5" strokeLinecap="round" opacity="0.8" />
            </svg>
          )}
        </Box>
      </Box>
      <GridTip />
    </Box>
  );
}
