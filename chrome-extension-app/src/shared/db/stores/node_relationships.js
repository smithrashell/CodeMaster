import { getChainNodeSet } from "../../constants/problemRelatedness.js";
import { getProblemMetadata } from "../../constants/masteryNodes.js";
import { getRecord } from "../core/common.js";
import { dbHelper } from "../index.js";
import { calculateSuccessRate } from "../../utils/leitner/Utils.js";

const openDB = dbHelper.openDB;

// Below this many attempted problems there's no meaningful "typical box
// level" to measure a lagging problem against, so personalConsolidationFloor
// declines to judge and every failure is treated as consolidation.
const MIN_PROBLEMS_FOR_FLOOR = 5;

/**
 * Every problem this learner has a record for. Read directly rather than via
 * relatedProblemSelection.js's getUserProblemRecord: that module imports this
 * one, so importing it back would be a cycle.
 * @returns {Promise<Array<Object>>}
 */
async function getAllAttemptedProblems() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("problems", "readonly");
    const request = tx.objectStore("problems").getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

/**
 * node_relationships — the PERSONALIZATION half of what problem_relationships
 * used to do: a per-user, decaying pairwise strength between DS/technique
 * NODES (not problems). Re-scoped from problems (2,986, unbounded pairs) to
 * nodes (40 real nodes, ~1,600 possible pairs) since that's the level real
 * per-user signal ("how well do I do on related concepts") actually lives at.
 *
 * The STRUCTURAL question (which problems/nodes are even related) is answered
 * by constants/problemRelatedness.js, a pure ground-truth-chain graph with no
 * user data. This module only ever tracks the per-user weight layered on top,
 * mirroring the old problem_relationships.js's update mechanics
 * (updateSuccessPatterns/weakenRelationshipsForSkip) at node granularity.
 */

/**
 * Attempts from the last N days that succeeded, newest first -- the
 * "recent successes" window every update/weaken function below compares
 * against.
 * @param {number} [limit]
 * @returns {Promise<Array<{leetcode_id, problem_id, success, time_spent, attempt_date}>>}
 */
export async function getUserRecentAttempts(limit = 5) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("attempts", "readonly");
    const store = transaction.objectStore("attempts");
    const attempts = [];
    const request = store.openCursor(null, "prev");

    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor && attempts.length < limit) {
        const attempt = cursor.value;
        const attemptDate = new Date(attempt.attempt_date || attempt.date);
        const daysSinceAttempt = (Date.now() - attemptDate.getTime()) / (1000 * 60 * 60 * 24);

        if (attempt.success && daysSinceAttempt <= 7) {
          attempts.push({
            leetcode_id: attempt.leetcode_id,
            problem_id: attempt.problem_id,
            success: attempt.success,
            time_spent: attempt.time_spent,
            attempt_date: attempt.attempt_date || attempt.date,
          });
        }
        cursor.continue();
      } else {
        resolve(attempts);
      }
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * These edges are undirected: "how did meeting B go while A was fresh" is the
 * same edge whichever side a caller names first. Storage is two columns, so
 * without a canonical order the strengthen path (recent, completed) and the
 * weaken path (skipped, recent) write the same conceptual edge to two
 * different records -- and since getAllNodeRelationshipStrengths keys on
 * "${node_id1}-${node_id2}", whichever order a reader tries first shadows the
 * other. Sorting the pair collapses both onto one record.
 * @param {string} nodeId1
 * @param {string} nodeId2
 * @returns {[string, string]}
 */
function canonicalPair(nodeId1, nodeId2) {
  return nodeId1 <= nodeId2 ? [nodeId1, nodeId2] : [nodeId2, nodeId1];
}

/**
 * @param {string} nodeId1
 * @param {string} nodeId2
 * @returns {Promise<number|null>}
 */
