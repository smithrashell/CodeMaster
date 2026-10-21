/**
 * Problem Service Session Assembly Functions
 * Extracted from problemService.js
 */

import { fetchAdditionalProblems, fetchAllProblems } from "../../db/stores/problems.js";
import { fetchProblemById } from "../../db/stores/standard_problems.js";
import { ScheduleService, isRecentlyAttempted, isDueForReview } from "../schedule/scheduleService.js";
import { StorageService } from "../storage/storageService.js";
import { calculateDecayScore } from "../../utils/leitner/Utils.js";
import { getTagMastery } from "../../db/stores/tag_mastery.js";
import logger from "../../utils/logging/logger.js";
import {
  scoreNewProblemCandidates,
  getRecentAttempts,
  getFailureTriggeredReviews
} from "../../db/stores/relatedProblemSelection.js";
import { filterProblemsByDifficultyCap, loadAvailableProblemsForSelection } from "../../db/stores/problemSelectionHelpers.js";
import { selectReplacementProblemsForCells, rankDueReviews, splitCountAcrossCells } from "../../db/stores/cellProblemSelection.js";
import { applySafetyGuardRails } from "../../utils/session/sessionBalancing.js";
import { MIN_NEW_PROBLEMS_PER_SESSION, MAX_LEARNING_BOX_LEVEL } from "../../utils/session/sessionConstants.js";
import { getRecentSessionAnalytics } from "../../db/stores/sessionAnalytics.js";
import {
  enrichReviewProblem,
  normalizeReviewProblem,
  filterValidReviewProblems,
  logReviewProblemsAnalysis
} from "./problemServiceHelpers.js";

/**
 * Checks if a problem is considered "Hard" difficulty.
 * Handles different object structures (standard_problem vs user_problem).
 *
 * @param {Object} p - Problem object
 * @returns {boolean} True if difficulty is Hard
 */
function isHardProblem(p) {
  if (!p) return false;
  const difficulty = p.difficulty;
  if (difficulty === 'Hard' || difficulty === 3) return true;

  // Sometimes Rating is a string "3" or "Hard"
  if (String(difficulty).toLowerCase() === 'hard' || difficulty == '3') return true;

  return false;
}

/**
 * Filter problems by hard cap
 *
 * @param {Array} problems - Problems to filter
 * @param {number} currentHardCount - Current number of hard problems in session
 * @param {number} maxHardProblems - Maximum allowed hard problems
 * @returns {Array} Filtered problems
 */
function filterByHardCap(problems, currentHardCount, maxHardProblems) {
  let count = currentHardCount;
  return problems.filter(p => {
    if (isHardProblem(p)) {
      if (count >= maxHardProblems) return false;
      count++;
    }
    return true;
  });
}

// ============================================================================
// ADAPTIVE LEARNING: TRIGGERED REVIEW SYSTEM (Priority 1)
// ============================================================================

/**
 * Add triggered reviews to session - mastered problems that reinforce struggling concepts
 * This is PRIORITY 1 in session composition - runs before regular reviews
 *
 * @param {Array} sessionProblems - Array to add problems to (modified in place)
 * @param {number} sessionLength - Maximum session length
 * @param {boolean} isOnboarding - Whether this is an onboarding session
 * @returns {Promise<number>} Number of triggered reviews added
 */
