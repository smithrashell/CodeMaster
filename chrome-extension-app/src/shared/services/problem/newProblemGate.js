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
 * A long absence also makes the first session back review-only: after
 * RETURN_GAP_DAYS without practice the old material has faded, so relearning
 * it comes before anything new. The gap resets as soon as an attempt is made.
 *
 * "Their own pace" is measured over the weeks BEFORE their last attempt, not
 * the weeks up to today, so a long break does not read as zero throughput.
 */

import { ScheduleService } from "../schedule/scheduleService.js";
import { getAllAttempts } from "../../db/stores/attempts.js";
import { MIN_NEW_PROBLEMS_PER_SESSION, MAX_LEARNING_BOX_LEVEL } from "../../utils/session/sessionConstants.js";
import logger from "../../utils/logging/logger.js";

export const MAX_WEEKS_TO_CLEAR = 4;
export const RETURN_GAP_DAYS = 30;
const PACE_WINDOW_WEEKS = 8;
const MIN_SESSIONS_PER_WEEK = 0.5;
const MAX_SESSIONS_PER_WEEK = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Whole days since the most recent attempt; 0 when there is no usable history. */
export function daysSinceLastAttempt(attemptTimes, now = Date.now()) {
  const times = (attemptTimes || []).filter(Number.isFinite);
  if (times.length === 0) return 0;
  return Math.floor((now - Math.max(...times)) / DAY_MS);
}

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
 * @returns {Promise<{pause: boolean, reason: string|null, dueLearningCount: number, sessionsPerWeek: number, weeksToClear: number, gapDays: number}>}
 */
export async function evaluateNewProblemGate(sessionLength) {
  try {
    const [dueReviews, attempts] = await Promise.all([
      ScheduleService.getDailyReviewSchedule(null),
      getAllAttempts()
    ]);

    const attemptTimes = (attempts || []).map((a) => new Date(a.attempt_date).getTime());
    const gapDays = daysSinceLastAttempt(attemptTimes);
    const dueLearningCount = (dueReviews || []).filter(
      (p) => (p.box_level || p.boxLevel || 1) <= MAX_LEARNING_BOX_LEVEL
    ).length;
    const sessionsPerWeek = estimateSessionsPerWeek(attemptTimes);
    const weeksToClear = computeWeeksToClear(dueLearningCount, sessionLength, sessionsPerWeek);
    // A return after a long gap is review-only, but only when something is due to review
    const returningAfterGap = gapDays >= RETURN_GAP_DAYS && (dueReviews || []).length > 0;
    const backlogTooBig = weeksToClear > MAX_WEEKS_TO_CLEAR;
    const pause = returningAfterGap || backlogTooBig;
    const reason = returningAfterGap ? "return_gap" : backlogTooBig ? "backlog" : null;

    if (pause) {
      logger.info(
        `New-problem gate (${reason}): ${gapDays} days since last attempt, ${dueLearningCount} learning reviews due ` +
        `at ~${sessionsPerWeek.toFixed(1)} sessions/week is ${weeksToClear.toFixed(1)} weeks to clear ` +
        `(limit ${MAX_WEEKS_TO_CLEAR}); session will be review-only`
      );
    }
    return { pause, reason, dueLearningCount, sessionsPerWeek, weeksToClear, gapDays };
  } catch (error) {
    logger.warn("New-problem gate check failed, keeping new problems:", error);
    return { pause: false, reason: null, dueLearningCount: 0, sessionsPerWeek: 1, weeksToClear: 0, gapDays: 0 };
  }
}
