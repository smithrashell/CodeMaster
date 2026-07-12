import { IconCheck, IconTarget, IconPointFilled } from "@tabler/icons-react";

/**
 * cellStatusVisuals — the single source of truth for how a grid cell's
 * status and population density map to color/icon/size, shared by
 * CellGridCell (per-cell render) and GridLegend (the fixed legend key), so
 * the two can never drift apart. Status is never color-alone: every status
 * below pairs a fill with an icon (except "not started," which has nothing
 * to signal beyond its own presence).
 *
 * Visual model: every cell is a neutral outer shell; populated cells get an
 * inner square whose SIZE reflects how many problems live in that cell (no
 * hover needed to sense density) and whose COLOR reflects status. An
 * unpopulated cell gets no inner square at all -- the shell alone, faint.
 */

export const CELL_STATUS = {
  NO_DATA: "no_data",
  UNATTEMPTED: "unattempted",
  IN_PROGRESS: "in_progress",
  MASTERED: "mastered",
  ACTIVE_PRIMARY: "active_primary",
  ACTIVE_SECONDARY: "active_secondary",
};

/** Which status a grid cell (or the active-cell equivalent) currently shows. */
export function resolveCellStatus(cell) {
  if (!cell.isPopulated) return CELL_STATUS.NO_DATA;
  if (cell.isActive) return cell.activeRole === "primary" ? CELL_STATUS.ACTIVE_PRIMARY : CELL_STATUS.ACTIVE_SECONDARY;
  if (cell.isMastered) return CELL_STATUS.MASTERED;
  if (cell.hasBeenAttempted) return CELL_STATUS.IN_PROGRESS;
  return CELL_STATUS.UNATTEMPTED;
}

/** Which of 4 density tiers a cell's problem pool falls into -- same thresholds as the layout-comparison mockup. */
export function resolveDensityTier(totalProblems) {
  if (totalProblems >= 80) return "xl";
  if (totalProblems >= 30) return "l";
  if (totalProblems >= 10) return "m";
  return "s";
}

/** Inset (px) of the inner square within a 44x36 cell for each density tier -- smaller inset = bigger, more visible square. */
export const DENSITY_TIER_INSET = { xl: 3, l: 7, m: 11, s: 15 };

// On-fill icon color: every fill below is mid-to-high saturation -- white
// reads reliably against them in both themes. Flagged for a visual check in
// both light/dark once loaded in-browser (no --cm-* "on-fill" text token
// exists yet to derive this from).
const ON_FILL_ICON_COLOR = "#ffffff";

export const CELL_STATUS_VISUALS = {
  [CELL_STATUS.NO_DATA]: {
    label: "No problems classified",
    shellBackground: "var(--cm-bg-tertiary)",
    shellOpacity: 0.18,
    shellBorder: "1px solid transparent",
    fill: null,
    icon: null,
  },
  [CELL_STATUS.UNATTEMPTED]: {
    label: "Not started",
    shellBackground: "var(--cm-card-bg)",
    shellBorder: "1px solid var(--cm-border)",
    fill: "var(--cm-bg-quaternary)",
    icon: null,
  },
  [CELL_STATUS.IN_PROGRESS]: {
    label: "In progress",
    shellBackground: "var(--cm-card-bg)",
    shellBorder: "1px solid var(--cm-border)",
    fill: "var(--cm-table-mastery-medium)",
    icon: IconPointFilled,
    iconColor: ON_FILL_ICON_COLOR,
  },
  [CELL_STATUS.MASTERED]: {
    label: "Mastered",
    shellBackground: "var(--cm-card-bg)",
    shellBorder: "1px solid var(--cm-border)",
    fill: "var(--cm-table-mastery-good)",
    icon: IconCheck,
    iconColor: ON_FILL_ICON_COLOR,
  },
  [CELL_STATUS.ACTIVE_PRIMARY]: {
    label: "Active now (primary)",
    shellBackground: "var(--cm-card-bg)",
    shellBorder: "2px solid var(--cm-accent)",
    fill: "var(--cm-accent)",
    icon: IconTarget,
    iconColor: ON_FILL_ICON_COLOR,
  },
  [CELL_STATUS.ACTIVE_SECONDARY]: {
    label: "Active now (secondary)",
    shellBackground: "var(--cm-card-bg)",
    shellBorder: "2px solid var(--cm-chart-info)",
    fill: "var(--cm-chart-info)",
    icon: IconTarget,
    iconColor: ON_FILL_ICON_COLOR,
  },
};

/**
 * Style for the single translucent overlay band that highlights an entire
 * selected DS row or technique column -- one continuous strip (including its
 * header label) rather than a glow repeated on each individual cell. A soft
 * blurred glow, deliberately no hard border/outline -- a solid edge line
 * would cut visibly across the header label's text sitting in the same grid
 * cell. Sits above the cells as a CSS Grid item spanning the full row/column
 * (see CellGrid.jsx), light enough that cell fills/icons/text still show
 * through, `pointerEvents: none` so clicks pass through to the cells
 * underneath. Fixed yellow (not a --cm-* token) since it needs to read as
 * "selected" against every cell status color (green/blue/accent fills) in
 * both themes.
 */
export const AXIS_SELECTION_BAND_STYLE = {
  backgroundColor: "rgba(250, 176, 5, 0.14)",
  boxShadow: "0 0 20px 6px rgba(250, 176, 5, 0.4)",
  borderRadius: 8,
  pointerEvents: "none",
};

export const CELL_STATUS_ORDER = [
  CELL_STATUS.ACTIVE_PRIMARY,
  CELL_STATUS.ACTIVE_SECONDARY,
  CELL_STATUS.MASTERED,
  CELL_STATUS.IN_PROGRESS,
  CELL_STATUS.UNATTEMPTED,
  CELL_STATUS.NO_DATA,
];
