import { getChainNodeSet } from "../../constants/problemRelatedness.js";
import { getProblemMetadata } from "../../constants/masteryNodes.js";
import { getRecord } from "../core/common.js";
import { dbHelper } from "../index.js";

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
 * Every dated attempt, newest first, each carrying its parsed time.
 *
 * Sorts in memory on purpose. The primary key is a random UUID, so a
 * primary-key cursor returned an arbitrary slice of the week instead of the
 * latest; and by_attempt_date cannot be trusted either, because stored dates
 * come in two forms (Date objects, and older string rows that sort after every
 * Date). Parsing each one handles both. The store holds one row per attempt a
 * learner has ever made -- thousands at most -- so one read per attempt is cheap.
 * @returns {Promise<Array<{attempt:Object, time:number}>>}
 */
async function readAttemptsNewestFirst() {
  const db = await openDB();
  const attempts = await new Promise((resolve, reject) => {
    const request = db.transaction("attempts", "readonly").objectStore("attempts").getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
  return attempts
    .map((attempt) => ({ attempt, time: new Date(attempt.attempt_date || attempt.date).getTime() }))
    .filter(({ time }) => !Number.isNaN(time))
    .sort((a, b) => b.time - a.time);
}

/**
 * Successful attempts from the last 7 days, newest first -- the "recent
 * successes" the new-problem scorer relates a candidate to.
 * @param {number} [limit]
 * @returns {Promise<Array<{leetcode_id, problem_id, success, time_spent, attempt_date}>>}
 */
export async function getUserRecentAttempts(limit = 5) {
  const windowStart = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const sorted = await readAttemptsNewestFirst();
  return sorted
    .filter(({ attempt, time }) => attempt.success && time >= windowStart)
    .slice(0, limit)
    .map(({ attempt }) => ({
      leetcode_id: attempt.leetcode_id,
      problem_id: attempt.problem_id,
      success: attempt.success,
      time_spent: attempt.time_spent,
      attempt_date: attempt.attempt_date || attempt.date,
    }));
}

/**
 * The attempt this one followed: the most recent earlier attempt on a
 * DIFFERENT problem whose chain resolves. That pair of chains is the
 * transition -- "I did A, then B; how did B go?" -- so it carries no recency
 * window: a break just means the previous attempt is old, and the move is
 * still the last thing the learner did before this. Same-problem retries are
 * skipped because a node never relates to itself. Anything dated at or after
 * the attempt being scored is skipped too, so the attempt (already stored)
 * never finds itself.
 * @param {{leetcode_id:number, attempt_date?:Date|string}} attempt
 * @returns {Promise<{leetcode_id:number}|null>}
 */
export async function getPreviousAttempt(attempt) {
  const parsed = attempt.attempt_date ? new Date(attempt.attempt_date).getTime() : Date.now();
  const cutoff = Number.isNaN(parsed) ? Date.now() : parsed;
  const sorted = await readAttemptsNewestFirst();
  const match = sorted.find(
    ({ attempt: candidate, time }) =>
      time < cutoff &&
      candidate.leetcode_id &&
      Number(candidate.leetcode_id) !== Number(attempt.leetcode_id) &&
      getChainNodeSet({ id: candidate.leetcode_id }).size > 0
  );
  return match ? match.attempt : null;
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
export function collectDistinctPairs(nodeSet, otherProblems, excludeProblemId = null) {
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
export function isStrugglingWithProblem(problemRecord, consolidationFloor) {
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
export function personalConsolidationFloor(problemRecords) {
  const boxes = problemRecords
    .filter((p) => (p.attempt_stats?.total_attempts ?? 0) > 0)
    .map((p) => p.box_level ?? 1)
    .sort((a, b) => a - b);
  if (boxes.length < MIN_PROBLEMS_FOR_FLOOR) return null;
  return boxes[Math.floor(boxes.length / 2)];
}

/**
 * How far one attempt moves the strength of every pair it touches: +0.3 for a
 * solve inside the recommended time, +0.1 inside 1.3x, +0.05 for a slow solve,
 * and a penalty for a failure or a solve past 1.5x. The penalty is the full
 * -0.4 only when `struggling` (see isStrugglingWithProblem), else -0.1.
 * Pure, and shared with the history rebuild so both apply the same constants.
 * @param {{success:boolean, time_spent?:number}} attempt
 * @param {number} completedProblemId - leetcode id, for the recommended time
 * @param {boolean} struggling
 * @returns {number}
 */
export function strengthDelta(attempt, completedProblemId, struggling) {
  const metadata = getProblemMetadata({ id: completedProblemId });
  const recommendedTime = getRecommendedTimeForDifficulty(metadata?.difficulty || "Medium");
  const timeSpent = attempt.time_spent || 0;
  const penalty = struggling ? -0.4 : -0.1;

  if (attempt.success && timeSpent <= recommendedTime) return 0.3;
  if (attempt.success && timeSpent <= recommendedTime * 1.3) return 0.1;
  if (!attempt.success || timeSpent > recommendedTime * 1.5) return penalty;
  return 0.05;
}

/**
 * A pair's next strength: the delta, plus a 5% pull back toward the 2.0
 * neutral baseline, held to the 0.5-5.0 band. A pair never recorded starts at
 * the baseline.
 * @param {number|null|undefined} currentStrength
 * @param {number} delta
 * @returns {number}
 */
export function applyStrengthDelta(currentStrength, delta) {
  const baseStrength = currentStrength ?? 2.0;
  const neutralDecay = (2.0 - baseStrength) * 0.05;
  return Math.max(0.5, Math.min(5.0, baseStrength + neutralDecay + delta));
}

/**
 * Adjusts pairwise node strength between the just-completed problem's chain
 * nodes and the chain nodes of the attempt it FOLLOWED (getPreviousAttempt),
 * based on how well/fast this attempt went, applied once per distinct edge (see
 * collectDistinctPairs). One attempt is one transition, so there is no
 * confidence scaling: the old one existed because a window of recent successes
 * could be short, and each attempt now carries exactly one comparison.
 *
 * The full failure penalty is gated on isStrugglingWithProblem: success
 * deltas are unambiguous and always apply, but a failure is ambiguous until
 * corroborated, so it only earns the full -0.4 once there's evidence the
 * problem isn't simply consolidating. Asymmetric on purpose -- the strengthen
 * path was dead for two store generations, so the graph has only ever moved
 * down easily.
 */
async function updateNodePatternsForAttempt(completedProblemId, completedNodeSet, attempt, context = {}) {
  const previous = await getPreviousAttempt({ ...attempt, leetcode_id: completedProblemId });
  if (!previous) return;

  const struggling = isStrugglingWithProblem(
    context.problemRecord ?? null,
    context.consolidationFloor ?? null
  );
  const delta = strengthDelta(attempt, completedProblemId, struggling);

  const pairs = collectDistinctPairs(completedNodeSet, [previous], completedProblemId);
  for (const [first, second] of pairs) {
    const currentStrength = await getNodeRelationshipStrength(first, second);
    await updateNodeRelationshipStrength(first, second, applyStrengthDelta(currentStrength, delta));
  }
}

/**
 * Per-attempt entry point, replaces updateProblemRelationships -- called from
 * attemptsService.js once per real attempt. Resolves the attempt's problem to
 * its real chain nodes (bundled lookup, no DB read needed) and reweights
 * against the attempt it followed.
 *
 * Takes the ONE attempt just recorded, not the session. It used to take the
 * session and loop its whole attempts array, but attemptsService calls this
 * after every attempt and that array only grows, so each earlier attempt was
 * re-applied on every later call -- the 3rd attempt of a session re-scored the
 * 1st and 2nd as well.
 * @param {{leetcode_id:number, success:boolean, time_spent:number, attempt_date:Date|string}} attempt - the stored attempt record
 */
export async function updateNodeRelationships(attempt) {
  // Must be leetcode_id, not problem_id: the latter is the database UUID
  // (attemptsService.js writes it as "Database UUID"), and the bundled
  // classification data is keyed in leetcode-id space, so a UUID resolves to
  // no chain at all and the attempt gets silently skipped.
  const problemId = attempt?.leetcode_id ?? attempt?.leetcodeId;
  if (!problemId) {
    console.warn("Skipping attempt with missing leetcode_id:", attempt);
    return;
  }

  const chainSet = getChainNodeSet({ id: problemId });
  if (chainSet.size === 0) {
    console.warn(`No chain nodes for problem ${problemId} -- skipping relationship update`);
    return;
  }

  try {
    // The `problems` store only holds problems this learner has actually
    // attempted, so it's bounded by their history rather than the
    // ~3,000-problem catalogue. attemptsService writes the problem record
    // before calling this, so it already reflects the current attempt.
    const problemRecords = await getAllAttemptedProblems();
    const recordByLeetcodeId = new Map(problemRecords.map((p) => [Number(p.leetcode_id), p]));
    await updateNodePatternsForAttempt(problemId, chainSet, attempt, {
      problemRecord: recordByLeetcodeId.get(Number(problemId)) ?? null,
      consolidationFloor: personalConsolidationFloor(problemRecords),
    });
  } catch (error) {
    console.error(`Error updating node relationships for problem ${problemId}:`, error);
  }
}

async function weakenNodeRelationships(problemId, penalty) {
  if (!problemId) return { updated: 0 };

  try {
    const skippedNodeSet = getChainNodeSet({ id: Number(problemId) });
    if (skippedNodeSet.size === 0) return { updated: 0 };

    // A skip is a refused transition: from the last thing the learner did to
    // this suggestion. Same comparison as an attempt, with "now" as the date.
    const previous = await getPreviousAttempt({ leetcode_id: Number(problemId), attempt_date: new Date() });
    if (!previous) return { updated: 0 };

    // Same per-distinct-edge rule as the strengthen path -- a skip penalty
    // compounded exactly the same way before.
    const pairs = collectDistinctPairs(skippedNodeSet, [previous], Number(problemId));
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
