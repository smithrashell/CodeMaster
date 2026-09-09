/**
 * Session Interview Helpers
 * Extracted from sessionService.js - interview session management
 */

import { getLatestSessionByType } from "../../db/stores/sessions.js";
import { getAttemptsBySessionId } from "../../db/stores/attempts.js";
import { getTagMastery } from "../../db/stores/tag_mastery.js";
import { getNodeBaselines } from "./interviewBaselines.js";
import { calculateTransferMetrics } from "./interviewTransferMetrics.js";
import { getCellMasteryBuckets, MIN_MASTERED_CELLS_FOR_FULL } from "./interviewCellHelpers.js";
import logger from "../../utils/logging/logger.js";

/** Days between auto-suggested interviews on the "weekly" cadence. */
const WEEKLY_INTERVIEW_INTERVAL_DAYS = 7;

/** Session types that count as "an interview already happened". */
const INTERVIEW_SESSION_TYPES = ["interview-like", "full-interview"];

/**
 * The most recent session that actually ran under an interview mode.
 *
 * The previous version called getLatestSession() — the latest session of ANY
 * type — and treated a truthy `session_type` as "this was an interview". Every
 * standard session carries `session_type: 'standard'`, so weekly measured days
 * since the last session of any kind: practicing daily meant the weekly
 * interview never came due.
 * @returns {Promise<Object|null>}
 */
export async function getLatestInterviewSession() {
  // Lookup errors propagate to shouldCreateInterviewSession's handler, which
  // declines to auto-create. Swallowing them here would read a failed query as
  // "no interview has ever run" and schedule one on every load.
  const candidates = await Promise.all(
    INTERVIEW_SESSION_TYPES.map((type) => getLatestSessionByType(type))
  );

  return (
    candidates
      .filter(Boolean)
      .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))[0] || null
  );
}

/** Days since a session ran; Infinity when it never has. */
function daysSince(session) {
  if (!session?.date) return Infinity;
  const elapsed = Date.now() - new Date(session.date).getTime();
  return Number.isFinite(elapsed) ? elapsed / (1000 * 60 * 60 * 24) : Infinity;
}

/**
 * Whether the learner has mastered a new DS×Technique cell since their last
 * interview — the real "level up" signal, in the vocabulary the rest of the
 * system now uses. Node mastery records carry no mastered_at timestamp, so
 * this compares today's mastered-cell count against the count stamped on the
 * last interview session (`mastered_cell_count`, written at creation by
 * SessionService.createNewSession).
 *
 * Two fallbacks, both deliberate:
 * - No interview yet: fire once there are enough mastered cells for one to be
 *   worth running. Level-up's whole point is the FIRST interview after real
 *   progress, and gating that on a prior interview would deadlock it.
 * - A last interview from before the stamp existed: same treatment. That
 *   session suggests one interview, which stamps a baseline, and every check
 *   after it is strictly growth. Self-healing, and at worst one extra
 *   suggestion per user.
 * @param {Object|null} lastInterview
 * @returns {Promise<boolean>}
 */
export async function hasMasteredNewCellSince(lastInterview) {
  const { masteredCells } = getCellMasteryBuckets((await getTagMastery()) || []);
  const masteredCellCount = masteredCells.length;

  if (masteredCellCount < MIN_MASTERED_CELLS_FOR_FULL) return false;

  const baseline = lastInterview?.mastered_cell_count;
  if (typeof baseline !== "number") return true;

  return masteredCellCount > baseline;
}

/**
 * Whether an interview session is due under the configured frequency.
 *
 * Called from handleGetOrCreateSession, which owns the decision because it is
 * the only place with both the settings and the database. The content script
 * used to make this call itself by attaching `session_type: interviewMode` to
 * every session request whenever frequency wasn't "manual" — which forced
 * EVERY session into interview mode and meant this function's answer was never
 * consulted on the path that mattered.
 * @param {string} frequency - "manual" | "weekly" | "level-up"
 * @param {string} [_mode]
 * @returns {Promise<boolean>}
 */
export async function shouldCreateInterviewSession(frequency, _mode) {
  if (!frequency || frequency === "manual") {
    return false;
  }

  try {
    const lastInterview = await getLatestInterviewSession();

    if (frequency === "weekly") {
      return daysSince(lastInterview) >= WEEKLY_INTERVIEW_INTERVAL_DAYS;
    }

    if (frequency === "level-up") {
      return await hasMasteredNewCellSince(lastInterview);
    }

    return false;
  } catch (error) {
    logger.error("Error checking interview session frequency:", error);
    return false;
  }
}

/**
 * Whether a session ran under an interview mode.
 * @param {Object} session
 * @returns {boolean}
 */
export function isInterviewSession(session) {
  return !!session?.session_type && session.session_type !== "standard";
}

/**
 * Augments a completed interview session's standard summary with its transfer
 * analysis, returning a new summary. Non-interview sessions pass through
 * untouched.
 *
 * **Computed here, at completion, from the session's real attempts.** The
 * previous version read `session.interviewMetrics` — the empty structure
 * written at session CREATION by initializeInterviewMetrics, which nothing
 * ever filled in — so every field it copied out was null and its
 * `tagPerformance.entries()` call would have thrown on any session restored
 * from IndexedDB. Loading the attempts and scoring them is also what makes
 * the analysis reproducible: re-running it over the same session yields the
 * same numbers, under whatever the current metric definitions are.
 *
 * @param {Object} session - The completed interview session
 * @param {Object} standardSummary - Output of SessionService.summarizeSessionPerformance
 * @returns {Promise<Object>} standardSummary, plus `interview_analysis` when applicable
 */
export async function summarizeInterviewPerformance(session, standardSummary) {
  if (!isInterviewSession(session)) return standardSummary;

  try {
    const attempts = await getAttemptsBySessionId(session.id);
    if (!attempts || attempts.length === 0) {
      logger.warn(`No attempts found for interview session ${session.id}, skipping transfer analysis`);
      return standardSummary;
    }

    const nodeBaselines = await getNodeBaselines();
    const metrics = calculateTransferMetrics(attempts, nodeBaselines);

    logger.info("📊 Interview session analysis complete:", {
      sessionId: session.id,
      mode: session.session_type,
      transferReadiness: metrics.transferReadinessScore,
      transferAccuracy: metrics.overallMetrics.transferAccuracy,
      speedDelta: metrics.overallMetrics.speedDelta,
      weakestNode: metrics.nodePerformance[0]?.node
    });

    return {
      ...standardSummary,
      interview_analysis: {
        mode: session.session_type,
        transferReadinessScore: metrics.transferReadinessScore,
        interventionNeedScore: metrics.interventionNeedScore,
        overallMetrics: metrics.overallMetrics,
        feedback: metrics.feedbackGenerated,
        nodePerformance: metrics.nodePerformance,
        cellPerformance: metrics.cellPerformance
      }
    };
  } catch (error) {
    logger.error("Error summarizing interview performance:", error);
    return standardSummary;
  }
}
