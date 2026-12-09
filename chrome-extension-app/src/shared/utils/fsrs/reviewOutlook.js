/**
 * Review workload outlook for the dashboard: what is due now, what falls due
 * over the next few weeks, and how that compares with the pace the user
 * actually keeps. Pure functions over problem records and per-session counts.
 *
 * Pace is observed, not configured. Session length is "auto" for most users and
 * a session only holds as many reviews as the new-problem reserve leaves room
 * for, so a 5-problem session might carry 3 reviews. Counting what recent
 * sessions really contained keeps the forecast honest for that user.
 */

import { MAX_LEARNING_BOX_LEVEL } from "../session/sessionConstants.js";
import { toTimestamp } from "./fsrsAdapter.js";

export const OUTLOOK_WEEKS = 4;
const RECENT_SESSIONS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/**
 * Mean review problems per session over the most recent sessions.
 * @param {Array<{reviewProblems: number, date: number}>} newVsReviewPoints - getNewVsReviewProblemsPerSession output, oldest first
 * @returns {number|null} null when there is no session history to learn from
 */
export function averageReviewsPerSession(newVsReviewPoints, count = RECENT_SESSIONS) {
  const recent = (newVsReviewPoints || []).slice(-count);
  if (recent.length === 0) return null;
  const total = recent.reduce((sum, point) => sum + (Number(point.reviewProblems) || 0), 0);
  return total / recent.length;
}

const isLearning = (problem) => Math.round(problem.box_level || 1) <= MAX_LEARNING_BOX_LEVEL;

/**
 * @param {Object} input
 * @param {Array} input.problems - stored problem records
 * @param {number|null} input.reviewsPerSession - observed, see averageReviewsPerSession
 * @param {number|null} input.sessionsPerWeek - observed practice days per week
 * @param {Date} [input.now]
 * @returns {{
 *   dueNow: {total: number, learning: number, mastered: number, oldestOverdueDays: number},
 *   weeks: Array<{label: string, learning: number, mastered: number}>, // "Due now" first, then OUTLOOK_WEEKS weekly windows
 *   reviewsPerWeek: number|null,
 *   weeksToClear: number|null,
 *   nextWeekDue: number // newly due in the next 7 days, not counting the backlog
 * }}
 */
export function buildReviewOutlook({ problems, reviewsPerSession, sessionsPerWeek, now = new Date() }) {
  const nowMs = now.getTime();
  const scheduled = (problems || [])
    .map((problem) => ({ problem, due: toTimestamp(problem.review_schedule) }))
    .filter(({ due }) => Number.isFinite(due));

  const dueItems = scheduled.filter(({ due }) => due <= nowMs);
  const learningDue = dueItems.filter(({ problem }) => isLearning(problem)).length;
  const oldestDue = dueItems.length ? Math.min(...dueItems.map(({ due }) => due)) : null;

  // First bucket is the backlog already due, so the chart adds up to the Due Now
  // count instead of only showing what is still to come.
  const weeks = [{ label: "Due now", learning: learningDue, mastered: dueItems.length - learningDue }];
  for (let i = 0; i < OUTLOOK_WEEKS; i++) {
    const start = nowMs + i * WEEK_MS;
    const end = start + WEEK_MS;
    const inWeek = scheduled.filter(({ due }) => due > start && due <= end);
    weeks.push({
      label: i === 0 ? "Next 7 days" : `Days ${i * 7 + 1}-${(i + 1) * 7}`,
      learning: inWeek.filter(({ problem }) => isLearning(problem)).length,
      mastered: inWeek.filter(({ problem }) => !isLearning(problem)).length
    });
  }

  const hasPace = reviewsPerSession !== null && sessionsPerWeek !== null && reviewsPerSession > 0 && sessionsPerWeek > 0;
  const reviewsPerWeek = hasPace ? reviewsPerSession * sessionsPerWeek : null;

  return {
    dueNow: {
      total: dueItems.length,
      learning: learningDue,
      mastered: dueItems.length - learningDue,
      oldestOverdueDays: oldestDue === null ? 0 : Math.floor((nowMs - oldestDue) / DAY_MS)
    },
    weeks,
    reviewsPerWeek,
    weeksToClear: reviewsPerWeek ? dueItems.length / reviewsPerWeek : null,
    nextWeekDue: weeks[1].learning + weeks[1].mastered
  };
}