export async function addTriggeredReviewsToSession(sessionProblems, sessionLength, isOnboarding, maxHardProblems = Infinity) {
  if (isOnboarding) {
    logger.info("Skipping triggered reviews during onboarding");
    return 0;
  }

  try {
    // Get recent attempts from last 2 sessions
    const recentAttempts = await getRecentAttempts({ sessions: 2 });

    if (recentAttempts.length === 0) {
      logger.info("No recent attempts found - skipping triggered reviews");
      return 0;
    }

    // Find mastered problems that relate to struggling problems
    const triggeredReviews = await getFailureTriggeredReviews(recentAttempts);

    if (triggeredReviews.length === 0) {
      logger.info("No triggered reviews needed - user doing well or no related mastered problems");
      return 0;
    }

    // Add up to 2 triggered reviews (max per session)
    const maxTriggeredReviews = Math.min(2, sessionLength, triggeredReviews.length);
    const candidateReviews = triggeredReviews.slice(0, maxTriggeredReviews);
    const countBefore = sessionProblems.length;

    const triggeredReviewsWithMetadata = await Promise.all(candidateReviews.map(async (review) => {
      const enrichedProblem = await enrichReviewProblem(review.problem, fetchProblemById);
      const normalizedProblem = {
        ...enrichedProblem,
        id: enrichedProblem.id || enrichedProblem.leetcode_id,
        leetcode_id: enrichedProblem.leetcode_id,
        selectionReason: {
          type: 'triggered_review',
          reason: review.triggerReason,
          triggeredBy: review.triggeredBy,
          aggregateStrength: review.aggregateStrength,
          connectedProblems: review.connectedProblems
        }
      };

      // Ensure slug exists
      if (!normalizedProblem.slug) {
        normalizedProblem.slug = enrichedProblem.slug;
        if (!normalizedProblem.slug && enrichedProblem.title) {
          normalizedProblem.slug = enrichedProblem.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '');
        }
      }
      return normalizedProblem;
    }));

    // Ensure maxHardProblems is respected
    const currentHardCount = sessionProblems.filter(isHardProblem).length;
    const finalReviewsToAdd = filterByHardCap(triggeredReviewsWithMetadata, currentHardCount, maxHardProblems);

    sessionProblems.push(...finalReviewsToAdd);

    const addedCount = sessionProblems.length - countBefore;
    logger.info(`🌉 Added ${addedCount} triggered reviews (bridge problems) to session`);
    return addedCount;
  } catch (error) {
    logger.error("Error adding triggered reviews:", error);
    return 0;
  }
}

const LEGACY_REVIEW_SHARE = 0.3;

/**
 * Slots for learning reviews: what's left after reserving the new-problem count
 * (never below 1), or the legacy 30% share when no count is given. When the
 * backlog gate has paused new problems, reviews take every slot.
 */
export function getReviewSlotCount(remainingSlots, numberOfNewProblems, pauseNewProblems = false) {
  if (pauseNewProblems) return Math.max(0, remainingSlots);
  if (numberOfNewProblems === undefined || numberOfNewProblems === null) {
    return Math.ceil(remainingSlots * LEGACY_REVIEW_SHARE);
  }
  const newReserve = Math.max(MIN_NEW_PROBLEMS_PER_SESSION, numberOfNewProblems);
  return Math.max(0, remainingSlots - newReserve);
}

/**
 * Add learning review problems to session (box levels 1-5 only)
 * This is PRIORITY 2 in session composition - runs after triggered reviews
 * Mastered problems (box 6-8) are now handled contextually by triggered reviews
 *
 * @param {Array} sessionProblems - Array to add problems to (modified in place)
 * @param {number} sessionLength - Maximum session length
 * @param {boolean} isOnboarding - Whether this is an onboarding session
 * @param {Array} allProblems - All user problems for fallback analysis
 * @param {Object} [options]
 * @param {number} [options.maxHardProblems] - Hard-problem cap for the session
 * @param {string} [options.currentDifficultyCap] - Difficulty ceiling for reviews
 * @param {number} [options.numberOfNewProblems] - New problems the session will hold; reviews fill the rest. Omit for the legacy 30% share.
 * @param {boolean} [options.pauseNewProblems] - Backlog gate is on: no new problems this session, reviews take every slot.
 * @returns {Promise<number>} Number of learning reviews added
 */