export async function getNodeRelationshipStrength(nodeId1, nodeId2) {
  if (!nodeId1 || !nodeId2) return null;
  const [first, second] = canonicalPair(nodeId1, nodeId2);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("node_relationships", "readonly");
    const store = tx.objectStore("node_relationships");
    const request = store.index("by_node_id1").getAll(first);
    request.onsuccess = () => {
      const match = (request.result || []).find((rel) => rel.node_id2 === second);
      resolve(match ? match.strength : null);
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * @param {string} nodeId1
 * @param {string} nodeId2
 * @param {number} newStrength
 * @returns {Promise<void>}
 */
export async function updateNodeRelationshipStrength(nodeId1, nodeId2, newStrength) {
  if (!nodeId1 || !nodeId2 || typeof newStrength !== "number") return;
  const [first, second] = canonicalPair(nodeId1, nodeId2);
  const boundedStrength = Math.max(0.1, Math.min(10.0, newStrength));
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("node_relationships", "readwrite");
    const store = tx.objectStore("node_relationships");
    const getRequest = store.index("by_node_id1").getAll(first);
    getRequest.onsuccess = () => {
      const existing = (getRequest.result || []).find((rel) => rel.node_id2 === second);
      if (existing) {
        existing.strength = boundedStrength;
        existing.updated_at = new Date().toISOString();
        const putRequest = store.put(existing);
        putRequest.onsuccess = () => resolve();
        putRequest.onerror = () => reject(putRequest.error);
      } else {
        const addRequest = store.add({
          node_id1: first,
          node_id2: second,
          strength: boundedStrength,
          updated_at: new Date().toISOString(),
        });
        addRequest.onsuccess = () => resolve();
        addRequest.onerror = () => reject(addRequest.error);
      }
    };
    getRequest.onerror = () => reject(getRequest.error);
  });
}

/**
 * Batch load every recorded strength for this user -- callers (relatedProblemSelection.js)
 * use this to weight structural candidates without one lookup per candidate.
 * @returns {Promise<Map<string, number>>} keyed "nodeId1-nodeId2"
 */
