/**
 * Helper functions for FloatingHintButton component
 */

import { DEFAULT_HINT_LIMITS } from '../problem/revealBudget.js';

/**
 * Hint-ladder allowance for the current session.
 *
 * The mode name is authoritative; interviewConfig only refines it. The guard
 * used to bail out on `!interviewConfig` and return an UNLIMITED allowance —
 * so a full-interview session whose config never reached the client got a
 * hint ladder with no cap at all, in the one mode defined by having none.
 * Only a genuinely non-interview session short-circuits now; anything else
 * falls back to what its mode permits.
 */
export const calculateInterviewRestrictions = (interviewConfig, sessionType, hintsUsed) => {
  if (!sessionType || sessionType === 'standard') {
    return { hintsAllowed: true, maxHints: null, hintsAvailable: true };
  }

  const maxHints = interviewConfig?.hints?.max ?? DEFAULT_HINT_LIMITS[sessionType] ?? null;
  const hintsAllowed = maxHints === null || maxHints > 0;
  const hintsAvailable = hintsAllowed && (maxHints === null || hintsUsed < maxHints);

  return {
    hintsAllowed,
    maxHints,
    hintsAvailable,
    hintsRemaining: maxHints === null ? null : Math.max(0, maxHints - hintsUsed),
    isInterviewMode: true,
    sessionType,
  };
};

// Helper function to get button styles based on UI mode
export const getButtonStyles = (uiMode, interviewRestrictions) => {
  const baseStyles = {
    border: "none",
    borderRadius: "50%",
    width: "32px",
    height: "32px", 
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    position: "relative",
    margin: "0 4px",
    transition: "all 0.2s ease",
  };

  switch (uiMode) {
    case 'minimal-clean':
      return {
        ...baseStyles,
        background: "#6b7280",
        boxShadow: "0 1px 3px rgba(0, 0, 0, 0.1)",
      };
    case 'pressure-indicators':
      return {
        ...baseStyles,
        background: !interviewRestrictions.hintsAvailable 
          ? "#ef4444" 
          : "linear-gradient(135deg, #f59e0b, #d97706)",
        boxShadow: "0 2px 8px rgba(0, 0, 0, 0.2)",
      };
    default:
      return {
        ...baseStyles,
        background: "linear-gradient(135deg, #ffd43b, #fd7e14)",
        boxShadow: "0 2px 8px rgba(0, 0, 0, 0.15)",
      };
  }
};

// Helper function to get aria label
export const getAriaLabel = (interviewRestrictions, totalHints, problemTags) => {
  return interviewRestrictions.isInterviewMode && interviewRestrictions.maxHints !== null
    ? `${interviewRestrictions.hintsRemaining} of ${interviewRestrictions.maxHints} hints remaining in Interview Mode. Click to view hints for ${problemTags.join(", ")}`
    : `${totalHints} strategy hints available. Click to view hints for ${problemTags.join(", ")}`;
};

// Helper function to get badge color
export const getBadgeColor = (interviewRestrictions) => {
  if (!interviewRestrictions.hintsAvailable) return "gray";
  return interviewRestrictions.isInterviewMode ? "orange" : "red";
};

// Helper function to get badge text
export const getBadgeText = (interviewRestrictions, totalHints) => {
  return interviewRestrictions.isInterviewMode && interviewRestrictions.maxHints !== null
    ? interviewRestrictions.hintsRemaining
    : totalHints;
};

// Helper function to get alert message
export const getAlertMessage = (interviewRestrictions) => {
  return interviewRestrictions.hintsAvailable 
    ? `${interviewRestrictions.hintsRemaining} hints remaining in this interview session`
    : 'No hints remaining in this interview session';
};

// Helper function to check if alert should be shown
export const shouldShowAlert = (interviewRestrictions) => {
  return interviewRestrictions.isInterviewMode && interviewRestrictions.maxHints !== null;
};

// Helper function to handle mouse enter events
export const handleMouseEnter = (e) => {
  e.target.style.transform = "scale(1.20)";
  e.target.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.2)";
};

// Helper function to handle mouse leave events
export const handleMouseLeave = (e) => {
  e.target.style.transform = "scale(1)";
  e.target.style.boxShadow = "0 2px 8px rgba(0, 0, 0, 0.15)";
};
