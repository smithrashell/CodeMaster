import { getAllAttempts } from "../../db/stores/attempts.js";
import { getAllSessions } from "../../db/stores/sessions.js";
import { getProblemChain } from "../../constants/masteryNodes.js";

/**
 * interviewBaselines — per-node "what does ordinary practice look like for
 * THIS learner" reference points, so interview performance can be judged as a
 * delta against their own history instead of an absolute clock.
 *
 * Keyed by DS/technique node id (the same ids tag_mastery keys on), not by
 * flat LeetCode tag: a problem's real cost is a property of the nodes its
 * optimal solution actually exercises, which is exactly what getProblemChain
 * resolves. This replaces the old getTagPerformanceBaselines, which read
 * camelCase fields (`totalAttempts`, `successfulAttempts`, `avgTime`) that
 * the tag_mastery store has never written and so always returned {}.
 *
 * Baselines are built from ATTEMPT history rather than from tag_mastery
 * records because tag_mastery carries no timing at all — accuracy, volume,
 * breadth and recency, but never how long anything took.
 */

/**
 * Attempts a node needs before its average is treated as a real baseline.
 * One or two samples on a node is noise, and speedDelta divides by this
 * number — an unlucky first attempt would otherwise define "normal" for that
 * node permanently.
 */
export const MIN_BASELINE_ATTEMPTS = 3;

/**
 * Session ids that ran under an interview mode. Baselines must exclude these:
 * the whole point is to compare interview conditions against non-interview
 * conditions, so folding interview attempts back into the reference collapses
 * the delta toward zero as interview practice accumulates.
 *
 * Only sessions KNOWN to be an interview mode are excluded. An attempt whose
 * session is missing, or whose session_type is absent/"standard", counts
 * toward the baseline — most history predates interview modes entirely, and
 * discarding it would leave nearly every node below MIN_BASELINE_ATTEMPTS.
 * @param {Array<{id:string, session_type?:string}>} sessions
 * @returns {Set<string>}
 */
export function collectInterviewSessionIds(sessions = []) {
  const ids = new Set();
  for (const session of sessions) {
    if (session?.id && session.session_type && session.session_type !== "standard") {
      ids.add(session.id);
    }
  }
  return ids;
}

/**
 * Accumulates per-node timing and accuracy over non-interview attempts.
 *
 * An attempt fans out to EVERY node in its problem's solution chain, the same
 * way tag_mastery.js's buildCreditNodes fans mastery credit — a compound
 * problem informs the baseline of each concept it exercises, not just its
 * cell's primary pair.
 * @param {Array<Object>} attempts - raw attempts store records
 * @param {Set<string>} interviewSessionIds - from collectInterviewSessionIds
 * @returns {Map<string, {attempts:number, avgSeconds:number, successRate:number}>}
 */
export function buildNodeBaselines(attempts = [], interviewSessionIds = new Set()) {
  const totals = new Map();

  for (const attempt of attempts) {
    if (interviewSessionIds.has(attempt?.session_id)) continue;

    // time_spent is stored in SECONDS (ProblemSubmission.jsx converts the
    // minutes the user enters before it ever reaches the attempts store).
    const seconds = Number(attempt?.time_spent) || 0;
    if (seconds <= 0) continue;

    const chain = getProblemChain({
      leetcode_id: attempt.leetcode_id,
      problem_id: attempt.problem_id
    });
    if (!chain) continue;

    for (const nodeId of [...chain.ds, ...chain.techniques]) {
      if (!totals.has(nodeId)) {
        totals.set(nodeId, { attempts: 0, totalSeconds: 0, successes: 0 });
      }
      const entry = totals.get(nodeId);
      entry.attempts += 1;
      entry.totalSeconds += seconds;
      if (attempt.success) entry.successes += 1;
    }
  }

  const baselines = new Map();
  for (const [nodeId, entry] of totals) {
    baselines.set(nodeId, {
      attempts: entry.attempts,
      avgSeconds: entry.totalSeconds / entry.attempts,
      successRate: entry.successes / entry.attempts
    });
  }
  return baselines;
}

/**
 * How long this learner's ordinary practice suggests a problem should take,
 * in seconds, or null when no node in its chain has enough history.
 *
 * Takes the MAX across the chain's baselined nodes rather than the mean.
 * A problem is bounded below by its most expensive component — a problem
 * chaining [array, backtracking] is a backtracking problem that also touches
 * arrays, not the average of the two — and averaging systematically
 * understates compound problems, which are 42% of the pool. An understated
 * expectation would report every compound solve as "slower than baseline",
 * which is a measurement artifact, not a transfer signal.
 * @param {Object} problem - needs leetcode_id/id/problem_id or slug
 * @param {Map<string, {attempts:number, avgSeconds:number}>} baselines
 * @returns {number|null}
 */
export function resolveExpectedSeconds(problem, baselines) {
  const chain = getProblemChain(problem);
  if (!chain) return null;

  let expected = null;
  for (const nodeId of [...chain.ds, ...chain.techniques]) {
    const baseline = baselines.get(nodeId);
    if (!baseline || baseline.attempts < MIN_BASELINE_ATTEMPTS) continue;
    if (expected === null || baseline.avgSeconds > expected) expected = baseline.avgSeconds;
  }
  return expected;
}

/**
 * Builds the node baselines from the full attempt/session history.
 * @returns {Promise<Map<string, {attempts:number, avgSeconds:number, successRate:number}>>}
 */
export async function getNodeBaselines() {
  const [attempts, sessions] = await Promise.all([getAllAttempts(), getAllSessions()]);
  return buildNodeBaselines(attempts, collectInterviewSessionIds(sessions));
}
