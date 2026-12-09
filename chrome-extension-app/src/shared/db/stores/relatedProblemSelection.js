import { dbHelper } from "../index.js";
import {
  getChainNodeSet,
  scoreNodeOverlap,
  getStructuralCandidates,
  getProblemsInCell,
} from "../../constants/problemRelatedness.js";
import { getProblemMetadata, getProblemChain, getProblemClassification } from "../../constants/masteryNodes.js";
import { getUserRecentAttempts, getAllNodeRelationshipStrengths } from "./node_relationships.js";
import { buildCellDecisionHelpers, rankAdjacentCells } from "./cellSelection.js";
import { getAllTagMastery, getTagMastery } from "./tag_mastery.js";
import { getProblemsWithHighFailures } from "./problems.js";
import { fetchProblemById } from "./standard_problems.js";
import { getSessionPerformance } from "./sessions.js";
import { getExcludedIds } from "./excludedProblems.js";

const openDB = dbHelper.openDB;

/**
 * relatedProblemSelection — orchestration layer for everything
 * problem_relationships used to drive: similar-problems display, session
 * assembly's triggered-review priority, skip/prerequisite handling, and
 * new-problem re-ranking. Combines the pure structural chain/cell graph
 * (constants/problemRelatedness.js) with this user's real per-node
 * performance (db/stores/node_relationships.js) -- mirrors how
 * cellSelection.js already combines pure cellStats.js data with real
 * cell_progress/tag_mastery records.
 */

// Strength values center on a neutral baseline of 2.0 (see node_relationships.js);
// this turns that into a bounded 0.5x-2.0x multiplier, neutral (1x) when there's
// no recorded history yet for a given node pair.
function personalizedBoost(nodeSetA, nodeSetB, strengthMap) {
  let total = 0;
  let count = 0;
  for (const a of nodeSetA) {
    for (const b of nodeSetB) {
      if (a === b) continue;
      const strength = strengthMap.get(`${a}-${b}`) ?? strengthMap.get(`${b}-${a}`);
      if (strength === undefined) continue;
      total += strength;
      count++;
    }
  }
  if (count === 0) return 1;
  return Math.max(0.5, Math.min(2.0, total / count / 2.0));
}

const DIFFICULTY_ORDER = { Easy: 0, Medium: 1, Hard: 2 };

/**
 * Measures a candidate as a SCAFFOLD for the skipped problem rather than as a
 * neighbour of it.
 *
 * The distinction matters because ranking on raw chain overlap selects for the
 * opposite of what a prerequisite is. Skip 3Sum ([array, sorting, two
 * pointers]) and maximum overlap returns Assign Cookies -- an identical chain,
 * the same conceptual load, a synonym rather than a step down. A real scaffold
 * *drops* a concept: Remove Duplicates from Sorted Array ([array, two
 * pointers]) keeps the core technique and sheds the auxiliary one.
 *
 * `conceptsDropped` is then ranked ASCENDING, not descending -- the smallest
 * real simplification wins. Dropping everything down to [array] is technically
 * a subset but is no longer a prerequisite for 3Sum, just an array problem.
 * @param {Object} candidate - a getStructuralCandidates record
 * @param {{skippedNodeSet: Set<string>, skippedDiffNum: number, nodeStrengths: Map<string, number>}} context
 */