export async function addReviewProblemsToSession(sessionProblems, sessionLength, isOnboarding, allProblems, options = {}) {
  const { maxHardProblems = Infinity, currentDifficultyCap = 'Hard', numberOfNewProblems, pauseNewProblems = false } = options;
  if (isOnboarding) {
    logger.info("Skipping review problems during onboarding - focusing on new problem distribution");
    return 0;
  }

  const allReviewProblems = await ScheduleService.getDailyReviewSchedule(null);
  logger.info(`Found ${allReviewProblems?.length || 0} total problems due for review from Leitner system`);

  const enrichedReviewProblems = await Promise.all(
    (allReviewProblems || []).map(reviewProblem => enrichReviewProblem(reviewProblem, fetchProblemById))
  );

  // Filter to only include LEARNING reviews (box level 1-5)
  // Mastered reviews (box 6-8) are now handled by triggered reviews or passive fill
  const learningReviewProblems = filterValidReviewProblems(enrichedReviewProblems)
    .filter(p => {
      const boxLevel = p.box_level || p.boxLevel || 1;
      return boxLevel <= MAX_LEARNING_BOX_LEVEL;
    })
    .map(normalizeReviewProblem);

  const masteredReviewCount = enrichedReviewProblems.filter(p => {
    const boxLevel = p.box_level || p.boxLevel || 1;
    return boxLevel > MAX_LEARNING_BOX_LEVEL;
  }).length;

  // Review slots: everything the new-problem count doesn't claim. The session
  // length already shrinks/grows with performance (computeSessionLength), so a
  // struggling user gets a shorter session but the same one new problem, and
  // the rest goes to reviews instead of low-priority filler. Callers that don't
  // pass a new-problem count keep the old ~30% share.
  const remainingSlots = sessionLength - sessionProblems.length;
  const reviewSlots = getReviewSlotCount(remainingSlots, numberOfNewProblems, pauseNewProblems);
  // Orders the due set for slot assignment only -- urgency band first (a review
  // a full box interval past due outranks one that came due today), cell
  // affinity within a band, lowest predicted recall first. Never
  // delays or skips a due review, so spaced-repetition timing is unaffected.
  const rankedLearningReviews = await rankDueReviews(learningReviewProblems);

  // Remove what can't go in the session BEFORE taking the top slots, so a
  // capped or already-included review never wastes a slot that the next due
  // review could have used.
  const sessionIds = new Set(sessionProblems.map(p => p.id || p.leetcode_id));
  const uniqueReviewProblems = rankedLearningReviews.filter(p => !sessionIds.has(p.id || p.leetcode_id));
  const currentHardCount = sessionProblems.filter(isHardProblem).length;
  const hardCapFiltered = filterByHardCap(uniqueReviewProblems, currentHardCount, maxHardProblems);
  // Enforce the user's maxDifficulty ceiling (same cap applied to new problems)
  const eligibleReviewProblems = filterProblemsByDifficultyCap(hardCapFiltered, currentDifficultyCap);
  const filteredReviewProblems = eligibleReviewProblems.slice(0, Math.min(reviewSlots, eligibleReviewProblems.length));

  logReviewProblemsAnalysis(enrichedReviewProblems, learningReviewProblems, sessionProblems, filteredReviewProblems);
  filteredReviewProblems.forEach(p => {
    p.selectionReason = { type: 'learning_review' };
  });
  sessionProblems.push(...filteredReviewProblems);

  logger.info(`Added ${filteredReviewProblems.length} learning reviews (box 1-5) to session`);
  if (masteredReviewCount > 0) {
    logger.info(`📌 ${masteredReviewCount} mastered reviews (box 6-8) deferred to triggered/passive fill`);
  }

  if (filteredReviewProblems.length > 0) {
    logger.info(`Session has ${sessionProblems.length} problems, ${sessionLength - sessionProblems.length} slots for new problems`);
  }

  analyzeReviewProblems(learningReviewProblems, sessionLength, allProblems);
  return filteredReviewProblems.length;
}

export function analyzeReviewProblems(reviewProblems, sessionLength, allProblems) {
  if (reviewProblems.length === 0) {
    const hasAttemptedProblems = allProblems.length > 0;
    if (!hasAttemptedProblems) {
      logger.info(`New user detected - no review problems available. Session will contain only new problems.`);
    } else {
      logger.info(`No review problems due today. Session will contain only new problems.`);
    }
  } else if (reviewProblems.length < sessionLength) {
    logger.info(`Found ${reviewProblems.length} review problems due. Remaining ${sessionLength - reviewProblems.length} slots will be filled with new problems.`);
  } else {
    logger.info(`Found ${reviewProblems.length} review problems due (more than session length of ${sessionLength}).`);
  }
}

