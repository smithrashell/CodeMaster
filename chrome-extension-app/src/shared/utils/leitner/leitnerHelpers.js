/**
 * Helper functions for Leitner System calculations
 * Extracted to reduce complexity and improve readability
 */

/**
 * Base review interval in days per box level, indexed `[box_level - 1]` so
 * box 1 means "tomorrow" -- the ordinary Leitner reading.
 *
 * THE one table (2026-08-14). There used to be two: this file carried
 * [1,3,7,14,30,45,60,90] indexed `[box_level]` (so box 1 landed on 3 days and
 * the 1-day rung was unreachable), while leitnerSystem.js's reassessBoxLevel
 * carried this array indexed `[box_level - 1]`. The same box level therefore
 * meant 45 days on the per-attempt path and 30 on the recompute path, and the
 * recompute path is live -- it rewrites every problem's review_schedule during
 * the stability_recalculation_v2 migration. Both now read this array through
 * calculateNextReviewDate.
 */
export const BOX_INTERVALS = [1, 3, 7, 14, 30, 60, 90, 120];

/**
 * Bounds on the per-problem stability multiplier (`stability / 2`), so the
 * scheduler can stretch an interval at most 2x and compress it at most 4x.
 *
 * Stability used to be unbounded, and it compounds with box promotion: one
 * success both bumps box_level AND grows stability (`s * 1.2 + 0.5`), so the
 * interval stretched twice per success. Ten consecutive successes reached
 * s=19.17, a 9.6x multiplier, scheduling a box-7 problem ~1150 days out --
 * effectively removing it from rotation forever. Capped at 4.0 the longest
 * reachable interval is 240 days (box 8 at 2x).
 *
 * 2.0 is the neutral point: the box interval exactly as written. New problems
 * start at 1.0, i.e. half their box interval.
 */
export const MIN_STABILITY = 0.5;
export const MAX_STABILITY = 4.0;

/** Clamps stability into [MIN_STABILITY, MAX_STABILITY]; non-numeric input falls back to the neutral 2.0. */
export function clampStability(stability) {
  const value = Number(stability);
  if (!Number.isFinite(value)) return 2.0;
  return Math.min(MAX_STABILITY, Math.max(MIN_STABILITY, value));
}

const FAILURE_THRESHOLD = 3;
const COOLDOWN_REVIEW_INTERVAL = 3;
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
 * Calculate box level adjustments based on success/failure and performance
 */
export function applyBoxLevelAdjustments(problem, attemptData, timePerformanceScore) {
  // Defensive programming: Initialize attempt_stats if missing
  if (!problem.attempt_stats) {
    problem.attempt_stats = {
      total_attempts: 0,
      successful_attempts: 0,
      unsuccessful_attempts: 0
    };
  }
  
  const attemptStats = problem.attempt_stats;
  attemptStats.total_attempts++;

  const isSuccess = attemptData && attemptData.success;

  if (isSuccess) {
    // Handle success case
    problem.cooldown_status = false;
    problem.consecutive_failures = 0;
    problem.attempt_stats.successful_attempts++;

    // Graduated box level promotion
    if (timePerformanceScore >= 1.2) {
      problem.box_level = Math.min(problem.box_level + 1, BOX_INTERVALS.length);
    } else if (timePerformanceScore >= 1.0) {
      problem.box_level = Math.min(problem.box_level + 1, BOX_INTERVALS.length);
    } else if (timePerformanceScore >= 0.8) {
      const promotionAmount = Math.floor(0.5 + problem.box_level * 0.1);
      problem.box_level = Math.min(problem.box_level + promotionAmount, BOX_INTERVALS.length);
    }
    // For timePerformanceScore < 0.8, maintain current level (no change)
  } else {
    // Handle failure case
    problem.consecutive_failures++;
    problem.attempt_stats.unsuccessful_attempts++;

    if (problem.consecutive_failures >= FAILURE_THRESHOLD) {
      problem.cooldown_status = true;

      // Graduated demotion based on effort (whole-number steps only)
      const showedEffort = timePerformanceScore >= 0.8 || attemptData?.user_intent === "solving";
      const demotionAmount = showedEffort ? 1 : 2;
      problem.box_level = Math.max(problem.box_level - demotionAmount, 1);
    }
  }

  return problem;
}

/**
 * Apply FSRS stability adjustments
 */
export function applyStabilityAdjustment(problem, attemptData, timePerformanceScore = 1.0, updateStabilityFSRS) {
  let stabilityAdjustment = updateStabilityFSRS(
    problem.stability,
    attemptData ? attemptData.success : false
  );

  // Apply time performance bonus/penalty to stability
  if (attemptData && attemptData.success) {
    stabilityAdjustment *= timePerformanceScore;
  }

  // Stuck + failed = knowledge is weaker than time alone suggests
  if (attemptData && !attemptData.success && attemptData.user_intent === "stuck") {
    stabilityAdjustment *= 0.85;
  }

  // Clamped here as well as inside updateStabilityFSRS: the multipliers above
  // are applied AFTER that function returns, so its own clamp alone would let
  // a timePerformanceScore bonus push the stored value back over the cap.
  problem.stability = clampStability(stabilityAdjustment);
  return problem;
}

/**
 * Calculate next review date based on box level and stability
 */
export function calculateNextReviewDate(problem, attemptData) {
  // Get base days from box level. Box levels are 1-based, so index [level - 1].
  const boxLevel = Math.min(Math.max(Math.round(problem.box_level || 1), 1), BOX_INTERVALS.length);
  const baseDays = BOX_INTERVALS[boxLevel - 1];

  // Apply stability multiplier. Clamped on READ as well as on write, so a
  // record still carrying a pre-cap stability (some are in the wild at 19+)
  // is bounded the first time it's scheduled, with no data migration needed.
  const stabilityMultiplier = clampStability(problem.stability) / 2;
  let nextReviewDays = Math.round(baseDays * stabilityMultiplier);

  // Safety nets
  nextReviewDays = Math.max(1, nextReviewDays); // Don't allow too short interval
  
  if (problem.cooldown_status) {
    nextReviewDays = Math.max(nextReviewDays, COOLDOWN_REVIEW_INTERVAL);
  }

  // Stuck + failed = bring problem back sooner for practice
  if (attemptData && !attemptData.success && attemptData.user_intent === "stuck") {
    nextReviewDays = Math.min(nextReviewDays, 7);
  }

  // Calculate the actual date
  const attemptDate = attemptData?.attempt_date ? new Date(attemptData.attempt_date) : new Date();
  if (isNaN(attemptDate.getTime())) {
    attemptDate.setTime(Date.now());
  }

  const nextReviewDate = new Date(attemptDate);
  nextReviewDate.setDate(nextReviewDate.getDate() + nextReviewDays);
  
  // Defensive programming: Handle invalid date calculations
  if (isNaN(nextReviewDate.getTime())) {
    // Fallback to a reasonable next review date (1 day from now)
    nextReviewDate.setTime(Date.now() + 24 * 60 * 60 * 1000);
  }
  
  return {
    nextReviewDays,
    nextReviewDate: nextReviewDate.toISOString()
  };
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