function measurePrerequisite(candidate, context) {
  const candidateChain = getChainNodeSet({ id: candidate.id });
  // A scaffold may shed concepts but must not shed the technique axis. On a
  // 2-node chain like Trapping Rain Water ([array, two pointers]) the only
  // proper subsets are single nodes, and [array] alone is not an easier
  // two-pointer problem -- it is a different kind of problem. Rejecting those
  // lets the ranking fall through to a same-chain, lower-difficulty candidate,
  // which is the real scaffold when a chain is already minimal.
  const candidateTechniques = getProblemChain({ id: candidate.id })?.techniques ?? [];
  const keepsTechniqueAxis = !context.skippedHasTechnique || candidateTechniques.length > 0;
  const isSubset =
    candidateChain.size > 0 &&
    candidateChain.size < context.skippedNodeSet.size &&
    keepsTechniqueAxis &&
    [...candidateChain].every((node) => context.skippedNodeSet.has(node));

  return {
    candidate,
    isSubset,
    conceptsDropped: isSubset ? context.skippedNodeSet.size - candidateChain.size : 0,
    tiersEasier: context.skippedDiffNum - (DIFFICULTY_ORDER[candidate.difficulty] ?? 1),
    sameCell: !!context.skippedCell && candidate.cell === context.skippedCell,
    overlap: candidate.overlap || 0,
    boost: personalizedBoost(candidateChain, context.skippedNodeSet, context.nodeStrengths),
  };
}

/**
 * SCAFFOLD ordering -- for "too difficult", where the learner can't reach the
 * problem and needs a smaller one. Explicit tiers rather than a weighted sum:
 * the old `overlap * boost + 0.2` collapsed a 1,591-candidate pool into a
 * handful of identical scores, so the winner fell out of node index iteration
 * order rather than anything pedagogical.
 */
function compareScaffolds(a, b) {
  // A genuine simplification beats a same-load neighbour, always.
  if (a.isSubset !== b.isSubset) return a.isSubset ? -1 : 1;
  // Among scaffolds, the smallest step down -- stay as close as possible.
  if (a.isSubset && a.conceptsDropped !== b.conceptsDropped) return a.conceptsDropped - b.conceptsDropped;
  // Graded, not the old flat bonus: two tiers easier beats one.
  if (a.tiersEasier !== b.tiersEasier) return b.tiersEasier - a.tiersEasier;
  if (a.sameCell !== b.sameCell) return a.sameCell ? -1 : 1;
  if (a.overlap !== b.overlap) return b.overlap - a.overlap;
  if (a.boost !== b.boost) return b.boost - a.boost;
  return Number(a.candidate.id) - Number(b.candidate.id); // deterministic
}

/**
 * RESTATEMENT ordering -- for "don't understand", where the concept itself is
 * unclear rather than out of reach.
 *
 * Deliberately the opposite of compareScaffolds on the point that matters: a
 * same-chain problem is the GOAL here, not a failure. The learner wants the
 * same idea posed differently, so dropping a concept would change the subject
 * rather than clarify it. Same cell leads, then chain overlap; easier is
 * preferred where available but never required, which is what keeps the UI's
 * "easier related problem" promise honest without forcing a step down.
 */
function compareRestatements(a, b) {
  if (a.sameCell !== b.sameCell) return a.sameCell ? -1 : 1;
  if (a.overlap !== b.overlap) return b.overlap - a.overlap;
  if (a.tiersEasier !== b.tiersEasier) return b.tiersEasier - a.tiersEasier;
  if (a.boost !== b.boost) return b.boost - a.boost;
  return Number(a.candidate.id) - Number(b.candidate.id); // deterministic
}

const REPLACEMENT_COMPARATORS = { scaffold: compareScaffolds, restate: compareRestatements };

/**
 * Walks a cell's ranked adjacent neighbors (same friction/mastery-closeness/
 * pool-size ranking the traversal algorithm itself uses) collecting problems
 * at or under `maxDiffNum`, stopping at the first neighbor with any -- same
 * "stay close" preference rankAdjacentCells already encodes.
 */
async function gatherAdjacentCellCandidates(cellId, excludeIds, maxDiffNum, difficultyOrder) {
  if (!cellId) return [];
  const masteryRecords = await getAllTagMastery();
  const { isCellMastered, getNodeCloseness } = buildCellDecisionHelpers([], masteryRecords);
  const neighbors = rankAdjacentCells(cellId, isCellMastered, getNodeCloseness);

  for (const neighbor of neighbors) {
    const pool = getProblemsInCell(neighbor.cell, { excludeIds }).filter(
      (p) => (difficultyOrder[p.difficulty] ?? 1) <= maxDiffNum
    );
    if (pool.length > 0) return pool;
  }
  return [];
}