export async function addNewProblemsToSession(params) {
  const { sessionLength, sessionProblems, excludeIds, userFocusAreas,
    currentAllowedTags, currentDifficultyCap, isOnboarding, numberOfNewProblems, maxHardProblems = Infinity,
    isAutoNewProblems = false } = params;

  const remainingSlots = sessionLength - sessionProblems.length;
  // When "Automatic", backfill all empty slots when no reviews are present.
  // When an explicit number is set, always respect it regardless of reviews.
  const reviewsPresent = sessionProblems.length > 0;
  const shouldCapNewProblems = numberOfNewProblems !== undefined && numberOfNewProblems >= 0
    && (reviewsPresent || !isAutoNewProblems);
  const newProblemsNeeded = shouldCapNewProblems
    ? Math.min(numberOfNewProblems, remainingSlots)
    : remainingSlots;
  if (newProblemsNeeded <= 0) return;

  const candidatesNeeded = Math.min(newProblemsNeeded * 3, 50);
  const candidateProblems = await fetchAdditionalProblems(
    candidatesNeeded,
    excludeIds,
    userFocusAreas,
    currentAllowedTags,
    {
      userId: "session_state",
      currentDifficultyCap,
      isOnboarding
    }
  );

  // Limit Hard candidates to remaining hard slots
  const currentHardCount = sessionProblems.filter(isHardProblem).length;
  const hardSlotsRemaining = Math.max(0, maxHardProblems - currentHardCount);
  let hardIncluded = 0;
  const filteredCandidates = candidateProblems.filter(p => {
    if (isHardProblem(p)) {
      if (hardIncluded >= hardSlotsRemaining) return false;
      hardIncluded++;
    }
    return true;
  });

  const newProblems = await selectNewProblems(filteredCandidates, newProblemsNeeded, isOnboarding);

  const normalizedNewProblems = newProblems.map(p => {
    const normalized = {
      ...p,
      id: p.id || p.leetcode_id,
      // Explicit tag, matching every review path's convention (triggered_review/
      // learning_review/passive_mastered_review) -- sessionService.js's
      // checkAndCompleteSession splits new-vs-review accuracy off this exact
      // type value, and rebalanceSessionForPoorPerformance/
      // findCellBasedReplacements below key off it too. Previously relied on
      // selectionReason's ABSENCE to mean "new problem", which silently never
      // matched sessionService.js's `type === 'new_problem'` check -- see
      // docs/issues/new-vs-review-performance-split.md.
      selectionReason: { type: 'new_problem' }
    };

    if (!normalized.slug) {
      normalized.slug = p.slug;
    }

    if (!normalized.slug && p.title) {
      normalized.slug = p.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      logger.warn(`Generated slug from title for new problem: ${p.title} → ${normalized.slug}`);
    }

    if (p.attempt_stats) {
      normalized.attempts = p.attempt_stats.total_attempts > 0 ?
        [{ count: p.attempt_stats.total_attempts }] : [];
    } else if (!normalized.attempts) {
      normalized.attempts = [];
    }

    return normalized;
  });

  sessionProblems.push(...normalizedNewProblems);
  logger.info(`Added ${normalizedNewProblems.length}/${newProblemsNeeded} new problems${!isOnboarding ? ' with optimal path scoring' : ''}`);
}

function stripSelectionInternals(problems) {
  return problems.map(({ _sourceCell: _ignored, ...rest }) => rest);
}

/**
 * Narrows an already-ranked candidate pool down to `needed`, preserving the
 * per-cell allocation selectProblemsFromActiveCells made.
 *
 * The pool is over-fetched 3x (see addNewProblemsToSession), and each active
 * cell contributed its splitCountAcrossCells share of that larger number. A
 * flat slice of the globally-ranked list therefore lets one cell supply an
 * entire session, silently discarding the primary/secondary split the
 * traversal algorithm chose. Cells that can't fill their share hand the
 * remainder back in rank order, so this never returns fewer problems than a
 * flat slice would.
 * @param {Array<Object>} rankedProblems - descending by pathScore
 * @param {number} needed
 * @returns {Array<Object>}
 */
function takeAcrossCells(rankedProblems, needed) {
  const groups = new Map();
  for (const problem of rankedProblems) {
    const key = problem._sourceCell ?? "__untagged__";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(problem);
  }
  if (groups.size <= 1) return rankedProblems.slice(0, needed);

  const keys = [...groups.keys()];
  const shares = splitCountAcrossCells(needed, keys.length);
  const taken = [];
  const leftovers = [];

  keys.forEach((key, i) => {
    const group = groups.get(key);
    const share = shares[i] ?? 0;
    taken.push(...group.slice(0, share));
    leftovers.push(...group.slice(share));
  });

  if (taken.length < needed) {
    leftovers.sort((a, b) => (b.pathScore ?? 0) - (a.pathScore ?? 0));
    taken.push(...leftovers.slice(0, needed - taken.length));
  }

  logger.info(
    `Cell-aware selection: ${taken.length}/${needed} across ${keys.length} cells (${keys.join(", ")})`
  );
  return taken.slice(0, needed);
}

