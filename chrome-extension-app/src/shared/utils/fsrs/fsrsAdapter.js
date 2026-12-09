/**
 * FSRS scheduling adapter.
 *
 * The only module that talks to `ts-fsrs`. A problem record already carries
 * everything the algorithm needs, so no FSRS-only copy of that state is stored:
 *
 *   stability (days)  -> problem.stability
 *   due               -> problem.review_schedule
 *   last review       -> problem.last_attempt_date
 *   reps / lapses     -> problem.attempt_stats.total_attempts / unsuccessful_attempts
 *   difficulty (1-10) -> problem.fsrs_difficulty   (the one genuinely new field)
 *
 * All functions are pure: they return the fields to write and never mutate the
 * problem. `box_level` is derived from stability (see boxFromStability) so the
 * code that still reads boxes keeps working.
 */

import { fsrs, generatorParameters, createEmptyCard, Rating, State } from "ts-fsrs";
import { BOX_INTERVALS, calculateTimePerformanceScore } from "../leitner/leitnerHelpers.js";

export const DESIRED_RETENTION = 0.9;
export const MAX_INTERVAL_DAYS = 120;
const DEFAULT_DIFFICULTY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

// Short-term learning steps are off: reviews here are days apart, not minutes,
// so a failed problem simply gets a (short) day-scale interval.
const scheduler = fsrs(
  generatorParameters({
    request_retention: DESIRED_RETENTION,
    maximum_interval: MAX_INTERVAL_DAYS,
    enable_fuzz: false,
    enable_short_term: false,
    learning_steps: [],
    relearning_steps: []
  })
);

/** Milliseconds for a Date, ISO string, or JS Date string; NaN when unreadable. */
export function toTimestamp(value) {
  if (value === null || value === undefined || value === "") return NaN;
  return new Date(value).getTime();
}

/** Highest BOX_INTERVALS tier not above `stabilityDays` (1-based, never below 1). */
export function boxFromStability(stabilityDays) {
  const days = Number(stabilityDays);
  if (!Number.isFinite(days)) return 1;
  let box = 1;
  BOX_INTERVALS.forEach((interval, i) => {
    if (days >= interval) box = i + 1;
  });
  return box;
}

/**
 * Again / Hard / Good / Easy for one attempt.
 * A failure is Again. A solve starts at Good and moves one step each way on
 * time (fast/slow) and perceived difficulty (1 easy .. 3 hard); both signals
 * agreeing makes Easy, and either one pulling down makes Hard.
 */
export function gradeFromAttempt(attempt) {
  if (!attempt || !attempt.success) return Rating.Again;

  const { timePerformanceScore } = calculateTimePerformanceScore(attempt);
  const timeSignal = timePerformanceScore >= 1.2 ? 1 : timePerformanceScore < 0.8 ? -1 : 0;
  const perceived = Number(attempt.perceived_difficulty);
  const difficultySignal = perceived === 1 ? 1 : perceived === 3 ? -1 : 0;

  const total = timeSignal + difficultySignal;
  if (total >= 2) return Rating.Easy;
  if (total <= -1) return Rating.Hard;
  return Rating.Good;
}

/** Builds the ts-fsrs card from a problem record; a problem with no attempts is a new card. */
export function cardFromProblem(problem, now = new Date()) {
  const stats = problem?.attempt_stats || {};
  const reps = Number(stats.total_attempts) || 0;
  const lastReview = toTimestamp(problem?.last_attempt_date);
  if (reps === 0 || Number.isNaN(lastReview)) return createEmptyCard(now);

  const due = toTimestamp(problem.review_schedule);
  return {
    ...createEmptyCard(new Date(lastReview)),
    due: new Date(Number.isNaN(due) ? lastReview : due),
    stability: Number(problem.stability) > 0 ? Number(problem.stability) : 1,
    difficulty: Number(problem.fsrs_difficulty) || DEFAULT_DIFFICULTY,
    elapsed_days: Math.max(0, Math.round((now.getTime() - lastReview) / DAY_MS)),
    scheduled_days: Math.max(0, Math.round(((Number.isNaN(due) ? lastReview : due) - lastReview) / DAY_MS)),
    reps,
    lapses: Number(stats.unsuccessful_attempts) || 0,
    state: State.Review,
    last_review: new Date(lastReview)
  };
}

/**
 * Schedules the next review after an attempt.
 * @returns {{stability: number, fsrs_difficulty: number, review_schedule: string, last_attempt_date: string, box_level: number, intervalDays: number}}
 */
export function reviewProblem(problem, attempt) {
  const at = new Date(toTimestamp(attempt?.attempt_date) || Date.now());
  const { card } = scheduler.next(cardFromProblem(problem, at), at, gradeFromAttempt(attempt));

  const intervalDays = Math.min(MAX_INTERVAL_DAYS, Math.max(1, Math.round(card.scheduled_days)));
  const stability = Number(card.stability.toFixed(2));
  return {
    stability,
    fsrs_difficulty: Number(card.difficulty.toFixed(2)),
    review_schedule: new Date(at.getTime() + intervalDays * DAY_MS).toISOString(),
    last_attempt_date: at.toISOString(),
    box_level: boxFromStability(stability),
    intervalDays
  };
}

export const SLIPPING_RECALL = 0.7;

/**
 * Library-wide predicted recall over problems that have at least one attempt:
 * the mean retrievability and how many are below SLIPPING_RECALL. Problems never
 * attempted are left out so they don't pull the average to 1.
 * @returns {{attemptedCount: number, averageRecall: number|null, slippingCount: number}}
 */
export function summarizeRecall(problems, now = new Date()) {
  const recalls = (problems || [])
    .filter((problem) => Number(problem?.attempt_stats?.total_attempts) > 0)
    .map((problem) => retrievability(problem, now))
    .filter((recall) => Number.isFinite(recall));

  if (recalls.length === 0) return { attemptedCount: 0, averageRecall: null, slippingCount: 0 };

  const total = recalls.reduce((sum, recall) => sum + recall, 0);
  return {
    attemptedCount: recalls.length,
    averageRecall: total / recalls.length,
    slippingCount: recalls.filter((recall) => recall < SLIPPING_RECALL).length
  };
}

/** Predicted chance of recalling the problem now (0-1); 1 for one never attempted. */
export function retrievability(problem, now = new Date()) {
  const card = cardFromProblem(problem, now);
  if (card.state === State.New) return 1;
  return scheduler.get_retrievability(card, now, false);
}