async function getUserProblemRecord(leetcodeId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("problems", "readonly");
    const index = tx.objectStore("problems").index("by_leetcode_id");
    const request = index.get(Number(leetcodeId));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Problems related to `problemId` for the "Problems Like This" display --
 * structural chain-node overlap (same-cell problems naturally rank highest),
 * falling back to adjacent-cell problems when too few, both weighted by this
 * user's real per-node performance.
 * @param {number|string} problemId
 * @param {Object} [options]
 * @param {number} [options.limit]
 * @param {Array<number>} [options.excludeIds]
 * @returns {Promise<Array<{id, title, difficulty, slug, sharedNodes}>>}
 */
export async function getRelatedProblems(problemId, { limit = 10, excludeIds = [] } = {}) {
  const numericId = Number(problemId);
  const excludeSet = [...excludeIds.map(Number), numericId];
  const candidates = getStructuralCandidates({ id: numericId }, { excludeIds: excludeSet });

  if (candidates.length < limit) {
    const metadata = getProblemMetadata({ id: numericId });
    if (metadata?.cell) {
      const masteryRecords = await getAllTagMastery();
      const { isCellMastered, getNodeCloseness } = buildCellDecisionHelpers([], masteryRecords);
      const neighbors = rankAdjacentCells(metadata.cell, isCellMastered, getNodeCloseness);
      const seen = new Set(candidates.map((c) => c.id));
      for (const neighbor of neighbors) {
        if (candidates.length >= limit) break;
        const more = getProblemsInCell(neighbor.cell, { excludeIds: excludeSet }).filter((p) => !seen.has(p.id));
        more.forEach((p) => seen.add(p.id));
        candidates.push(...more);
      }
    }
  }

  const nodeStrengths = await getAllNodeRelationshipStrengths();
  const targetNodeSet = getChainNodeSet({ id: numericId });
  const scored = candidates.map((c) => {
    const boost = personalizedBoost(getChainNodeSet({ id: c.id }), targetNodeSet, nodeStrengths);
    return { ...c, finalScore: (c.overlap || 0.01) * boost };
  });
  scored.sort((a, b) => b.finalScore - a.finalScore);

  return scored.slice(0, limit).map((c) => ({
    id: c.id,
    title: c.title,
    difficulty: c.difficulty,
    slug: c.slug,
    sharedNodes: c.overlap,
  }));
}

/**
 * Prerequisite suggestion for a skipped problem: same-or-easier difficulty,
 * ranked as a SCAFFOLD (see measurePrerequisite/comparePrerequisites) rather
 * than by raw chain overlap, falling back through ranked adjacent cells when
 * the skipped problem's own chain nodes yield nothing. Keeps the user-data
 * enrichment step so the UI shows real status, not "NEW".
 * @param {number|string} problemId - the skipped problem
 * @param {Array<number>} [excludeIds] - already in the session
 * @returns {Promise<Object|null>}
 */
export async function findPrerequisiteProblem(problemId, excludeIds = [], { mode = "scaffold" } = {}) {
  if (!problemId) return null;

  try {
    const numericId = Number(problemId);
    const skippedNodeSet = getChainNodeSet({ id: numericId });
    if (skippedNodeSet.size === 0) return null;

    const skippedMetadata = getProblemMetadata({ id: numericId });
    // getProblemMetadata returns {id, title, slug, difficulty} and NOT cell, so
    // reading .cell off it was always undefined -- which made
    // gatherAdjacentCellCandidates return [] immediately and left the whole
    // adjacent-cell fallback dead. getProblemClassification is the view that
    // actually carries the cell.
    const skippedCell = getProblemClassification({ id: numericId })?.cell ?? null;
    const difficultyOrder = DIFFICULTY_ORDER;
    const skippedDiffNum = difficultyOrder[skippedMetadata?.difficulty || "Medium"] ?? 1;
    // Excluded problems are filtered here as well as at session assembly:
    // this path builds its pool from the bundled structural graph rather than
    // the session's available-problems pool, so without this a problem that
    // is permanently excluded -- or merely backing off after its own
    // "too difficult" skip -- could be handed straight back as somebody
    // else's prerequisite.
    const excludedIds = await getExcludedIds();
    const excludeSet = [...excludeIds.map(Number), numericId, ...excludedIds];

    let pool = getStructuralCandidates({ id: numericId }, { excludeIds: excludeSet }).filter(
      (c) => (difficultyOrder[c.difficulty] ?? 1) <= skippedDiffNum
    );
    if (pool.length === 0) {
      pool = await gatherAdjacentCellCandidates(skippedCell, excludeSet, skippedDiffNum, difficultyOrder);
    }
    if (pool.length === 0) return null;

    const nodeStrengths = await getAllNodeRelationshipStrengths();
    const context = {
      skippedNodeSet,
      skippedDiffNum,
      skippedCell,
      nodeStrengths,
      skippedHasTechnique: (getProblemChain({ id: numericId })?.techniques?.length ?? 0) > 0,
    };
    const measured = pool.map((candidate) => measurePrerequisite(candidate, context));
    measured.sort(REPLACEMENT_COMPARATORS[mode] ?? compareScaffolds);

    const best = measured[0]?.candidate;
    if (!best) return null;

    const fullProblem = await fetchProblemById(best.id);
    if (!fullProblem) return null;

    try {
      const userProblem = await getUserProblemRecord(best.id);
      if (userProblem) return { ...fullProblem, ...userProblem };
    } catch (err) {
      console.warn("Could not enrich prerequisite with user data:", err.message);
    }
    return fullProblem;
  } catch (error) {
    console.error("Error finding prerequisite:", error);
    return null;
  }
}

/**
 * Recent completed sessions' attempts, newest sessions first.
 * @param {Object} [options]
 * @param {number} [options.sessions]
 * @returns {Promise<Array>}
 */
export async function getRecentAttempts({ sessions = 2 } = {}) {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const sessionTx = db.transaction("sessions", "readonly");
    const sessionStore = sessionTx.objectStore("sessions");

    let sessionIndex;
    try {
      sessionIndex = sessionStore.index("by_date");
    } catch (error) {
      console.warn("by_date index not available, falling back to getAll");
      const allRequest = sessionStore.getAll();
      allRequest.onsuccess = () => {
        const allSessions = allRequest.result || [];
        const sortedSessions = allSessions
          .filter((s) => s.status === "completed")
          .sort((a, b) => new Date(b.date) - new Date(a.date))
          .slice(0, sessions);
        processSessionAttempts(sortedSessions.map((s) => s.id));
      };
      allRequest.onerror = () => reject(allRequest.error);
      return;
    }

    const recentSessionIds = [];
    const cursorRequest = sessionIndex.openCursor(null, "prev");

    cursorRequest.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor && recentSessionIds.length < sessions) {
        const session = cursor.value;
        if (session.status === "completed") {
          recentSessionIds.push(session.id);
        }
        cursor.continue();
      } else {
        processSessionAttempts(recentSessionIds);
      }
    };
    cursorRequest.onerror = () => reject(cursorRequest.error);

    async function processSessionAttempts(sessionIds) {
      if (sessionIds.length === 0) {
        resolve([]);
        return;
      }
      try {
        const attemptsTx = db.transaction("attempts", "readonly");
        const attemptsStore = attemptsTx.objectStore("attempts");

        let attemptsIndex;
        try {
          attemptsIndex = attemptsStore.index("by_session_id");
        } catch {
          const allRequest = attemptsStore.getAll();
          allRequest.onsuccess = () => {
            const allAttempts = allRequest.result || [];
            const sessionSet = new Set(sessionIds);
            resolve(allAttempts.filter((a) => sessionSet.has(a.session_id)));
          };
          allRequest.onerror = () => reject(allRequest.error);
          return;
        }

        const attempts = [];
        for (const sessionId of sessionIds) {
          const sessionAttempts = await new Promise((res, rej) => {
            const request = attemptsIndex.getAll(sessionId);
            request.onsuccess = () => res(request.result || []);
            request.onerror = () => rej(request.error);
          });
          attempts.push(...sessionAttempts);
        }
        resolve(attempts);
      } catch (error) {
        reject(error);
      }
    }
  });
}