export async function selectNewProblems(candidateProblems, newProblemsNeeded, isOnboarding) {
  if (!candidateProblems || !Array.isArray(candidateProblems)) {
    logger.warn(`candidateProblems is ${candidateProblems === null ? 'null' : typeof candidateProblems}, returning empty array`);
    return [];
  }

  if (!isOnboarding && candidateProblems.length >= newProblemsNeeded) {
    logger.info(`Applying optimal path scoring to ${candidateProblems.length} candidates`);
    try {
      const tagMastery = await getTagMastery();
      const userState = {
        tagMastery: tagMastery.reduce((acc, tm) => {
          acc[tm.tag] = {
            mastered: tm.mastered,
            successRate: tm.totalAttempts > 0 ? tm.successfulAttempts / tm.totalAttempts : 0,
            attempts: tm.totalAttempts
          };
          return acc;
        }, {})
      };

      const scoredProblems = await scoreNewProblemCandidates(candidateProblems, userState);
      const selected = takeAcrossCells(scoredProblems, newProblemsNeeded);
      logger.info(`Selected ${selected.length} optimal problems`);
      return stripSelectionInternals(selected);
    } catch (error) {
      logger.error("Error applying optimal path scoring, falling back to standard selection:", error);
      return stripSelectionInternals(candidateProblems.slice(0, newProblemsNeeded));
    }
  } else {
    logger.info(`Using ${Math.min(candidateProblems.length, newProblemsNeeded)} problems (onboarding: ${isOnboarding})`);
    return stripSelectionInternals(candidateProblems.slice(0, newProblemsNeeded));
  }
}

/**
 * Add passive mastered reviews (box 6-8) if session still not full
 * This is PRIORITY 4 - only fills remaining slots after triggered reviews, learning reviews, and new problems
 *
 * @param {Array} sessionProblems - Array to add problems to (modified in place)
 * @param {number} sessionLength - Maximum session length
 * @param {boolean} isOnboarding - Whether this is an onboarding session
 * @returns {Promise<number>} Number of passive mastered reviews added
 */
export async function addPassiveMasteredReviews(sessionProblems, sessionLength, isOnboarding, maxHardProblems = Infinity) {
  if (isOnboarding || sessionProblems.length >= sessionLength) {
    return 0;
  }

  try {
    const allReviewProblems = await ScheduleService.getDailyReviewSchedule(null);
    if (!allReviewProblems || allReviewProblems.length === 0) {
      return 0;
    }

    const enrichedReviewProblems = await Promise.all(
      allReviewProblems.map(reviewProblem => enrichReviewProblem(reviewProblem, fetchProblemById))
    );

    // Filter to only mastered problems (box 6-8)
    const MIN_MASTERED_BOX_LEVEL = 6;
    const masteredReviews = filterValidReviewProblems(enrichedReviewProblems)
      .filter(p => {
        const boxLevel = p.box_level || p.boxLevel || 1;
        return boxLevel >= MIN_MASTERED_BOX_LEVEL;
      })
      .map(normalizeReviewProblem);

    // Exclude IDs already in session
    const sessionIds = new Set(sessionProblems.map(p => p.id || p.leetcode_id));
    const currentHardCount = sessionProblems.filter(isHardProblem).length;
    const availableMastered = filterByHardCap(
      masteredReviews.filter(p => !sessionIds.has(p.id || p.leetcode_id)),
      currentHardCount,
      maxHardProblems
    );

    // These are pure session filler (already mastered, box 6-8) -- there's no
    // retention risk either way, so the same ranking applies just as safely
    // here as it does in the box 1-5 tier above. The urgency band still earns
    // its keep: a mastered problem months past its 90/120-day interval is the
    // one worth resurfacing first.
    const rankedMastered = await rankDueReviews(availableMastered);

    // Only add what's needed to fill the session
    const slotsRemaining = sessionLength - sessionProblems.length;
    const passiveReviewsToAdd = rankedMastered.slice(0, slotsRemaining);

    // Mark as passive mastered review
    passiveReviewsToAdd.forEach(p => {
      p.selectionReason = {
        type: 'passive_mastered_review',
        reason: 'Session filler - mastered problem due for scheduled review'
      };
    });

    sessionProblems.push(...passiveReviewsToAdd);

    if (passiveReviewsToAdd.length > 0) {
      logger.info(`📚 Added ${passiveReviewsToAdd.length} passive mastered reviews (box 6-8) to fill session`);
    }

    return passiveReviewsToAdd.length;
  } catch (error) {
    logger.error("Error adding passive mastered reviews:", error);
    return 0;
  }
}

