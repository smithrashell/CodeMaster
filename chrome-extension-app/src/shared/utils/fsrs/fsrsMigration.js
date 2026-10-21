/**
 * Replays a problem's attempt history through FSRS, and summarizes what that
 * would change before anything is written.
 *
 * Pure functions: callers read the problems and attempts and decide whether to
 * write the result (leitnerSystem.js owns the database side).
 */

import { reviewProblem, toTimestamp } from "./fsrsAdapter.js";
import { updateProblemStats, stripObsoleteProblemFields } from "../leitner/leitnerHelpers.js";

const LEARNING_BOX_MAX = 5;
const SAMPLE_SIZE = 10;

/** Attempts with a readable date, oldest first. Unreadable dates are dropped (and counted by callers via length). */
export function orderAttempts(attempts) {
  return (attempts || [])
    .map((attempt) => ({ attempt, time: toTimestamp(attempt.attempt_date) }))
    .filter(({ time }) => Number.isFinite(time))
    .sort((a, b) => a.time - b.time)
    .map(({ attempt }) => attempt);
}

/**
 * A copy of the problem rebuilt from its full attempt history: stability,
 * difficulty, schedule, last attempt, box and attempt_stats all come from the
 * replay, and obsolete fields are stripped. With no usable attempts the
 * problem is returned (copied and stripped) otherwise untouched.
 */
export function replayAttempts(problem, attempts) {
  const ordered = orderAttempts(attempts);
  if (ordered.length === 0) return stripObsoleteProblemFields({ ...problem });

  const replayed = stripObsoleteProblemFields({
    ...problem,
    stability: 1,
    box_level: 1,
    attempt_stats: { total_attempts: 0, successful_attempts: 0, unsuccessful_attempts: 0 }
  });
  delete replayed.last_attempt_date;
  delete replayed.review_schedule;
  delete replayed.fsrs_difficulty;

  for (const attempt of ordered) {
    const { intervalDays, ...fields } = reviewProblem(replayed, attempt);
    Object.assign(replayed, fields);
    updateProblemStats(replayed, attempt);
  }
  return replayed;
}

const isDue = (problem, now) => {
  const due = toTimestamp(problem.review_schedule);
  return Number.isFinite(due) && due <= now.getTime();
};

const boxOf = (problem) => Math.round(problem.box_level || 1);

function tally(values) {
  return values.reduce((counts, value) => {
    counts[value] = (counts[value] || 0) + 1;
    return counts;
  }, {});
}

/**
 * What a replay would do to the user's real data, without writing anything.
 * @param {Array} problems - problem records as stored
 * @param {Object} attemptsByProblemId - problem_id -> attempts[]
 */
export function buildMigrationPreview(problems, attemptsByProblemId, now = new Date()) {
  const rows = (problems || []).map((problem) => {
    const after = replayAttempts(problem, attemptsByProblemId[problem.problem_id] || []);
    return { problem, after };
  });

  const dueBefore = rows.filter(({ problem }) => isDue(problem, now));
  const dueAfter = rows.filter(({ after }) => isDue(after, now));

  const moves = rows.reduce(
    (acc, { problem, after }) => {
      const delta = boxOf(after) - boxOf(problem);
      acc[delta > 0 ? "up" : delta < 0 ? "down" : "same"]++;
      return acc;
    },
    { up: 0, down: 0, same: 0 }
  );

  const biggestMoves = rows
    .map(({ problem, after }) => ({
      leetcode_id: problem.leetcode_id,
      title: problem.title,
      boxBefore: boxOf(problem),
      boxAfter: boxOf(after),
      dueBefore: problem.review_schedule || null,
      dueAfter: after.review_schedule || null
    }))
    .sort((a, b) => Math.abs(b.boxAfter - b.boxBefore) - Math.abs(a.boxAfter - a.boxBefore))
    .slice(0, SAMPLE_SIZE);

  return {
    problemCount: rows.length,
    dueNow: { before: dueBefore.length, after: dueAfter.length },
    learningDueNow: {
      before: dueBefore.filter(({ problem }) => boxOf(problem) <= LEARNING_BOX_MAX).length,
      after: dueAfter.filter(({ after }) => boxOf(after) <= LEARNING_BOX_MAX).length
    },
    boxMoves: moves,
    boxHistogram: {
      before: tally(rows.map(({ problem }) => boxOf(problem))),
      after: tally(rows.map(({ after }) => boxOf(after)))
    },
    biggestMoves
  };
}