/**
 * Problems needing reinforcement: recent failures plus chronic strugglers.
 * @param {Array} recentAttempts
 * @returns {Promise<Array<{leetcode_id, reason, unsuccessfulAttempts?}>>}
 */
export async function getProblemsNeedingReinforcement(recentAttempts) {
  const candidates = [];

  const recentFailures = recentAttempts.filter((a) => !a.success);
  for (const failure of recentFailures) {
    const leetcodeId = failure.leetcode_id || failure.problem_id;
    if (leetcodeId && !candidates.some((c) => c.leetcode_id === leetcodeId)) {
      candidates.push({ leetcode_id: leetcodeId, reason: "recent_failure" });
    }
  }

  const strugglingProblems = await getProblemsWithHighFailures({
    minUnsuccessfulAttempts: 3,
    maxBoxLevel: 4,
  });
  for (const problem of strugglingProblems) {
    const leetcodeId = problem.leetcode_id;
    if (leetcodeId && !candidates.some((c) => c.leetcode_id === leetcodeId)) {
      candidates.push({
        leetcode_id: leetcodeId,
        reason: "chronic_struggle",
        unsuccessfulAttempts: problem.attempt_stats?.unsuccessful_attempts || 0,
      });
    }
  }
  return candidates;
}

/**
 * Mastered problems (box 6-8) from the problems store.
 * @param {Object} [options]
 * @param {number} [options.minBoxLevel]
 * @returns {Promise<Array>}
 */
