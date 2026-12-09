import React from "react";
import { Tooltip, Box } from "@mantine/core";
import { formatNodeName } from "./cellTraversalHelpers.js";
import {
  resolveCellStatus,
  resolveDensityTier,
  DENSITY_TIER_INSET,
  CELL_STATUS_VISUALS,
  CELL_STATUS,
} from "./cellStatusVisuals.js";

function buildTooltipLabel(cell) {
  const name = `${formatNodeName(cell.primary_ds)} × ${formatNodeName(cell.primary_technique)}`;
  if (!cell.isPopulated) return `${name} — no problems classified`;
  return `${name} — ${cell.totalProblems} problems`;
}

function getShellStyle(visual, { isRowHovered, isColHovered, isSelected, status }) {
  const isDarkMode = document.body?.getAttribute("data-theme") === "dark";
  const style = {
    backgroundColor: visual.shellBackground,
    opacity: visual.shellOpacity ?? 1,
    border: visual.shellBorder,
  };
  if ((isRowHovered || isColHovered) && status !== CELL_STATUS.NO_DATA) {
    style.filter = isDarkMode ? "brightness(1.2)" : "brightness(1.12)";
  }
  if (isSelected) {
    style.outline = "2px solid var(--cm-accent)";
    style.outlineOffset = "1px";
  }
  return style;
}

/**
 * One cell in the DS x Technique grid: a neutral shell, plus (for populated
 * cells) an inner square sized by problem-pool density and colored by
 * status -- so density reads at a glance, no hover needed. Hover/selection/
 * path overlays, clickable when populated.
 */
export function CellGridCell({
  cell, isRowHovered, isColHovered, isSelected, pathStopNumber, onClick, onHover, onHoverEnd, cellRef,
}) {
  const status = resolveCellStatus(cell);
  const visual = CELL_STATUS_VISUALS[status];
  const Icon = visual.icon;
  const onPath = !!pathStopNumber;
  const inset = cell.isPopulated ? DENSITY_TIER_INSET[resolveDensityTier(cell.totalProblems)] : null;

  const shellStyle = {
    position: "relative",
    width: 44,
    height: 36,
    borderRadius: 4,
    cursor: cell.isPopulated ? "pointer" : "default",
    transition: "outline 0.1s ease",
    ...getShellStyle(visual, { isRowHovered, isColHovered, isSelected, status }),
  };
  if (onPath) {
    shellStyle.border = "2px solid var(--cm-accent)";
  }

  return (
    <Tooltip label={buildTooltipLabel(cell)} withinPortal>
      <Box
        ref={(el) => cellRef?.(cell.cell, el)}
        style={shellStyle}
        onClick={cell.isPopulated ? () => onClick(cell.cell) : undefined}
        onMouseEnter={() => onHover?.(cell.primary_ds, cell.primary_technique)}
        onMouseLeave={() => onHoverEnd?.()}
      >
        {visual.fill && (
          <Box
            style={{
              position: "absolute",
              inset,
              borderRadius: 3,
              backgroundColor: visual.fill,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {Icon && <Icon size={13} color={visual.iconColor} />}
          </Box>
        )}
        {onPath && (
          <Box
            style={{
              position: "absolute", top: -7, left: -7, width: 16, height: 16, borderRadius: "50%",
              backgroundColor: "var(--cm-accent)", color: "#ffffff", fontSize: 9, fontWeight: 700,
              display: "flex", alignItems: "center", justifyContent: "center", zIndex: 2,
              boxShadow: "0 1px 3px rgba(0,0,0,.3)",
            }}
          >
            {pathStopNumber}
          </Box>
        )}
      </Box>
    </Tooltip>
  );
}
