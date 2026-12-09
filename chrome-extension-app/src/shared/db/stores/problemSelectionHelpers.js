/**
 * Problem Selection Helpers
 *
 * The only two live exports left after removing tag/ladder-based selection
 * entirely (2026-07-10) -- cell-based selection (cellProblemSelection.js) is
 * the sole source of problems now, and it only needs the available-problems
 * pool. See docs/issues/dead-tag-ladder-selection-code.md.
 */

import { getAllStandardProblems } from "./standard_problems.js";
import { getExcludedIds } from "./excludedProblems.js";
import logger from "../../utils/logging/logger.js";

/**
 * Filters problems by difficulty cap
 * @param {Array} allProblems - All available problems
 * @param {string} currentDifficultyCap - Maximum difficulty allowed
 * @returns {Array} Filtered problems
 */
export function filterProblemsByDifficultyCap(allProblems, currentDifficultyCap) {
  const difficultyMap = { "Easy": 1, "Medium": 2, "Hard": 3 };
  const maxDifficulty = difficultyMap[currentDifficultyCap] || 3;
  return allProblems.filter(problem => {
    const problemDifficultyString = problem.difficulty || "Medium";
    const problemDifficultyNum = difficultyMap[problemDifficultyString] || 2;
    return problemDifficultyNum <= maxDifficulty;
  });
}

/**
 * Loads just the available-problems pool for selection: standard problems
 * minus already-attempted and permanently-excluded ids, minus anything
 * above the session's difficulty cap.
 * @param {string|null} currentDifficultyCap - Maximum difficulty allowed
 * @param {Function} fetchAllProblems - Function to fetch all attempted problems
 * @returns {Promise<{availableProblems: Object[]}>}
 */
export async function loadAvailableProblemsForSelection(currentDifficultyCap, fetchAllProblems) {
  const allProblems = await getAllStandardProblems();

  const [attemptedProblems, excludedIds] = await Promise.all([
    fetchAllProblems(),
    getExcludedIds()
  ]);
  const attemptedProblemIds = new Set(
    attemptedProblems.map(p => Number(p.leetcode_id))
  );
  logger.info(`Excluding ${attemptedProblemIds.size} attempted problems from selection`);
  logger.info(`Excluding ${excludedIds.size} permanently excluded problems from selection`);

  let availableProblems = allProblems.filter(problem => {
    const problemId = Number(problem.id || problem.leetcode_id);
    return !attemptedProblemIds.has(problemId) && !excludedIds.has(problemId);
  });
  logger.info(`Available problems after filtering attempts + exclusions: ${availableProblems.length}/${allProblems.length}`);

  if (currentDifficultyCap) {
    availableProblems = filterProblemsByDifficultyCap(availableProblems, currentDifficultyCap);
    logger.info(`Difficulty cap applied: ${currentDifficultyCap} (${availableProblems.length} problems)`);
  }

  return { availableProblems };
}