export async function getMasteredProblems({ minBoxLevel = 6 } = {}) {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction("problems", "readonly");
    const store = tx.objectStore("problems");

    let index;
    try {
      index = store.index("by_box_level");
    } catch (error) {
      const allRequest = store.getAll();
      allRequest.onsuccess = () => {
        resolve((allRequest.result || []).filter((p) => p.box_level >= minBoxLevel));
      };
      allRequest.onerror = () => reject(allRequest.error);
      return;
    }

    const masteredProblems = [];
    const levels = [6, 7, 8].filter((l) => l >= minBoxLevel);
    let completed = 0;

    for (const level of levels) {
      const request = index.getAll(level);
      request.onsuccess = () => {
        masteredProblems.push(...(request.result || []));
        completed++;
        if (completed === levels.length) resolve(masteredProblems);
      };
      request.onerror = () => reject(request.error);
    }
    if (levels.length === 0) resolve([]);
  });
}

/**
 * Mastered, review-due problems whose real chain nodes overlap with recently
 * struggled problems' chain nodes, weighted by this user's real per-node
 * performance -- session assembly's PRIORITY 1. Replaces the old pairwise
 * relationship-strength scoring with structural overlap + personalization,
 * same top-2, same-shape return as before.
 * @param {Array} recentAttempts
 * @returns {Promise<Array<{problem, triggerReason, connectedProblems, aggregateStrength, finalScore, triggeredBy}>>}
 */
