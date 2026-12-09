import { fetchAllProblems as getAllProblems } from "../../db/stores/problems.js";
// eslint-disable-next-line no-restricted-imports
import { dbHelper } from "../../db/index.js";
import { updateProblemStats, stripObsoleteProblemFields } from "./leitnerHelpers.js";
import { reviewProblem } from "../fsrs/fsrsAdapter.js";
import { replayAttempts, buildMigrationPreview, traceReplay } from "../fsrs/fsrsMigration.js";

const openDB = dbHelper.openDB;

/** All attempts for one problem, from the by_problem_id index (dates may be Date objects or strings). */
async function getProblemAttempts(problemId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["attempts"], "readonly");
    const request = transaction.objectStore("attempts").index("by_problem_id").getAll(IDBKeyRange.only(problemId));
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Rebuilds a problem from its full attempt history by replaying every attempt
 * through FSRS in date order. The schedule is anchored on the real last
 * attempt, never on "now", so a problem idle for 200 days comes back overdue
 * instead of having its backlog erased by a recompute.
 */
export async function evaluateAttempts(problem) {
  const problemId = problem.problem_id || problem.id;
  const attempts = await getProblemAttempts(problemId);
  return replayAttempts(problem, attempts);
}

/**
 * Schedules the problem's next review with FSRS after an attempt. The adapter
 * reads the card from the problem BEFORE this attempt is counted, so the
 * schedule is computed first and attempt_stats is bumped afterwards.
 */
function calculateLeitnerBox(problem, attemptData) {
  const { intervalDays, ...scheduleFields } = reviewProblem(problem, attemptData);
  Object.assign(problem, scheduleFields);
  stripObsoleteProblemFields(problem);
  problem = updateProblemStats(problem, attemptData);

  console.info("FSRS schedule updated:", {
    nextReviewDays: intervalDays,
    stability: problem.stability,
    difficulty: problem.fsrs_difficulty,
    boxLevel: problem.box_level,
    timeSpent: attemptData?.time_spent,
    success: attemptData?.success,
  });

  return problem;
}

/**
 * Read-only: what replaying every problem through FSRS would change (boxes,
 * how many reviews are due today), so the numbers can be checked before the
 * migration writes anything.
 */
async function previewFsrsMigration() {
  const problems = await getAllProblems();
  const db = await openDB();
  const attempts = await new Promise((resolve, reject) => {
    const request = db.transaction(["attempts"], "readonly").objectStore("attempts").getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });

  const attemptsByProblemId = {};
  attempts.forEach((attempt) => {
    (attemptsByProblemId[attempt.problem_id] ||= []).push(attempt);
  });
  return buildMigrationPreview(problems, attemptsByProblemId);
}

/**
 * Read-only: replays one problem's attempts through FSRS one at a time and
 * prints a row per attempt (gap, recall at that moment, grade, resulting
 * stability), to see how its stability was reached.
 * @param {number} leetcodeId
 * @returns {Promise<Array|null>} the rows, or null when no such problem is stored
 */
async function traceFsrsProblem(leetcodeId) {
  const problems = await getAllProblems();
  const problem = problems.find((p) => Number(p.leetcode_id) === Number(leetcodeId));
  if (!problem) {
    console.warn(`No stored problem with leetcode_id ${leetcodeId}`);
    return null;
  }
  const steps = traceReplay(problem, await getProblemAttempts(problem.problem_id));
  console.log(`${problem.title}: stored stability ${problem.stability}, due ${problem.review_schedule}`);
  console.table(steps);
  return steps;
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
  calculateLeitnerBox,
  previewFsrsMigration,
  traceFsrsProblem,
  updateProblemsWithAttemptStats,
};
