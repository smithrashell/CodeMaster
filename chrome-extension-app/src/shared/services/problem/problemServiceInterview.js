/**
 * Problem Service Interview Functions
 * Extracted from problemService.js
 */

import { buildAdaptiveSessionSettings } from "../../db/stores/sessions.js";
import { InterviewService } from "../session/interviewService.js";
import logger from "../../utils/logging/logger.js";
import { normalizeProblems } from "./problemNormalizer.js";

/**
 * Create interview session with specified mode
 */
export async function createInterviewSession(mode, fetchAndAssembleInterviewProblems, createSession) {
  const operationStart = Date.now();
  try {
    logger.info(`Creating interview session in ${mode} mode`);

    logger.info("Calling InterviewService.createInterviewSession");
    const configStart = Date.now();

    const interviewConfig = await InterviewService.createInterviewSession(mode);
    const configDuration = Date.now() - configStart;

    logger.info("InterviewService returned config:", {
      hasConfig: !!interviewConfig,
      sessionLength: interviewConfig?.sessionLength,
      hasCriteria: !!interviewConfig?.selectionCriteria,
      configTime: configDuration + 'ms'
    });

    logger.info("Calling fetchAndAssembleInterviewProblems");
    const problemsStart = Date.now();

    const PROBLEM_FETCH_TIMEOUT = 12000;
    const problemTimeout = new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`fetchAndAssembleInterviewProblems timed out after ${PROBLEM_FETCH_TIMEOUT}ms`)), PROBLEM_FETCH_TIMEOUT);
    });

    const problems = await Promise.race([
      fetchAndAssembleInterviewProblems(
        interviewConfig.sessionLength,
        interviewConfig.selectionCriteria,
        mode
      ),
      problemTimeout
    ]);
    const problemsDuration = Date.now() - problemsStart;

    logger.info("fetchAndAssembleInterviewProblems returned:", {
      problemCount: problems?.length,
      firstProblem: problems?.[0]?.title,
      problemsTime: problemsDuration + 'ms'
    });

    const result = {
      problems,
      session_type: mode,
      interviewConfig: interviewConfig.config,
      interviewMetrics: interviewConfig.interviewMetrics,
      createdAt: interviewConfig.createdAt,
      // Baseline for the "level up" interview cadence: how many cells were
      // mastered when this interview ran. shouldCreateInterviewSession compares
      // today's count against it to detect new mastery. Read off the criteria
      // already built above rather than re-querying node mastery.
      masteredCellCount: interviewConfig.selectionCriteria?.masteredCells?.length ?? 0
    };

    const totalDuration = Date.now() - operationStart;
    logger.info("Returning interview session data:", {
      problemCount: result.problems?.length,
      session_type: result.session_type,
      hasConfig: !!result.interviewConfig,
      totalTime: totalDuration + 'ms'
    });

    return result;
  } catch (error) {
    const totalDuration = Date.now() - operationStart;
    logger.error("ERROR creating interview session:", error);
    logger.error(`Failed after ${totalDuration}ms`);

    if (error.message.includes('timed out')) {
      logger.error("Interview session creation timed out - likely database or service hang");
      throw new Error(`Interview session creation timed out after ${totalDuration}ms: ${error.message}`);
    }

    logger.info("Falling back to standard session creation");
    try {
      const fallbackProblems = await createSession();
      return {
        problems: fallbackProblems,
        session_type: 'standard',
        error: `Interview session failed: ${error.message}`,
        fallbackUsed: true
      };
    } catch (fallbackError) {
      logger.error("Even fallback session creation failed:", fallbackError);
      throw new Error(`Both interview and fallback session creation failed: ${error.message}`);
    }
  }
}

/** Stable id for dedup across buckets — interview problems come from the user's `problems` store. */
function problemKey(problem) {
  return problem.leetcode_id ?? problem.id ?? problem.problem_id;
}

/**
 * Picks `count` problems for one bucket of the mix, preferring problems that
 * sit at their own cell's current difficulty and whose solution chain the
 * learner has actually met.
 *
 * Both preferences are SOFT, ordered rather than filtered — the house style
 * everywhere else in cell selection (cellProblemSelection.js's identical
 * chain-readiness tiebreak). An interview that can only be filled with
 * off-target problems should still run; it just shouldn't reach for them
 * while on-target ones are available.
 * @param {Object[]} pool - classified problems carrying `_cell` and `_difficulty`
 * @param {string[]} cells - the bucket's cells
 * @param {number} count
 * @param {Map<string,string>} difficultyTargets - cell id -> target tier
 * @param {(problem:Object)=>boolean} isChainReady
 * @param {Set} usedKeys - mutated: keys already taken by earlier buckets
 * @returns {Object[]}
 */
function pickForBucket(pool, cells, count, difficultyTargets, isChainReady, usedKeys) {
  if (count <= 0 || !cells || cells.length === 0) return [];

  const cellSet = new Set(cells);
  const candidates = pool.filter((p) => cellSet.has(p._cell) && !usedKeys.has(problemKey(p)));

  const ranked = candidates
    .map((problem) => ({
      problem,
      onTarget: problem._difficulty === difficultyTargets.get(problem._cell) ? 0 : 1,
      chainCold: isChainReady(problem) ? 0 : 1,
      shuffle: Math.random()
    }))
    .sort((a, b) => a.onTarget - b.onTarget || a.chainCold - b.chainCold || a.shuffle - b.shuffle)
    .slice(0, count)
    .map((entry) => entry.problem);

  ranked.forEach((p) => usedKeys.add(problemKey(p)));
  return ranked;
}