export async function getFailureTriggeredReviews(recentAttempts) {
  const problemsNeedingHelp = await getProblemsNeedingReinforcement(recentAttempts);
  if (problemsNeedingHelp.length === 0) return [];

  const strugglingIds = problemsNeedingHelp.map((p) => Number(p.leetcode_id));
  const strugglingNodeSets = strugglingIds.map((id) => getChainNodeSet({ id }));
  const unionStrugglingNodes = new Set(strugglingNodeSets.flatMap((s) => [...s]));

  const allMasteredProblems = await getMasteredProblems({ minBoxLevel: 6 });
  const now = new Date();
  const masteredProblems = allMasteredProblems.filter((p) => {
    const reviewDate = p.review_schedule || p.ReviewSchedule;
    return !reviewDate || new Date(reviewDate) <= now;
  });
  if (masteredProblems.length === 0) return [];

  let tagMasteryMap = {};
  try {
    const tagMasteryData = await getTagMastery();
    tagMasteryMap = (tagMasteryData || []).reduce((acc, tm) => {
      acc[tm.tag?.toLowerCase()] = tm;
      return acc;
    }, {});
  } catch (error) {
    console.warn("Could not load tag mastery for decay boost:", error.message);
  }

  const nodeStrengths = await getAllNodeRelationshipStrengths();
  const scoredCandidates = [];

  for (const mastered of masteredProblems) {
    const masteredId = Number(mastered.leetcode_id);
    const masteredNodeSet = getChainNodeSet({ id: masteredId });
    if (masteredNodeSet.size === 0) continue;

    let overlapAggregate = 0;
    let connectedProblems = 0;
    const triggeredBy = [];
    strugglingIds.forEach((strugglingId, i) => {
      const overlap = scoreNodeOverlap(masteredNodeSet, strugglingNodeSets[i]);
      if (overlap > 0) {
        overlapAggregate += overlap;
        connectedProblems++;
        triggeredBy.push(strugglingId);
      }
    });
    if (connectedProblems === 0) continue;

    const coverageBonus = connectedProblems / strugglingIds.length;
    const boost = personalizedBoost(masteredNodeSet, unionStrugglingNodes, nodeStrengths);
    let finalScore = overlapAggregate * (1 + coverageBonus) * boost;

    const problemTags = mastered.tags || mastered.Tags || [];
    for (const tag of problemTags) {
      const tagData = tagMasteryMap[tag?.toLowerCase()];
      if (tagData && tagData.decay_score !== undefined && tagData.decay_score < 0.7) {
        finalScore *= 1.1;
      }
    }

    scoredCandidates.push({
      problem: mastered,
      triggerReason: "prerequisite_reinforcement",
      connectedProblems,
      aggregateStrength: overlapAggregate,
      finalScore,
      triggeredBy,
    });
  }

  scoredCandidates.sort((a, b) => b.finalScore - a.finalScore);
  return scoredCandidates.slice(0, 2);
}

function calculateTagMasteryAlignment(problem, userState) {
  if (!problem.tags || !userState.tagMastery) return 1.0;
  let alignmentScore = 1.0;
  let tagCount = 0;
  for (const tag of problem.tags) {
    const mastery = userState.tagMastery[tag];
    if (mastery) {
      tagCount++;
      if (mastery.mastered) alignmentScore *= 0.95;
      else if (mastery.successRate > 0.7) alignmentScore *= 1.2;
      else if (mastery.successRate > 0.4) alignmentScore *= 1.3;
      else if (mastery.attempts < 3) alignmentScore *= 1.4;
      else alignmentScore *= 0.8;
    } else {
      alignmentScore *= 1.2;
    }
  }
  if (tagCount > 0) alignmentScore *= 1.1;
  return Math.max(0.5, Math.min(1.5, alignmentScore));
}