export async function addFallbackProblems(sessionProblems, sessionLength, allProblems, maxHardProblems = Infinity) {
  if (sessionProblems.length >= sessionLength) return;

  const usedIds = new Set();
  sessionProblems.forEach(p => {
    if (!p) return;
    if (p.id) usedIds.add(p.id);
    if (p.leetcode_id) usedIds.add(p.leetcode_id);
    if (p.problem_id) usedIds.add(p.problem_id);
  });

  // Filter and sort candidates before enrichment
  const fallbackCandidates = allProblems
    .filter(p => p && (p.leetcode_id || p.id || p.problem_id) && p.title)
    .filter((p) => {
      const isUsed = (p.id && usedIds.has(p.id)) ||
        (p.leetcode_id && usedIds.has(p.leetcode_id)) ||
        (p.problem_id && usedIds.has(p.problem_id));
      if (isUsed) return false;
      // Exclude problems not yet due for review
      const reviewDate = p.review_schedule || p.ReviewSchedule;
      if (reviewDate && !isDueForReview(reviewDate)) return false;
      return true;
    })
    .sort(problemSortingCriteria);

  // Enrich first, THEN check hard cap — raw problems often lack difficulty field
  for (const p of fallbackCandidates) {
    if (sessionProblems.length >= sessionLength) break;

    const enriched = await enrichReviewProblem(p, fetchProblemById);
    if (!enriched || !enriched.difficulty || !enriched.tags) continue;

    // Check hard cap after enrichment when difficulty is known
    if (isHardProblem(enriched)) {
      const currentHardCount = sessionProblems.filter(isHardProblem).length;
      if (currentHardCount >= maxHardProblems) continue;
    }

    sessionProblems.push(normalizeReviewProblem(enriched));
  }

  logger.info(`Added fallback problems. Session now has ${sessionProblems.length} problems.`);
}

export async function checkSafetyGuardRails(finalSession, currentDifficultyCap) {
  const sessionState = await StorageService.getSessionState();
  const sessionsAtCurrentDifficulty = sessionState?.escape_hatches?.sessions_at_current_difficulty || 0;
  const currentPromotionType = sessionState?.escape_hatches?.current_promotion_type || null;

  // Get recent performance for guard rail check
  const recentPerformance = await getRecentPerformanceForGuardRails();

  const guardRailResult = applySafetyGuardRails(
    finalSession,
    currentDifficultyCap,
    sessionsAtCurrentDifficulty,
    recentPerformance,
    currentPromotionType
  );

  if (guardRailResult.needsRebalance) {
    logger.warn(`Session difficulty imbalance detected: ${guardRailResult.message}`);

    if (guardRailResult.guardRailType === 'poor_performance_protection') {
      const rebalancedSession = await rebalanceSessionForPoorPerformance([...finalSession], guardRailResult);
      return { rebalancedSession, guardRailResult };
    }
  }

  return { rebalancedSession: null, guardRailResult };
}

async function getRecentPerformanceForGuardRails() {
  try {
    const recentAnalytics = await getRecentSessionAnalytics(3);
    if (!recentAnalytics || recentAnalytics.length === 0) return null;

    const totalAccuracy = recentAnalytics.reduce((sum, s) => sum + (s.accuracy || 0), 0);
    return {
      accuracy: totalAccuracy / recentAnalytics.length,
      sessionsAnalyzed: recentAnalytics.length
    };
  } catch (error) {
    logger.warn("Failed to get recent performance:", error);
    return null;
  }
}

