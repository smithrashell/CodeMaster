import { useState, useEffect, useCallback, useRef } from "react";
import { ChromeAPIErrorHandler } from "../../../shared/services/chrome/chromeAPIErrorHandler.js";
import logger from "../../../shared/utils/logging/logger.js";
// Note: Using Chrome messaging for all service calls to comply with extension architecture

/** Capitalizes and de-slugifies a DS/technique node id for display, e.g. "two pointers" -> "Two Pointers". "none" (the direct-cell sentinel, e.g. a problem solved by a DS's native operation with no technique layered on) reads as "Direct" rather than the literal string. */
export function formatNodeName(name) {
  if (!name) return "";
  if (name === "none") return "Direct";
  return name
    .split(/[-_ ]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Reshapes a clicked grid[] entry into the same shape CellDetailPanel
 * expects for an active cell -- one component renders both. `role` carries
 * through only if the clicked cell happens to also be active; `isExhausted`
 * can't be derived client-side (the trimmed grid payload doesn't carry
 * attempted_problem_ids), so CellDetailPanel simply omits that badge when
 * it's null.
 */
export function buildCellDetailFromGridCell(gridCell) {
  return {
    cell: gridCell.cell,
    role: gridCell.activeRole ?? null,
    cellStats: {
      cell: gridCell.cell,
      primary_ds: gridCell.primary_ds,
      primary_technique: gridCell.primary_technique,
      totalProblems: gridCell.totalProblems,
      cellStatus: gridCell.cellStatus,
    },
    progress: gridCell.progress ?? null,
    isMastered: !!gridCell.isMastered,
    isExhausted: null,
  };
}

export const useCellTraversalState = () => {
  const [traversalState, setTraversalState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [applyingOverride, setApplyingOverride] = useState(false);

  return {
    traversalState, setTraversalState,
    loading, setLoading,
    error, setError,
    applyingOverride, setApplyingOverride,
  };
};

export const loadCellTraversalState = async (setters) => {
  const { setLoading, setError, setTraversalState } = setters;
  setLoading(true);
  setError(null);

  try {
    const response = await ChromeAPIErrorHandler.sendMessageWithRetry({ type: "getCellTraversalState" });
    if (response?.result) {
      setTraversalState(response.result);
    } else {
      setError("Failed to load your active cells. Please try again.");
    }
  } catch (err) {
    logger.error("Error loading cell traversal state:", err);
    setError("Failed to load your active cells. Please try again.");
  } finally {
    setLoading(false);
  }
};

export const applyNextCellOverride = async (fromCell, toCell, setters) => {
  const { setApplyingOverride, setError } = setters;
  setApplyingOverride(true);
  setError(null);

  try {
    const response = await ChromeAPIErrorHandler.sendMessageWithRetry({
      type: "setNextCellOverride",
      fromCell,
      toCell,
    });
    if (!response?.result) {
      setError("Failed to save your pick. Please try again.");
      return;
    }
    await loadCellTraversalState(setters);
  } catch (err) {
    logger.error("Error applying next-cell override:", err);
    setError("Failed to save your pick. Please try again.");
  } finally {
    setApplyingOverride(false);
  }
};

export const clearNextCellOverride = async (fromCell, setters) => {
  const { setApplyingOverride, setError } = setters;
  setApplyingOverride(true);
  setError(null);

  try {
    await ChromeAPIErrorHandler.sendMessageWithRetry({ type: "clearNextCellOverride", fromCell });
    await loadCellTraversalState(setters);
  } catch (err) {
    logger.error("Error clearing next-cell override:", err);
    setError("Failed to clear your pick. Please try again.");
  } finally {
    setApplyingOverride(false);
  }
};

// Lifecycle hooks: load once on mount, refresh after every attempt
export const useCellTraversalLifecycle = (setters) => {
  const hasLoadedRef = useRef(false);

  const loadData = useCallback(async () => {
    if (hasLoadedRef.current) return;
    hasLoadedRef.current = true;
    await loadCellTraversalState(setters);
  }, [setters]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const handleAttemptRecorded = () => {
      loadCellTraversalState(setters);
    };
    window.addEventListener("cm:attempt-recorded", handleAttemptRecorded);
    return () => window.removeEventListener("cm:attempt-recorded", handleAttemptRecorded);
  }, [setters]);

  return { loadData };
};
