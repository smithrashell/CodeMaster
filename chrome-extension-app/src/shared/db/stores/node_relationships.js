import { getChainNodeSet } from "../../constants/problemRelatedness.js";
import { getProblemMetadata } from "../../constants/masteryNodes.js";
import { getRecord } from "../core/common.js";
import { dbHelper } from "../index.js";
import { calculateSuccessRate } from "../../utils/leitner/Utils.js";

const openDB = dbHelper.openDB;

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
 * @param {string} nodeId1
 * @param {string} nodeId2
 * @returns {Promise<number|null>}
 */
export async function getNodeRelationshipStrength(nodeId1, nodeId2) {
  if (!nodeId1 || !nodeId2) return null;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("node_relationships", "readonly");
    const store = tx.objectStore("node_relationships");
    const request = store.index("by_node_id1").getAll(nodeId1);
    request.onsuccess = () => {
      const match = (request.result || []).find((rel) => rel.node_id2 === nodeId2);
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
  const boundedStrength = Math.max(0.1, Math.min(10.0, newStrength));
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("node_relationships", "readwrite");
    const store = tx.objectStore("node_relationships");
    const getRequest = store.index("by_node_id1").getAll(nodeId1);
    getRequest.onsuccess = () => {
      const existing = (getRequest.result || []).find((rel) => rel.node_id2 === nodeId2);
      if (existing) {
        existing.strength = boundedStrength;
        existing.updated_at = new Date().toISOString();
        const putRequest = store.put(existing);
        putRequest.onsuccess = () => resolve();
        putRequest.onerror = () => reject(putRequest.error);
      } else {
        const addRequest = store.add({
          node_id1: nodeId1,
          node_id2: nodeId2,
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
 * Adjusts pairwise node strength between the just-completed problem's chain
 * nodes and each of the last 5 recent successful attempts' chain nodes, based
 * on how well/fast this attempt went -- same delta shape
 * (+0.3/+0.1/-0.4/+0.05, confidence-weighted) the old updateSuccessPatterns
 * used, just fanned out across node pairs instead of a single problem pair.
 */
async function updateNodePatternsForAttempt(completedProblemId, completedNodeSet, attempt) {
  const recentProblems = await getUserRecentAttempts(5);
  if (recentProblems.length === 0) return;

  const metadata = getProblemMetadata({ id: completedProblemId });
  const recommendedTime = getRecommendedTimeForDifficulty(metadata?.difficulty || "Medium");
  const timeSpent = attempt.time_spent || 0;

  let strengthDelta;
  if (attempt.success && timeSpent <= recommendedTime) strengthDelta = 0.3;
  else if (attempt.success && timeSpent <= recommendedTime * 1.3) strengthDelta = 0.1;
  else if (!attempt.success || timeSpent > recommendedTime * 1.5) strengthDelta = -0.4;
  else strengthDelta = 0.05;

  const recentAttemptCount = Math.min(recentProblems.length, 5);
  const confidence = calculateSuccessRate(recentProblems.length, Math.max(recentAttemptCount, 3));
  strengthDelta *= Math.max(0.3, Math.min(1.0, confidence));

  for (const recentProblem of recentProblems) {
    if (recentProblem.leetcode_id === completedProblemId) continue;
    const recentNodeSet = getChainNodeSet({ id: recentProblem.leetcode_id });

    for (const recentNode of recentNodeSet) {
      for (const completedNode of completedNodeSet) {
        if (recentNode === completedNode) continue;
        const currentStrength = await getNodeRelationshipStrength(recentNode, completedNode);
        const baseStrength = currentStrength ?? 2.0;
        const neutralDecay = (2.0 - baseStrength) * 0.05;
        const newStrength = Math.max(0.5, Math.min(5.0, baseStrength + neutralDecay + strengthDelta));
        await updateNodeRelationshipStrength(recentNode, completedNode, newStrength);
      }
    }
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
  for (const attempt of session.attempts || []) {
    const problemId = attempt.problem_id || attempt.problemId;
    if (!problemId) {
      console.warn("Skipping attempt with missing problem_id:", attempt);
      continue;
    }

    const chainSet = getChainNodeSet({ id: problemId });
    if (chainSet.size === 0) continue;

    try {
      await updateNodePatternsForAttempt(problemId, chainSet, attempt);
    } catch (error) {
      console.error(`Error updating node relationships for problem ${problemId}:`, error);
    }
  }
}

async function weakenNodePairs(skippedNodeSet, recentNodeSet, penalty) {
  let updatedCount = 0;
  for (const skippedNode of skippedNodeSet) {
    for (const recentNode of recentNodeSet) {
      if (skippedNode === recentNode) continue;
      const currentStrength = await getNodeRelationshipStrength(skippedNode, recentNode);
      const newStrength = Math.max(0.5, (currentStrength ?? 2.0) + penalty);
      await updateNodeRelationshipStrength(skippedNode, recentNode, newStrength);
      updatedCount++;
    }
  }
  return updatedCount;
}

async function weakenNodeRelationships(problemId, penalty) {
  if (!problemId) return { updated: 0 };

  try {
    const skippedNodeSet = getChainNodeSet({ id: Number(problemId) });
    if (skippedNodeSet.size === 0) return { updated: 0 };

    const recentSuccesses = await getUserRecentAttempts(5);
    if (recentSuccesses.length === 0) return { updated: 0 };

    let updatedCount = 0;
    for (const recent of recentSuccesses) {
      if (!recent.leetcode_id || recent.leetcode_id === Number(problemId)) continue;
      const recentNodeSet = getChainNodeSet({ id: recent.leetcode_id });
      updatedCount += await weakenNodePairs(skippedNodeSet, recentNodeSet, penalty);
    }
    return { updated: updatedCount };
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
