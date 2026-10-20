/**
 * New-problem backlog gate.
 *
 * Every session normally keeps at least one new problem. About 45% of new
 * problems fail on the first try and become stalled reviews, so when the due
 * backlog is far larger than the user can clear, adding another new problem
 * only grows the pile. The gate pauses new problems (a review-only session)
 * when clearing the backlog would take longer than MAX_WEEKS_TO_CLEAR at the
 * user's own pace. It re-evaluates every session, so it releases on its own
 * as the backlog drains.
 *
 * "Their own pace" is measured over the weeks BEFORE their last attempt, not
 * the weeks up to today, so a long break does not read as zero throughput.
 */

import { ScheduleService } from "../schedule/scheduleService.js";
import { getAllAttempts } from "../../db/stores/attempts.js";
import { MIN_NEW_PROBLEMS_PER_SESSION, MAX_LEARNING_BOX_LEVEL } from "../../utils/session/sessionConstants.js";
import logger from "../../utils/logging/logger.js";

export const MAX_WEEKS_TO_CLEAR = 4;
const PACE_WINDOW_WEEKS = 8;
const MIN_SESSIONS_PER_WEEK = 0.5;
const MAX_SESSIONS_PER_WEEK = 7;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Practice days per week over the PACE_WINDOW_WEEKS ending at the last attempt.
 * Defaults to once a week when there is too little history to tell.
 */
export function estimateSessionsPerWeek(attemptTimes) {
  const times = (attemptTimes || []).filter(Number.isFinite);
  if (times.length === 0) return 1;

  const lastAt = Math.max(...times);
  const windowStart = lastAt - PACE_WINDOW_WEEKS * WEEK_MS;
  const inWindow = times.filter((t) => t >= windowStart);
  const activeDays = new Set(inWindow.map((t) => new Date(t).toISOString().slice(0, 10))).size;
  const spanWeeks = Math.min(PACE_WINDOW_WEEKS, Math.max(1, (lastAt - Math.min(...inWindow)) / WEEK_MS));

  const perWeek = activeDays / spanWeeks;
  return Math.min(MAX_SESSIONS_PER_WEEK, Math.max(MIN_SESSIONS_PER_WEEK, perWeek));
}

/** Weeks needed to clear the due learning reviews if every session spent all but the reserved new-problem slot on reviews. */
export function computeWeeksToClear(dueLearningCount, sessionLength, sessionsPerWeek) {
  const reviewsPerSession = Math.max(1, sessionLength - MIN_NEW_PROBLEMS_PER_SESSION);
  return dueLearningCount / (reviewsPerSession * sessionsPerWeek);
}

export function shouldPauseNewProblems(dueLearningCount, sessionLength, sessionsPerWeek) {
  return computeWeeksToClear(dueLearningCount, sessionLength, sessionsPerWeek) > MAX_WEEKS_TO_CLEAR;
}

/**
 * Reads the due backlog and the user's practice history and decides whether
 * this session should be review-only. Fails open: any error means "don't pause".
 * @returns {Promise<{pause: boolean, dueLearningCount: number, sessionsPerWeek: number, weeksToClear: number}>}
 */
export async function evaluateNewProblemGate(sessionLength) {
  try {
    const [dueReviews, attempts] = await Promise.all([
      ScheduleService.getDailyReviewSchedule(null),
      getAllAttempts()
    ]);

    const dueLearningCount = (dueReviews || []).filter(
      (p) => (p.box_level || p.boxLevel || 1) <= MAX_LEARNING_BOX_LEVEL
    ).length;
    const sessionsPerWeek = estimateSessionsPerWeek(
      (attempts || []).map((a) => new Date(a.attempt_date).getTime())
    );
    const weeksToClear = computeWeeksToClear(dueLearningCount, sessionLength, sessionsPerWeek);
    const pause = weeksToClear > MAX_WEEKS_TO_CLEAR;

    if (pause) {
      logger.info(
        `New-problem gate: ${dueLearningCount} learning reviews due at ~${sessionsPerWeek.toFixed(1)} sessions/week ` +
        `is ${weeksToClear.toFixed(1)} weeks to clear (limit ${MAX_WEEKS_TO_CLEAR}); session will be review-only`
      );
    }
    return { pause, dueLearningCount, sessionsPerWeek, weeksToClear };
  } catch (error) {
    logger.warn("New-problem gate check failed, keeping new problems:", error);
    return { pause: false, dueLearningCount: 0, sessionsPerWeek: 1, weeksToClear: 0 };
  }
}
