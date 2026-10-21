/**
 * Helper functions for Leitner System calculations
 * Extracted to reduce complexity and improve readability
 */

/**
 * Interval tiers in days, indexed `[box_level - 1]`. FSRS decides the actual
 * interval; these tiers only turn a stability into a box number for the code
 * that still groups problems by box (see boxFromStability in fsrsAdapter.js).
 */
export const BOX_INTERVALS = [1, 3, 7, 14, 30, 60, 90, 120];

const TIME_LIMITS_BY_DIFFICULTY = { 1: 15, 2: 25, 3: 40 };

/**
 * Calculate time performance score based on attempt data
 */
export function calculateTimePerformanceScore(attemptData) {
  if (!attemptData) {
    return { timePerformanceScore: 1.0, exceededTimeLimit: false };
  }

  const recommendedTimeMinutes = TIME_LIMITS_BY_DIFFICULTY[attemptData.difficulty] || 25;
  const recommendedTimeSeconds = recommendedTimeMinutes * 60;
  const timeSpentSeconds = Number(attemptData.time_spent) || 0;

  let timePerformanceScore = 1.0;
  let exceededTimeLimit = false;

  // Calculate base score from time performance
  if (timeSpentSeconds <= recommendedTimeSeconds) {
    timePerformanceScore = 1.2; // Excellent
  } else if (timeSpentSeconds <= recommendedTimeSeconds * 1.5) {
    timePerformanceScore = 1.0; // Good
  } else if (timeSpentSeconds <= recommendedTimeSeconds * 2.0) {
    timePerformanceScore = 0.8; // Acceptable but slow
  } else {
    timePerformanceScore = 0.6; // Significant overtime
    exceededTimeLimit = true;
  }

  // Apply user intent modifiers
  if (attemptData.user_intent === "stuck") {
    timePerformanceScore *= 0.9; // Slight penalty
  } else if (attemptData.user_intent === "solving" && exceededTimeLimit) {
    timePerformanceScore *= 1.1; // Bonus for persistence
  }

  return { timePerformanceScore, exceededTimeLimit };
}

/**
 * Fields that used to live on the problem record but are either recorded per
 * attempt (perceived_difficulty) or were only inputs to the old box-demotion
 * scheduler (cooldown_status, consecutive_failures), or belonged to passive
 * decay (original_box_level, decay_applied_date, needs_recalibration), or were
 * never read (Rating). They are removed whenever a problem is rewritten so old
 * and new records converge on one shape.
 */
export const OBSOLETE_PROBLEM_FIELDS = [
  "perceived_difficulty",
  "consecutive_failures",
  "cooldown_status",
  "original_box_level",
  "decay_applied_date",
  "needs_recalibration",
  "Rating"
];

/** Deletes OBSOLETE_PROBLEM_FIELDS from the problem (mutates and returns it). */
export function stripObsoleteProblemFields(problem) {
  OBSOLETE_PROBLEM_FIELDS.forEach((field) => delete problem[field]);
  return problem;
}

/**
 * Count the attempt in the problem's attempt_stats. Scheduling fields
 * (stability, review_schedule, last_attempt_date, box_level) are written by
 * the FSRS adapter, not here.
 */
export function updateProblemStats(problem, attemptData) {
  if (!attemptData) return problem;

  const stats = problem.attempt_stats || { total_attempts: 0, successful_attempts: 0, unsuccessful_attempts: 0 };
  stats.total_attempts++;
  if (attemptData.success) stats.successful_attempts++;
  else stats.unsuccessful_attempts++;
  problem.attempt_stats = stats;

  return problem;
}