/**
 * Apply interview problem mix based on selection criteria.
 *
 * Three buckets, all sourced from real DS×Technique cells: mastered and
 * near-mastery from node mastery, and the challenging/wildcard slice from
 * pattern_stats adjacency (selectionCriteria.stretchCells). The stretch
 * bucket used to be "every problem not already picked", which could serve a
 * cell sharing no axis with anything the learner had practiced.
 *
 * Within each bucket, problems at the cell's own current difficulty
 * (cell_progress) come first, so an interview tests the tier the learner is
 * actually working at instead of shuffling across every tier the cell has.
 * @param {Object[]} availableProblems
 * @param {Object} selectionCriteria
 * @param {number} sessionLength
 * @param {(problem:Object)=>boolean} [isChainReady]
 * @returns {Object[]}
 */
export function applyProblemMix(availableProblems, selectionCriteria, sessionLength, isChainReady = () => true) {
  logger.info("Applying interview problem mix");
  const { problemMix, difficultyTargets = new Map() } = selectionCriteria;

  const masteredCount = Math.floor(sessionLength * (problemMix.mastered || 0));
  const nearMasteryCount = Math.floor(sessionLength * (problemMix.nearMastery || 0));
  // Both modes name this slice differently ("challenging" / "wildcard"); the
  // remainder is whatever the first two buckets' floors left over.
  const stretchCount = sessionLength - masteredCount - nearMasteryCount;

  logger.info(`Problem distribution - Mastered: ${masteredCount}, Near-mastery: ${nearMasteryCount}, Stretch: ${stretchCount}`);

  const usedKeys = new Set();
  const selectedProblems = [];

  const buckets = [
    { name: "mastered", cells: selectionCriteria.masteredCells, count: masteredCount },
    { name: "near-mastery", cells: selectionCriteria.nearMasteryCells, count: nearMasteryCount },
    { name: "stretch", cells: selectionCriteria.stretchCells, count: stretchCount }
  ];

  for (const bucket of buckets) {
    const picks = pickForBucket(
      availableProblems, bucket.cells, bucket.count, difficultyTargets, isChainReady, usedKeys
    );
    selectedProblems.push(...picks);
    logger.info(`Added ${picks.length}/${bucket.count} ${bucket.name} problems`);
  }

  return selectedProblems;
}

/**
 * Filter problems by allowed cells (DS×technique). Problems must already
 * carry `_cell` — see interviewCellHelpers.js's attachInterviewCellClassification.
 */
export function filterProblemsByCells(allProblems, selectionCriteria) {
  if (selectionCriteria && selectionCriteria.allowedCells && selectionCriteria.allowedCells.length > 0) {
    logger.info("Filtering by cells:", selectionCriteria.allowedCells);
    const filteredByCells = allProblems.filter(problem =>
      selectionCriteria.allowedCells.includes(problem._cell)
    );

    logger.info(`Problems matching cell criteria: ${filteredByCells.length}`);

    if (filteredByCells.length > 0) {
      return filteredByCells;
    } else {
      logger.warn("No problems found matching interview cell criteria, using all problems");
      return allProblems;
    }
  } else {
    logger.info("No cell filtering criteria provided, using all problems");
    return allProblems;
  }
}

/**
 * Tops the session up when the mix couldn't fill every slot — e.g. the
 * learner has no mastered cells yet, so that bucket contributed nothing.
 *
 * Dedups on problem id rather than object identity: the buckets above rank
 * and re-map their candidates, so identity is no longer a reliable "already
 * picked" test.
 */
export function ensureSufficientProblems(selectedProblems, availableProblems, sessionLength) {
  const result = [...selectedProblems];
  const usedKeys = new Set(result.map(problemKey));

  const remaining = availableProblems.filter((p) => !usedKeys.has(problemKey(p)));
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }

  for (const problem of remaining) {
    if (result.length >= sessionLength) break;
    result.push(problem);
    usedKeys.add(problemKey(problem));
  }

  return result;
}

/**
 * Handle interview session fallback when creation fails
 */
export async function handleInterviewSessionFallback(error, fetchAndAssembleSessionProblems) {
  logger.error("Error assembling interview problems:", error);
  logger.info("Attempting fallback to standard session");
  try {
    const settings = await buildAdaptiveSessionSettings();
    const fallbackProblems = await fetchAndAssembleSessionProblems(settings);
    logger.info(`Fallback session created with ${fallbackProblems.length} problems`);
    return fallbackProblems;
  } catch (fallbackError) {
    logger.error("Fallback session creation also failed:", fallbackError);
    throw new Error(`Both interview and fallback session creation failed: ${error.message}`);
  }
}

/**
 * Shuffle array utility function
 */
export function shuffleArray(array) {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Add interview metadata to normalized problems
 */
export function addInterviewMetadata(problems, mode) {
  const normalizedProblems = normalizeProblems(problems, 'interview');

  return normalizedProblems.map(problem => ({
    ...problem,
    interviewMode: mode,
    interviewConstraints: InterviewService.getInterviewConfig(mode),
    selectionReason: {
      shortText: `Selected for ${mode} interview practice`,
      context: `Interview mode: ${mode}`,
    }
  }));
}
