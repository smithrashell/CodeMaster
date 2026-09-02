import {
  updateStabilityFSRS,
  fetchAllProblems as getAllProblems,
} from "../../db/stores/problems.js";
// eslint-disable-next-line no-restricted-imports
import { dbHelper } from "../../db/index.js";
import {
  BOX_INTERVALS,
  calculateTimePerformanceScore,
  applyBoxLevelAdjustments,
  applyStabilityAdjustment,
  calculateNextReviewDate,
  updateProblemStats
} from "./leitnerHelpers.js";

const openDB = dbHelper.openDB;

export async function evaluateAttempts(problem) {
  const db = await openDB();
  const problemId = problem.problem_id || problem.id;
  console.info("evaluateAttempt - problemId and problem", problemId, problem);

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["attempts"], "readonly");
    const attemptStore = transaction.objectStore("attempts");
    // Use simple by_problem_id index to avoid compound key type mismatches
    // (attempt_date may be stored as Date objects or ISO strings depending on version)
    const index = attemptStore.index("by_problem_id");
    const range = IDBKeyRange.only(problemId);

    const cursorRequest = index.openCursor(range);
    const attempts = [];

    cursorRequest.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        attempts.push(cursor.value);
        cursor.continue();
      } else {
        console.info(`evaluateAttempts: Found ${attempts.length} attempts for problem ${problemId}`);

        // Replay stability FIRST: reassessBoxLevel schedules the next review
        // through calculateNextReviewDate, which multiplies by stability, so
        // assigning it afterwards (as this used to) scheduled against the
        // PREVIOUS stability value. Each step is clamped inside
        // updateStabilityFSRS, so a long history can't run the value away.
        let stability = 1.0;
        for (const attempt of attempts) {
          const isSuccess = attempt.success;
          stability = updateStabilityFSRS(stability, !!isSuccess);
        }
        problem.stability = parseFloat(stability.toFixed(2));

        // Rebuild all stats from complete attempt history
        const updatedProblem = reassessBoxLevel(problem, attempts);

        resolve(updatedProblem);
      }
    };

    cursorRequest.onerror = (event) => {
      console.error(
        "Error in evaluating attempts for problem ID " + problemId,
        event.target.errorCode
      );
      reject(event.target.errorCode);
    };
  });
}