async function rebalanceSessionForPoorPerformance(session, guardRailResult) {
  const { excessHard, replacementDifficulty } = guardRailResult;

  // Identify Hard problems to remove (from end of list)
  const hardProblems = session.filter(p => p.difficulty === 'Hard');
  const problemsToRemove = hardProblems.slice(-excessHard);
  const removedIds = new Set(problemsToRemove.map(p => p.id || p.leetcode_id));

  // Replacements are always sourced through the cell model now -- tag/ladder
  // replacement scoring (findReplacementProblems) was removed entirely, it
  // duplicated what cell availability + cell difficulty already does,
  // working off the same flat-tag relationship data the cell system already
  // replaced for primary selection. See docs/issues/dead-tag-ladder-selection-code.md.
  //
  // WHICH pool the cell filter searches still has to depend on what's being
  // replaced, though: review problems carry `cell` too (via
  // enrichReviewProblem), but they're already-attempted problems being
  // resurfaced for retention -- pulling a replacement from the
  // available-NEW-problems pool would silently turn a review slot into a
  // new-problem slot, corrupting session composition and the new-vs-review
  // accuracy split (docs/issues/new-vs-review-performance-split.md). So new
  // and review removals search two different pools through the same
  // cell-filtering mechanism, not one shared pool.
  const newProblemRemovals = problemsToRemove.filter(p => p.selectionReason?.type === 'new_problem');
  const reviewRemovals = problemsToRemove.filter(p => p.selectionReason?.type !== 'new_problem');

  const newProblemReplacements = await findCellBasedNewProblemReplacements(
    newProblemRemovals, replacementDifficulty, removedIds, session
  );
  const reviewReplacements = await findCellBasedReviewReplacements(
    reviewRemovals, replacementDifficulty, removedIds, session
  );
  const replacements = [...newProblemReplacements, ...reviewReplacements];

  // Remove excess Hard problems
  for (let i = session.length - 1; i >= 0; i--) {
    const problemId = session[i].id || session[i].leetcode_id;
    if (removedIds.has(problemId)) {
      session.splice(i, 1);
    }
  }

  // Add replacements
  session.push(...replacements);

  logger.info(
    `Rebalanced: removed ${excessHard} Hard, added ${replacements.length} ${replacementDifficulty} `
    + `(${newProblemReplacements.length} new-problem, ${reviewReplacements.length} review, both cell-based)`
  );
  return session;
}

/**
 * Sources replacements for removed new-problem (cell-selected) Hard problems
 * from the available-NEW-problems pool, filtered/ranked by cell -- never
 * tag/ladder scoring. Stays inside the cell graph even when it can't fully
 * fill the count (same "return fewer than requested rather than reach
 * outside the model" philosophy as cellProblemSelection.js's primary
 * selection path).
 */
async function findCellBasedNewProblemReplacements(removedProblems, targetDifficulty, excludeIds, currentSession) {
  if (removedProblems.length === 0) return [];

  try {
    const cellIds = removedProblems.map(p => p.cell).filter(Boolean);
    if (cellIds.length === 0) {
      logger.warn("Removed new-problem entries have no cell data, cannot source cell-based replacements");
      return [];
    }

    const currentSessionIds = new Set(currentSession.map(p => p.id || p.leetcode_id));
    const allExcludeIds = new Set([...excludeIds, ...currentSessionIds]);

    const { availableProblems } = await loadAvailableProblemsForSelection(null, fetchAllProblems);
    const pool = availableProblems.filter(p => !allExcludeIds.has(p.id));

    const replacements = await selectReplacementProblemsForCells(
      cellIds, removedProblems.length, targetDifficulty, pool, allExcludeIds
    );
    // Tag matches addNewProblemsToSession's convention -- keeps the
    // new-vs-review accuracy split (sessionService.js) correct for these too.
    replacements.forEach(p => { p.selectionReason = { type: 'new_problem' }; });

    logger.info(`Found ${replacements.length} cell-based new-problem replacements`);
    return replacements;
  } catch (error) {
    logger.error("Error finding cell-based new-problem replacements:", error);
    return [];
  }
}

/**
 * Sources replacements for removed review-sourced Hard problems from the
 * due-review pool (same source addReviewProblemsToSession uses), filtered/
 * ranked by cell -- keeps the replacement a review, not a new problem.
 */
async function findCellBasedReviewReplacements(removedProblems, targetDifficulty, excludeIds, currentSession) {
  if (removedProblems.length === 0) return [];

  try {
    const cellIds = removedProblems.map(p => p.cell).filter(Boolean);
    if (cellIds.length === 0) {
      logger.warn("Removed review entries have no cell data, cannot source cell-based replacements");
      return [];
    }

    const currentSessionIds = new Set(currentSession.map(p => p.id || p.leetcode_id));
    const allExcludeIds = new Set([...excludeIds, ...currentSessionIds]);

    const dueReviews = await ScheduleService.getDailyReviewSchedule(null);
    const enrichedDueReviews = await Promise.all(
      (dueReviews || []).map(p => enrichReviewProblem(p, fetchProblemById))
    );
    const pool = filterValidReviewProblems(enrichedDueReviews)
      .filter(p => !allExcludeIds.has(p.id) && !allExcludeIds.has(p.leetcode_id));

    const replacements = await selectReplacementProblemsForCells(
      cellIds, removedProblems.length, targetDifficulty, pool, allExcludeIds
    );
    replacements.forEach(p => { p.selectionReason = { type: 'learning_review' }; });

    logger.info(`Found ${replacements.length} cell-based review replacements`);
    return replacements;
  } catch (error) {
    logger.error("Error finding cell-based review replacements:", error);
    return [];
  }
}