function calculateDiversityBonus(problem, recentSuccesses) {
  if (!problem.tags || recentSuccesses.length === 0) return 1.0;
  const recentTags = new Set();
  recentSuccesses.forEach((recent) => {
    if (recent.tags) recent.tags.forEach((tag) => recentTags.add(tag));
  });
  const problemTags = new Set(problem.tags);
  const overlap = [...problemTags].filter((tag) => recentTags.has(tag)).length;
  const totalUniqueTags = problemTags.size;
  if (totalUniqueTags === 0) return 1.0;
  const overlapRatio = overlap / totalUniqueTags;
  if (overlapRatio <= 0.2) return 1.3;
  if (overlapRatio <= 0.5) return 1.1;
  if (overlapRatio <= 0.8) return 0.9;
  return 0.7;
}

async function detectSimplePlateau() {
  try {
    const recentPerformance = await getSessionPerformance({ recentSessionsLimit: 3 });
    if (!recentPerformance || recentPerformance.accuracy === undefined) return false;
    const isLowAccuracy = recentPerformance.accuracy < 0.6;
    const hasRecentActivity =
      recentPerformance.Easy?.attempts > 0 ||
      recentPerformance.Medium?.attempts > 0 ||
      recentPerformance.Hard?.attempts > 0;
    return isLowAccuracy && hasRecentActivity;
  } catch (error) {
    console.warn("Plateau detection failed, assuming no plateau:", error.message);
    return false;
  }
}

function scoreNewProblemCandidate(problem, userState, cachedData) {
  let score = 1.0;
  const { recentSuccesses, nodeStrengths, isPlateauing } = cachedData;

  const candidateNodeSet = getChainNodeSet(problem);
  const recentNodeSets = recentSuccesses.map((r) => getChainNodeSet({ id: r.leetcode_id }));
  const unionRecentNodes = new Set(recentNodeSets.flatMap((s) => [...s]));

  if (recentSuccesses.length > 0) {
    const structuralConnectivity = scoreNodeOverlap(candidateNodeSet, unionRecentNodes);
    const boost = personalizedBoost(candidateNodeSet, unionRecentNodes, nodeStrengths);
    score *= (0.7 + Math.min(structuralConnectivity, 3) * 0.15) * boost;

    if (problem.difficulty === "Hard" && structuralConnectivity === 0) {
      score *= 0.6;
    }
  }

  if (userState && userState.tagMastery) {
    score *= calculateTagMasteryAlignment(problem, userState);
  }
  score *= calculateDiversityBonus(problem, recentSuccesses);

  if (isPlateauing && problem.difficulty === "Hard") score *= 1.2;
  else if (isPlateauing && problem.difficulty === "Easy") score *= 0.8;

  return Math.max(0.1, Math.min(5.0, score));
}

/**
 * Re-ranks new-problem candidates (already cell-selected by
 * cellProblemSelection.js -- this only decides which subset of an
 * over-fetched pool to serve). Replaces selectOptimalProblems: the old
 * relationship-strength-to-recent-successes term becomes structural chain-node
 * overlap with recent successes, weighted by this user's real per-node
 * performance. Tag-mastery alignment, tag-diversity, and plateau detection
 * are unchanged -- always independent of problem_relationships.
 * @param {Array} candidateProblems
 * @param {Object|null} [userState]
 * @returns {Promise<Array>} same problems + pathScore, sorted descending
 */
export async function scoreNewProblemCandidates(candidateProblems, userState = null) {
  try {
    const [recentSuccesses, nodeStrengths, isPlateauing] = await Promise.all([
      getUserRecentAttempts(5),
      getAllNodeRelationshipStrengths(),
      detectSimplePlateau(),
    ]);
    const cachedData = { recentSuccesses, nodeStrengths, isPlateauing };

    const scored = candidateProblems.map((problem) => ({
      ...problem,
      pathScore: scoreNewProblemCandidate(problem, userState, cachedData),
    }));
    return scored.sort((a, b) => b.pathScore - a.pathScore);
  } catch (error) {
    console.error("Error in scoreNewProblemCandidates:", error);
    return candidateProblems;
  }
}