function reassessBoxLevel(problem, attempts) {
  // Sort by date
  attempts.sort((a, b) => {
    const dateA = new Date(a.attempt_date);
    const dateB = new Date(b.attempt_date);
    return dateA - dateB;
  });

  let stats = {
    total_attempts: 0,
    successful_attempts: 0,
    unsuccessful_attempts: 0,
  };

  const FAILURE_THRESHOLD = 3;

  // Start from the problem's existing box level, or default to 1 if not set
  let currentBoxLevel = Math.round(problem.boxLevel || problem.box_level || 1);
  let consecutiveFailures = 0;
  let totalPerceivedDifficulty = 0;

  for (const attempt of attempts) {
    // Use perceived_difficulty for user difficulty assessment, not actual difficulty
    totalPerceivedDifficulty += attempt.perceived_difficulty || 2; // Default to 2 (Medium)
    stats.total_attempts++;
    const isSuccess = attempt.success;
    isSuccess ? stats.successful_attempts++ : stats.unsuccessful_attempts++;

    if (isSuccess) {
      consecutiveFailures = 0;
      currentBoxLevel = Math.min(currentBoxLevel + 1, BOX_INTERVALS.length);
    } else {
      consecutiveFailures++;
      if (consecutiveFailures >= FAILURE_THRESHOLD) {
        currentBoxLevel = Math.max(currentBoxLevel - 1, 1);
        consecutiveFailures = 0;
      }
    }
  }

  problem.attempt_stats = stats;
  problem.cooldown_status = stats.unsuccessful_attempts >= FAILURE_THRESHOLD;
  problem.box_level = currentBoxLevel;
  console.info("problem.box_level", problem.box_level);

  // Restore last_attempt_date from the replayed history. This function exists
  // to rebuild properties from attempts when a record is corrupt, and the date
  // is one of them -- the live path writes it in updateProblemStats
  // (leitnerHelpers.js), so a record that skipped that path has it missing or
  // stale. The attempts array is already sorted ascending, so the final entry
  // is the most recent attempt.
  const lastAttempt = attempts[attempts.length - 1];
  const scheduledFrom = lastAttempt?.attempt_date || problem.last_attempt_date;
  if (scheduledFrom) {
    problem.last_attempt_date = scheduledFrom instanceof Date
      ? scheduledFrom.toISOString()
      : scheduledFrom;
  }

  // Delegated to the same function the per-attempt path uses, rather than
  // repeating the arithmetic with a second interval table. This path used to
  // apply NO stability multiplier at all, so running the recompute migration
  // silently rescheduled every problem on a different formula than the one
  // that wrote it. It also picks up the cooldown floor, which the old inline
  // version never applied (it tested `problem.CooldownStatus`, a field that
  // does not exist -- the real one is `cooldown_status`, set just above).
  //
  // Anchored on the real last attempt, not "now". The old code read
  // `problem.lastAttemptDate`, a camelCase field nothing has ever written, so
  // it always fell through to the current date -- meaning a full recompute
  // pushed EVERY problem's next review into the future and silently erased the
  // whole overdue backlog. A problem last attempted 200 days ago on a 30-day
  // interval is 170 days overdue and must come back reading that way.
  const { nextReviewDays, nextReviewDate } = calculateNextReviewDate(
    problem,
    { attempt_date: scheduledFrom }
  );
  console.info("nextReviewDays", nextReviewDays);

  problem.review_schedule = nextReviewDate;
  problem.consecutive_failures = consecutiveFailures;

  // Store perceived difficulty as numeric average (preserve original difficulty from standard problems)
  if (stats.total_attempts > 0) {
    problem.perceived_difficulty = Math.round(totalPerceivedDifficulty / stats.total_attempts);
  }

  return problem;
}

function calculateLeitnerBox(problem, attemptData) {
  console.info("CalculateLeitnerBox - attemptData", attemptData);
  console.info("problem", problem);

  // Step 1: Calculate time performance score
  const { timePerformanceScore, exceededTimeLimit } = calculateTimePerformanceScore(attemptData);

  // Step 2: Apply box level adjustments based on success/failure
  problem = applyBoxLevelAdjustments(problem, attemptData, timePerformanceScore);

  // Step 3: Apply FSRS stability adjustments
  problem = applyStabilityAdjustment(problem, attemptData, timePerformanceScore, updateStabilityFSRS);

  // Step 4: Calculate next review date
  const { nextReviewDays, nextReviewDate } = calculateNextReviewDate(problem, attemptData);
  problem.review_schedule = nextReviewDate;

  // Step 5: Update problem statistics
  problem = updateProblemStats(problem, attemptData);

  // Enhanced logging for debugging and telemetry
  console.info("CalculateLeitnerBox - problem.consecutive_failures", problem.consecutive_failures);
  console.info("Enhanced Leitner Calculation Results:", {
    nextReviewDays,
    stability: problem.stability,
    boxLevel: problem.box_level,
    timePerformanceScore,
    exceededTimeLimit,
    userIntent: attemptData?.user_intent,
    timeSpent: attemptData?.time_spent,
    success: attemptData?.success,
  });

  return problem;
}

async function updateProblemsWithAttemptStats() {
  const problems = await getAllProblems();

  // Phase 1: compute all updates (read-only, no writes)
  const updatedProblems = [];
  for (const problem of problems) {
    try {
      const updatedProblem = await evaluateAttempts(problem);
      updatedProblems.push(updatedProblem);
    } catch (error) {
      console.warn(`⚠️ Skipping problem ${problem.problem_id || problem.id}: ${error.message}`);
      updatedProblems.push(problem);
    }
  }

  // Phase 2: write all at once in a single atomic transaction
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["problems"], "readwrite");
    const store = tx.objectStore("problems");

    for (const problem of updatedProblems) {
      store.put(problem);
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });
}

export {
  reassessBoxLevel,
  calculateLeitnerBox,
  updateProblemsWithAttemptStats,
};