export function logFinalSessionComposition(sessionWithReasons, sessionLength, reviewProblemsCount, triggeredReviewsCount = 0) {
  logger.info(`Final session composition:`);
  logger.info(`   Total problems: ${sessionWithReasons.length}/${sessionLength}`);
  logger.info(`   Review problems: ${reviewProblemsCount}`);
  if (triggeredReviewsCount > 0) {
    logger.info(`      - Triggered reviews (bridge problems): ${triggeredReviewsCount}`);
    logger.info(`      - Learning/passive reviews: ${reviewProblemsCount - triggeredReviewsCount}`);
  }
  logger.info(`   New problems: ${sessionWithReasons.length - reviewProblemsCount}`);
  logger.info(`   Problems with reasoning: ${sessionWithReasons.filter((p) => p.selectionReason).length}`);
}

export function deduplicateById(problems) {
  const seen = new Set();
  let kept = 0;
  let filtered = 0;

  const result = problems.filter((problem, index) => {
    const problemId = problem.id || problem.leetcode_id;

    if (index < 3) {
      logger.info(`Deduplication [${index}]:`, {
        title: problem.title,
        id: problem.id,
        leetcode_id: problem.leetcode_id,
        problemId,
        alreadySeen: seen.has(problemId)
      });
    }

    if (!problemId || seen.has(problemId)) {
      filtered++;
      return false;
    }
    seen.add(problemId);
    kept++;
    return true;
  });

  logger.info(`Deduplication summary: kept=${kept}, filtered=${filtered}, total=${problems.length}`);
  return result;
}

/**
 * Filters out problems that were recently attempted based on Leitner box-level intervals.
 * Acts as a catch-all guard to prevent same-day re-review (massed practice).
 * New problems (no last_attempt_date) always pass through.
 */
export function filterRecentlyAttemptedProblems(problems) {
  return problems.filter(p => {
    const lastAttemptDate = p.last_attempt_date;
    const boxLevel = p.box_level || p.boxLevel;

    // No attempt data = new problem, always keep
    if (!lastAttemptDate) return true;

    // Use existing isRecentlyAttempted (box-level-aware intervals)
    if (isRecentlyAttempted(lastAttemptDate, boxLevel || 1)) {
      logger.info(`Filtered recently-attempted problem: ${p.title || p.id} (last: ${lastAttemptDate}, box: ${boxLevel})`);
      return false;
    }
    return true;
  });
}

export function problemSortingCriteria(a, b) {
  const reviewDateA = new Date(a.review_schedule);
  const reviewDateB = new Date(b.review_schedule);

  if (reviewDateA < reviewDateB) return -1;
  if (reviewDateA > reviewDateB) return 1;

  const totalAttemptsA = a.attempt_stats?.total_attempts || 0;
  const totalAttemptsB = b.attempt_stats?.total_attempts || 0;

  if (totalAttemptsA < totalAttemptsB) return -1;
  if (totalAttemptsA > totalAttemptsB) return 1;

  const successfulAttemptsA = a.attempt_stats?.successful_attempts || 0;
  const successfulAttemptsB = b.attempt_stats?.successful_attempts || 0;

  const aScore = calculateDecayScore(
    a.lastAttemptDate,
    totalAttemptsA > 0 ? successfulAttemptsA / totalAttemptsA : 0
  );
  const bScore = calculateDecayScore(
    b.lastAttemptDate,
    totalAttemptsB > 0 ? successfulAttemptsB / totalAttemptsB : 0
  );

  return bScore - aScore;
}

export async function getExistingProblemsAndExcludeIds() {
  const allProblems = await fetchAllProblems();
  const excludeIds = new Set(allProblems.filter(p => p && p.leetcode_id && p.title && p.title.trim()).map((p) => p.leetcode_id));
  return { allProblems, excludeIds };
}
