/**
 * Problem Reasoning Service
 * Generates cell-aware explanations for why the adaptive engine selected each
 * problem. Enriches, never replaces: problemServiceSession.js already sets a
 * real, accurate selectionReason.type (and type-specific fields like
 * triggeredBy/aggregateStrength/connectedProblems on triggered_review) --
 * this module only adds shortText/fullText/details on top of it.
 */
import { getActiveCells, buildCellDecisionHelpers } from "../../shared/db/stores/cellSelection.js";
import { getAllTagMastery } from "../../shared/db/stores/tag_mastery.js";
import { getCellStats } from "../../shared/constants/cellStats.js";
import { getCellProgress } from "../../shared/db/stores/cell_progress.js";
import { getProblemClassification, getProblemChain } from "../../shared/constants/masteryNodes.js";
import { buildChainReadinessCheck } from "../../shared/db/stores/cellProblemSelection.js";

export const REASON_TYPES = {
  TRIGGERED_REVIEW: "triggered_review",
  LEARNING_REVIEW: "learning_review",
  PASSIVE_MASTERED_REVIEW: "passive_mastered_review",
  NEW_PROBLEM: "new_problem",
  GENERAL: "general",
};

const MASTERY_CLOSENESS_CALLOUT_THRESHOLD = 0.6;

// src/content must not depend on src/app (formatNodeName lives in
// app/components/cells/cellTraversalHelpers.js) -- re-implementing this small
// pure helper matches the codebase's existing precedent of duplicating tiny
// cross-layer utilities rather than reaching across layers for them.
function formatCellLabel(cellId) {
  if (!cellId) return null;
  return cellId
    .split("::")
    .map((half) =>
      half
        .split(" ")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ")
    )
    .join(" · ");
}

function calculateDaysSinceLastAttempt(problem) {
  if (!problem.last_attempt_date) return null;
  const lastAttemptDate = new Date(problem.last_attempt_date);
  if (isNaN(lastAttemptDate)) return null;
  const now = new Date();
  return Math.max(0, Math.floor((now - lastAttemptDate) / (1000 * 60 * 60 * 24)));
}

function calculateRecentFailures(problem) {
  return problem.attempt_stats?.unsuccessful_attempts || 0;
}

/**
 * Cell context fetched once per session batch, not per problem -- mirrors
 * cellProblemSelection.js's own buildCellRankingHelpers pattern.
 * @returns {Promise<{activeCellIds: Set<string>, getNodeCloseness: (nodeId:string)=>number, isChainReady: (problem:Object)=>boolean}>}
 */
export async function buildCellReasoningContext() {
  const [activeCells, masteryRecords] = await Promise.all([getActiveCells(), getAllTagMastery()]);
  const { getNodeCloseness } = buildCellDecisionHelpers([], masteryRecords);
  const isChainReady = buildChainReadinessCheck(masteryRecords);
  const activeCellIds = new Set((activeCells || []).map((c) => c.cell));
  return { activeCellIds, getNodeCloseness, isChainReady };
}

/**
 * Unified explanation details for one problem -- one shape for every
 * selectionReason.type, instead of the old system's 9 near-duplicate shapes.
 */
async function buildProblemDetails(problem, context) {
  const classification = getProblemClassification(problem);
  const cellId = classification?.cell || null;
  const stats = cellId ? getCellStats(cellId) : null;
  const isActiveCell = cellId ? context.activeCellIds.has(cellId) : false;
  const dsCloseness = stats ? context.getNodeCloseness(stats.primary_ds) : 0;
  const techniqueCloseness = stats ? context.getNodeCloseness(stats.primary_technique) : 0;

  const chain = getProblemChain(problem);
  const chainSize = chain ? chain.ds.length + chain.techniques.length : 0;
  const isCompound = chainSize > 2; // more than the single-ds/single-technique baseline
  const chainReady = isCompound ? context.isChainReady(problem) : null;

  const cellProgress = cellId ? await getCellProgress(cellId) : null;

  return {
    cellId,
    cellLabel: formatCellLabel(cellId),
    isActiveCell,
    dsCloseness,
    techniqueCloseness,
    isCompound,
    chainReady,
    currentDifficulty: cellProgress?.current_difficulty || null,
    daysSinceLastAttempt: calculateDaysSinceLastAttempt(problem),
    recentFailures: calculateRecentFailures(problem),
    connectedProblems: problem.selectionReason?.connectedProblems ?? null,
  };
}