export async function getAllNodeRelationshipStrengths() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("node_relationships", "readonly");
    const store = tx.objectStore("node_relationships");
    const request = store.getAll();
    request.onsuccess = () => {
      const strengthMap = new Map();
      (request.result || []).forEach((rel) => {
        strengthMap.set(`${rel.node_id1}-${rel.node_id2}`, rel.strength);
      });
      resolve(strengthMap);
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * Every recorded relationship touching `nodeId`, in either column -- mirrors
 * the old getRelationshipsForProblem's bidirectional index lookup.
 * @param {string} nodeId
 * @returns {Promise<Object>} map of related node id -> strength
 */
export async function getNodeRelationshipsForNode(nodeId) {
  const db = await openDB();
  const relationships = {};
  return new Promise((resolve, reject) => {
    const tx = db.transaction("node_relationships", "readonly");
    const store = tx.objectStore("node_relationships");
    const request1 = store.index("by_node_id1").getAll(nodeId);
    request1.onsuccess = () => {
      (request1.result || []).forEach((r) => {
        relationships[r.node_id2] = r.strength;
      });
      const request2 = store.index("by_node_id2").getAll(nodeId);
      request2.onsuccess = () => {
        (request2.result || []).forEach((r) => {
          if (!(r.node_id1 in relationships)) relationships[r.node_id1] = r.strength;
        });
        resolve(relationships);
      };
      request2.onerror = () => reject(request2.error);
    };
    request1.onerror = () => reject(request1.error);
  });
}

function getRecommendedTimeForDifficulty(difficulty) {
  const times = {
    Easy: 15 * 60 * 1000,
    Medium: 25 * 60 * 1000,
    Hard: 35 * 60 * 1000,
  };
  return times[difficulty] || times["Medium"];
}

/**
 * Every DISTINCT node pair between a subject problem's chain and the chain
 * nodes of a comparison set, canonicalized so each conceptual edge appears
 * exactly once.
 *
 * The fan-out used to apply its delta per pair *instance*. When several of the
 * comparison problems share nodes -- three two-pointer problems inside one
 * recent-successes window is entirely ordinary -- the same edge came up
 * repeatedly, and because each write reads back what the previous one left,
 * a single attempt compounded its own increment. A fast success moved one edge
 * roughly +1.59 when the tuned constant is +0.30. Collecting the pairs first
 * makes the constants mean what they say, and collapses the repeated
 * read/write round-trips into one per edge.
 * @param {Set<string>} nodeSet - the subject problem's chain nodes
 * @param {Array<{leetcode_id:number}>} otherProblems - the comparison set
 * @param {number|null} [excludeProblemId] - skip this id within otherProblems
 * @returns {Array<[string, string]>} canonical [first, second] pairs
 */
function collectDistinctPairs(nodeSet, otherProblems, excludeProblemId = null) {
  const seen = new Map();
  for (const other of otherProblems) {
    if (!other?.leetcode_id) continue;
    if (excludeProblemId !== null && other.leetcode_id === excludeProblemId) continue;

    for (const otherNode of getChainNodeSet({ id: other.leetcode_id })) {
      for (const node of nodeSet) {
        if (otherNode === node) continue;
        const [first, second] = canonicalPair(otherNode, node);
        const key = `${first}|${second}`;
        if (!seen.has(key)) seen.set(key, [first, second]);
      }
    }
  }
  return [...seen.values()];
}

/**
 * Whether a failure is evidence of real friction rather than ordinary
 * consolidation. This app IS spaced repetition -- the Leitner schedule brings
 * a problem back deliberately until it sticks -- so repeat struggle is the
 * mechanism, not a warning sign. Penalizing it as friction would fight the
 * design of the thing this sits inside.
 *
 * Three conditions, no invented thresholds:
 *   - seen more than once: a first failure is expected, not evidence.
 *     "> 1" is the difference between one exposure and a repetition, which is
 *     the distinction the whole idea rests on.
 *   - losing more than winning: self-normalizing, and it protects a
 *     long-consolidated problem that lapses once (7 passes, 1 fail).
 *   - below the learner's OWN typical box level: see personalConsolidationFloor.
 *
 * Deliberately does NOT use consecutive_failures or cooldown_status: both
 * reset to 0 on any single success (leitnerHelpers.js), so neither can
 * testify to a history of struggle. attempt_stats only ever increments.
 * @param {Object|null} problemRecord - the user's `problems` row
 * @param {number|null} consolidationFloor - null when there's too little history to judge
 * @returns {boolean}
 */
function isStrugglingWithProblem(problemRecord, consolidationFloor) {
  if (!problemRecord || consolidationFloor === null) return false;
  const stats = problemRecord.attempt_stats || {};
  const total = stats.total_attempts ?? 0;
  const failed = stats.unsuccessful_attempts ?? 0;
  const passed = stats.successful_attempts ?? 0;
  if (total <= 1) return false;
  if (failed <= passed) return false;
  return (problemRecord.box_level ?? 1) < consolidationFloor;
}

/**
 * The median box level across every problem this learner has attempted --
 * "where my problems typically get to". Used instead of a fixed box-level
 * constant so the bar rises as the learner's own consolidation improves: a
 * problem stuck at box 3 only reads as lagging once their typical problem
 * clears 3.
 *
 * Returns null when there isn't enough history to have a typical level, which
 * makes isStrugglingWithProblem answer false for everything -- correct early
 * on, when every failure genuinely is consolidation rather than friction.
 * @param {Array<Object>} problemRecords
 * @returns {number|null}
 */
function personalConsolidationFloor(problemRecords) {
  const boxes = problemRecords
    .filter((p) => (p.attempt_stats?.total_attempts ?? 0) > 0)
    .map((p) => p.box_level ?? 1)
    .sort((a, b) => a - b);
  if (boxes.length < MIN_PROBLEMS_FOR_FLOOR) return null;
  return boxes[Math.floor(boxes.length / 2)];
}

/**
 * Adjusts pairwise node strength between the just-completed problem's chain
 * nodes and each of the last 5 recent successful attempts' chain nodes, based
 * on how well/fast this attempt went, applied once per distinct edge (see
 * collectDistinctPairs).
 *
 * The full failure penalty is gated on isStrugglingWithProblem: success
 * deltas are unambiguous and always apply, but a failure is ambiguous until
 * corroborated, so it only earns the full -0.4 once there's evidence the
 * problem isn't simply consolidating. Asymmetric on purpose -- the strengthen
 * path was dead for two store generations, so the graph has only ever moved
 * down easily.
 */
async function updateNodePatternsForAttempt(completedProblemId, completedNodeSet, attempt, context = {}) {
  const recentProblems = await getUserRecentAttempts(5);
  if (recentProblems.length === 0) return;

  const metadata = getProblemMetadata({ id: completedProblemId });
  const recommendedTime = getRecommendedTimeForDifficulty(metadata?.difficulty || "Medium");
  const timeSpent = attempt.time_spent || 0;
  const struggling = isStrugglingWithProblem(
    context.problemRecord ?? null,
    context.consolidationFloor ?? null
  );
  const penalty = struggling ? -0.4 : -0.1;

  let strengthDelta;
  if (attempt.success && timeSpent <= recommendedTime) strengthDelta = 0.3;
  else if (attempt.success && timeSpent <= recommendedTime * 1.3) strengthDelta = 0.1;
  else if (!attempt.success || timeSpent > recommendedTime * 1.5) strengthDelta = penalty;
  else strengthDelta = 0.05;

  const recentAttemptCount = Math.min(recentProblems.length, 5);
  const confidence = calculateSuccessRate(recentProblems.length, Math.max(recentAttemptCount, 3));
  strengthDelta *= Math.max(0.3, Math.min(1.0, confidence));

  const pairs = collectDistinctPairs(completedNodeSet, recentProblems, completedProblemId);
  for (const [first, second] of pairs) {
    const currentStrength = await getNodeRelationshipStrength(first, second);
    const baseStrength = currentStrength ?? 2.0;
    const neutralDecay = (2.0 - baseStrength) * 0.05;
    const newStrength = Math.max(0.5, Math.min(5.0, baseStrength + neutralDecay + strengthDelta));
    await updateNodeRelationshipStrength(first, second, newStrength);
  }
}

/**
 * Per-attempt entry point, replaces updateProblemRelationships -- called from
 * attemptsService.js on every real attempt. Resolves each attempt's problem
 * to its real chain nodes (bundled lookup, no DB read needed) and reweights
 * against recent successes.
 * @param {Object} session - the session the attempt(s) belong to
 */
export async function updateNodeRelationships(session) {
  // Read once for the whole session, not per attempt. The `problems` store
  // only holds problems this learner has actually attempted, so it's bounded
  // by their history rather than the ~3,000-problem catalogue. Both values
  // reflect the current attempt already: attemptsService writes the problem
  // record (line 381) well before calling this (line 429).
  const problemRecords = await getAllAttemptedProblems();
  const consolidationFloor = personalConsolidationFloor(problemRecords);
  const recordByLeetcodeId = new Map(problemRecords.map((p) => [Number(p.leetcode_id), p]));

  for (const attempt of session.attempts || []) {
    // Must be leetcode_id, not problem_id: the latter is the database UUID
    // (attemptsService.js writes it as "Database UUID"), and the bundled
    // classification data is keyed in leetcode-id space, so a UUID resolves
    // to no chain at all and every attempt gets silently skipped.
    // attemptsService puts leetcode_id on each session attempt record for
    // exactly this kind of lookup.
    const problemId = attempt.leetcode_id ?? attempt.leetcodeId;
    if (!problemId) {
      console.warn("Skipping attempt with missing leetcode_id:", attempt);
      continue;
    }

    const chainSet = getChainNodeSet({ id: problemId });
    if (chainSet.size === 0) {
      console.warn(`No chain nodes for problem ${problemId} -- skipping relationship update`);
      continue;
    }

    try {
      await updateNodePatternsForAttempt(problemId, chainSet, attempt, {
        problemRecord: recordByLeetcodeId.get(Number(problemId)) ?? null,
        consolidationFloor,
      });
    } catch (error) {
      console.error(`Error updating node relationships for problem ${problemId}:`, error);
    }
  }
}

async function weakenNodeRelationships(problemId, penalty) {
  if (!problemId) return { updated: 0 };

  try {
    const skippedNodeSet = getChainNodeSet({ id: Number(problemId) });
    if (skippedNodeSet.size === 0) return { updated: 0 };

    const recentSuccesses = await getUserRecentAttempts(5);
    if (recentSuccesses.length === 0) return { updated: 0 };

    // Same per-distinct-edge rule as the strengthen path -- a skip penalty
    // compounded exactly the same way before.
    const pairs = collectDistinctPairs(skippedNodeSet, recentSuccesses, Number(problemId));
    for (const [first, second] of pairs) {
      const currentStrength = await getNodeRelationshipStrength(first, second);
      const newStrength = Math.max(0.5, (currentStrength ?? 2.0) + penalty);
      await updateNodeRelationshipStrength(first, second, newStrength);
    }
    return { updated: pairs.length };
  } catch (error) {
    console.error("Error weakening node relationships:", error);
    return { updated: 0 };
  }
}

/**
 * "Too difficult" skip penalty -- same -0.4 delta the old
 * weakenRelationshipsForSkip used, node-scoped.
 * @param {number} problemId
 * @returns {Promise<{updated: number}>}
 */
export function weakenNodeRelationshipsForSkip(problemId) {
  return weakenNodeRelationships(problemId, -0.4);
}

/**
 * "Not relevant" skip penalty -- same heavier -0.8 delta the old
 * weakenRelationshipsForNotRelevant used, node-scoped.
 * @param {number} problemId
 * @returns {Promise<{updated: number}>}
 */
export function weakenNodeRelationshipsForNotRelevant(problemId) {
  return weakenNodeRelationships(problemId, -0.8);
}

/**
 * Whether the learner has ever attempted any node in this problem's real
 * chain -- the "is this disconnected from what I've done" signal that
 * decides a free skip (no graph penalty). Replaces hasRelationshipsToAttempted,
 * now spanning the problem's full chain instead of a learned pairwise edge.
 * @param {number} problemId
 * @returns {Promise<boolean>}
 */
export async function hasAttemptedChainNodes(problemId) {
  if (!problemId) return false;
  const chainSet = getChainNodeSet({ id: Number(problemId) });
  if (chainSet.size === 0) return false;

  for (const nodeId of chainSet) {
    const record = await getRecord("tag_mastery", nodeId);
    if (record && (record.total_attempts ?? 0) > 0) return true;
  }
  return false;
}
