/**
 * Reason Details Renderer Component
 * Renders the unified selection-reason details shape (cellId, cellLabel,
 * isActiveCell, dsCloseness, techniqueCloseness, isCompound, chainReady,
 * currentDifficulty, daysSinceLastAttempt, recentFailures, connectedProblems)
 * problemReasoningService.js now produces for every selectionReason.type --
 * one renderer instead of 9 near-duplicate per-type components.
 */
import React from 'react';

const DETAIL_STYLE = {
  fontSize: "13px",
  color: "rgba(255, 255, 255, 0.8)",
  lineHeight: "1.4",
};

const DETAIL_ITEM_STYLE = {
  marginBottom: "6px",
};

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : str;
}

/**
 * Main Reason Details Renderer
 */
export function ReasonDetailsRenderer({ details }) {
  if (!details) return null;

  const {
    cellLabel,
    isActiveCell,
    dsCloseness,
    techniqueCloseness,
    isCompound,
    chainReady,
    currentDifficulty,
    daysSinceLastAttempt,
    recentFailures,
    connectedProblems,
  } = details;

  const bestCloseness = Math.max(dsCloseness || 0, techniqueCloseness || 0);

  return (
    <div style={DETAIL_STYLE}>
      {cellLabel && (
        <div style={DETAIL_ITEM_STYLE}>
          🧩 <strong>Cell:</strong> {cellLabel} {isActiveCell ? "(active)" : "(adjacent)"}
        </div>
      )}
      {currentDifficulty && (
        <div style={DETAIL_ITEM_STYLE}>
          📈 <strong>Current Difficulty:</strong> {capitalize(currentDifficulty)}
        </div>
      )}
      {bestCloseness > 0 && (
        <div style={DETAIL_ITEM_STYLE}>
          🎯 <strong>Mastery Closeness:</strong> {Math.round(bestCloseness * 100)}%
        </div>
      )}
      {isCompound && (
        <div style={DETAIL_ITEM_STYLE}>
          🔗 <strong>Compound Problem:</strong> {chainReady ? "Chain-ready" : "Chain-cold (stretch problem)"}
        </div>
      )}
      {connectedProblems > 0 && (
        <div style={DETAIL_ITEM_STYLE}>
          🌉 <strong>Connected Problems:</strong> {connectedProblems}
        </div>
      )}
      {daysSinceLastAttempt !== null && daysSinceLastAttempt !== undefined && (
        <div style={DETAIL_ITEM_STYLE}>
          ⏰ <strong>Last Attempt:</strong> {daysSinceLastAttempt} day{daysSinceLastAttempt === 1 ? "" : "s"} ago
        </div>
      )}
      {recentFailures > 0 && (
        <div>
          💪 <strong>Recent Struggles:</strong> {recentFailures} unsuccessful attempt{recentFailures === 1 ? "" : "s"}
        </div>
      )}
    </div>
  );
}

export default ReasonDetailsRenderer;
