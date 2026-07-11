import React from "react";
import { Box } from "@mantine/core";
import { CellDetailPanel } from "./CellDetailPanel.jsx";

/**
 * One card per active cell (1 or 2, depending on concurrency) -- rendered as
 * a Fragment, not a Stack, so each active cell becomes its own flex item
 * alongside the Selected card in the parent Group. With 2 concurrent active
 * cells + a selection, that's 3 equal-width cards side by side, not 2
 * stacked active cards squeezed into one half-width column. Each card is
 * wrapped with a stable DOM id so a grid click on an already-active cell can
 * scroll here and flash-highlight it instead of rendering a duplicate panel.
 */
export function ActiveCellDetail({ activeCells, nodeGates, highlightedCell }) {
  if (!activeCells || activeCells.length === 0) return null;

  return (
    <>
      {activeCells.map((detail) => (
        <Box
          id={`active-cell-${detail.cell}`}
          key={detail.cell}
          style={{
            minWidth: 320,
            ...(highlightedCell === detail.cell
              ? { boxShadow: "0 0 0 3px var(--cm-accent)", borderRadius: 8, transition: "box-shadow 0.3s ease" }
              : { transition: "box-shadow 0.3s ease" }),
          }}
        >
          <CellDetailPanel
            detail={detail}
            nodeGates={nodeGates}
            title={activeCells.length > 1 ? `Active — ${detail.role === "primary" ? "Primary" : "Secondary"}` : "Active"}
          />
        </Box>
      ))}
    </>
  );
}