function newProblemText(problem, details) {
  const { cellLabel, isActiveCell, dsCloseness, techniqueCloseness, isCompound, chainReady } = details;
  const cellPhrase = cellLabel
    ? isActiveCell
      ? `your active ${cellLabel} cell`
      : `${cellLabel} -- an adjacent cell picked up when your active cell ran low on fresh problems`
    : "your current focus area";

  let fullText = `New problem selected from ${cellPhrase}.`;

  if (Math.max(dsCloseness || 0, techniqueCloseness || 0) >= MASTERY_CLOSENESS_CALLOUT_THRESHOLD) {
    fullText += " You're close to mastering one of the concepts this cell exercises.";
  }

  if (isCompound && chainReady === false) {
    fullText += " This problem's optimal solution chains multiple concepts -- some are still new to you, so treat it as a stretch problem.";
  } else if (isCompound && chainReady === true) {
    fullText += " This problem's optimal solution chains multiple concepts you've already touched.";
  }

  return { shortText: cellLabel ? `New: ${cellLabel}` : "New problem", fullText };
}

function triggeredReviewText(problem, details) {
  const connectedCount = problem.selectionReason?.connectedProblems || 0;
  const cellSuffix = details.cellLabel ? ` (${details.cellLabel})` : "";

  const fullText = connectedCount > 0
    ? `Reinforces ${connectedCount} problem${connectedCount === 1 ? "" : "s"} you've recently struggled with, via shared solution concepts${cellSuffix}.`
    : `Selected to reinforce concepts you've recently struggled with${cellSuffix}.`;

  return { shortText: `Reinforcement${cellSuffix}`, fullText };
}

function learningReviewText(problem, details) {
  const { daysSinceLastAttempt, recentFailures, cellLabel } = details;
  const cellSuffix = cellLabel ? ` in ${cellLabel}` : "";

  let fullText = daysSinceLastAttempt !== null
    ? `Review${cellSuffix} -- last attempted ${daysSinceLastAttempt} day${daysSinceLastAttempt === 1 ? "" : "s"} ago.`
    : `Review${cellSuffix} to build proficiency.`;

  if (recentFailures > 0) {
    fullText += ` You've had ${recentFailures} unsuccessful attempt${recentFailures === 1 ? "" : "s"} recently -- extra practice helps here.`;
  }

  return {
    shortText: daysSinceLastAttempt !== null ? `Review: ${daysSinceLastAttempt}d ago` : "Review",
    fullText,
  };
}

function passiveMasteredReviewText(problem, details) {
  const { daysSinceLastAttempt, cellLabel } = details;
  const cellSuffix = cellLabel ? ` in ${cellLabel}` : "";
  const recencyClause = daysSinceLastAttempt !== null ? ` (last attempted ${daysSinceLastAttempt} days ago)` : "";
  return {
    shortText: "Scheduled review",
    fullText: `Mastered problem${cellSuffix}, due for scheduled review to maintain retention${recencyClause}.`,
  };
}

function generalText(problem, details) {
  return {
    shortText: "Adaptive selection",
    fullText: details.cellLabel
      ? `Selected by the adaptive engine, from ${details.cellLabel}.`
      : "Selected by the adaptive learning algorithm.",
  };
}

const TEXT_BUILDERS = {
  [REASON_TYPES.TRIGGERED_REVIEW]: triggeredReviewText,
  [REASON_TYPES.LEARNING_REVIEW]: learningReviewText,
  [REASON_TYPES.PASSIVE_MASTERED_REVIEW]: passiveMasteredReviewText,
  [REASON_TYPES.NEW_PROBLEM]: newProblemText,
};

/**
 * Enriches one problem's EXISTING selectionReason with cell-aware
 * shortText/fullText/details -- never touches type or the type-specific
 * fields problemServiceSession.js already set.
 * @param {Object} problem
 * @param {Object} context - buildCellReasoningContext() output
 * @returns {Promise<Object>} the enriched selectionReason
 */
export async function enrichSelectionReason(problem, context) {
  const existing = problem.selectionReason || { type: REASON_TYPES.GENERAL };
  try {
    const details = await buildProblemDetails(problem, context);
    const textBuilder = TEXT_BUILDERS[existing.type] || generalText;
    const { shortText, fullText } = textBuilder(problem, details);
    return { ...existing, shortText, fullText, details };
  } catch (error) {
    console.error("Error enriching selection reason:", error);
    return {
      ...existing,
      shortText: existing.shortText || "Adaptive selection",
      fullText: existing.fullText || "Selected by adaptive learning algorithm.",
      details: existing.details || {},
    };
  }
}

/**
 * Enriches every problem in a session batch, fetching cell context once.
 * @param {Array} problems
 * @returns {Promise<Array>} same problems with selectionReason enriched
 */
export async function generateSessionReasons(problems) {
  const context = await buildCellReasoningContext();
  return Promise.all(
    problems.map(async (problem) => ({
      ...problem,
      selectionReason: await enrichSelectionReason(problem, context),
    }))
  );
}
