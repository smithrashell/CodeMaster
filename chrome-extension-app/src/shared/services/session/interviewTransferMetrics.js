import { getProblemChain, getProblemClassification, isCreditable, isDsNode } from "../../constants/masteryNodes.js";
import { resolveExpectedSeconds } from "./interviewBaselines.js";

/**
 * interviewTransferMetrics — turns one interview session's attempts into the
 * Transfer Readiness Score (TRS) and its per-node/per-cell breakdown.
 *
 * **What changed and why.** These metrics used to read three fields off
 * `attempt.interviewSignals` that the capture side never produced:
 * `transferAccuracy` and `speedDelta` were hardcoded to null by
 * TimerHelpers.js, and `hintPressure` was written in hints-per-SECOND while
 * every consumer treated it as hints-per-minute. Each metric filtered for a
 * value that could not appear, so all three returned 0 for every session.
 *
 * They are now DERIVED here, at read time, from data that genuinely exists on
 * the attempt: `success`, `time_spent`, and the raw `hintsUsed` signal. That
 * also makes them recomputable over historical attempts, which a value frozen
 * at capture time never would be — if the definition of "transfer" is
 * retuned, past sessions re-score under the new definition.
 *
 * Node/cell attribution goes through getProblemChain and
 * getProblemClassification, so a problem's performance lands on every
 * DS/technique it actually exercises, matching how tag_mastery.js credits
 * mastery. The old version bucketed by `attempt.tags` — flat LeetCode tags,
 * which the node mastery system no longer uses for anything.
 */

/** Hints per minute at which hint dependence is considered total (TRS floor). */
const HINT_PRESSURE_CEILING = 2;

/** Approach latency at which the "time to a plan" component scores zero. */
const APPROACH_LATENCY_CEILING_MS = 5 * 60000;

/** Below this per-node transfer accuracy, a node is reported as weak. */
const WEAK_NODE_THRESHOLD = 0.6;

/** Most weak nodes to hand back to adaptive learning at once. */
const MAX_WEAK_NODES = 3;

const SECONDS_PER_MINUTE = 60;

/** Hints used on an attempt, from the interview signal first, then the attempt's own column. */
export function attemptHintsUsed(attempt) {
  return Number(attempt?.interviewSignals?.hintsUsed ?? attempt?.hints_used ?? 0) || 0;
}

/** Seconds spent on an attempt. The attempts store records `time_spent` in seconds. */
export function attemptSeconds(attempt) {
  return Number(attempt?.time_spent) || 0;
}

/**
 * Whether an attempt counts as a successful TRANSFER: solved, unaided.
 *
 * A solve that needed a hint is a solve, not a transfer — the whole question
 * an interview asks is whether the learner can reach the approach without the
 * scaffolding that ordinary practice provides. This is why the metric can't
 * simply reuse `attempt.success`, and why full-interview mode (hints max 0)
 * makes transfer accuracy and plain accuracy converge by construction.
 */
export function isTransferSuccess(attempt) {
  return attempt?.success === true && attemptHintsUsed(attempt) === 0;
}

/**
 * Transfer Accuracy (TA) — the share of attempts solved unaided.
 * @param {Array<Object>} attempts
 * @returns {number} 0-1
 */
export function calculateTransferAccuracy(attempts = []) {
  const scored = attempts.filter((a) => typeof a?.success === "boolean");
  if (scored.length === 0) return 0;
  return scored.filter(isTransferSuccess).length / scored.length;
}

/**
 * Speed Delta — how much slower (positive) or faster (negative) the learner
 * was than their OWN ordinary-practice pace on the same nodes.
 *
 * Averaged across attempts rather than computed from summed times, so one
 * very long problem can't dominate the session's verdict. Attempts whose
 * chain has no node with enough baseline history are skipped entirely
 * (see resolveExpectedSeconds) — an unmeasurable attempt must not be scored
 * as if it were on-pace, which is what returning 0 for it would do.
 * @param {Array<Object>} attempts
 * @param {Map<string, {attempts:number, avgSeconds:number}>} nodeBaselines
 * @returns {number} e.g. 0.3 means 30% slower than baseline
 */
export function calculateSpeedDelta(attempts = [], nodeBaselines = new Map()) {
  const deltas = [];

  for (const attempt of attempts) {
    const seconds = attemptSeconds(attempt);
    if (seconds <= 0) continue;

    const expected = resolveExpectedSeconds(
      { leetcode_id: attempt.leetcode_id, problem_id: attempt.problem_id },
      nodeBaselines
    );
    if (!expected || expected <= 0) continue;

    deltas.push((seconds - expected) / expected);
  }

  if (deltas.length === 0) return 0;
  return deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
}

/**
 * Hint Pressure — hints per minute across the session.
 *
 * Computed from the session TOTALS rather than as a mean of per-attempt
 * rates. A 40-second attempt that used one hint has a per-attempt rate of 1.5
 * hints/min; averaging that against a 45-minute problem gives the short
 * attempt equal weight, which is how a learner who asked for two hints all
 * session ends up looking hint-dependent.
 * @param {Array<Object>} attempts
 * @returns {number} hints per minute
 */
export function calculateHintPressure(attempts = []) {
  let hints = 0;
  let seconds = 0;

  for (const attempt of attempts) {
    seconds += attemptSeconds(attempt);
    hints += attemptHintsUsed(attempt);
  }

  if (seconds <= 0) return 0;
  return hints / (seconds / SECONDS_PER_MINUTE);
}

/**
 * Approach Latency — mean time to the first structured plan, in ms. This one
 * signal genuinely is captured live (TimerHooks' recordFirstPlan), so it is
 * read from interviewSignals rather than derived.
 * @param {Array<Object>} attempts
 * @returns {number} ms
 */
export function calculateApproachLatency(attempts = []) {
  const latencies = attempts
    .map((a) => a?.interviewSignals?.timeToFirstPlanMs)
    .filter((ms) => typeof ms === "number" && ms >= 0);

  if (latencies.length === 0) return 0;
  return latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length;
}

/**
 * Composite Transfer Readiness Score. Weights: TA 35%, speed 25%,
 * hints 20%, approach 20%.
 * @param {{transferAccuracy:number, speedDelta:number, hintPressure:number, approachLatency:number}} metrics
 * @returns {number} 0-1
 */
export function calculateTransferReadinessScore(metrics) {
  const normalizedSpeed = Math.max(0, 1 - Math.max(0, metrics.speedDelta));
  const normalizedHints = Math.max(0, 1 - metrics.hintPressure / HINT_PRESSURE_CEILING);
  const normalizedLatency = Math.max(0, 1 - metrics.approachLatency / APPROACH_LATENCY_CEILING_MS);

  return (
    metrics.transferAccuracy * 0.35 +
    normalizedSpeed * 0.25 +
    normalizedHints * 0.2 +
    normalizedLatency * 0.2
  );
}

function emptyBucket() {
  return { attempts: 0, successes: 0, transferSuccesses: 0, totalSeconds: 0, hintsUsed: 0, speedDeltas: [] };
}

function accumulate(bucket, attempt, expected) {
  bucket.attempts += 1;
  if (attempt.success) bucket.successes += 1;
  if (isTransferSuccess(attempt)) bucket.transferSuccesses += 1;
  bucket.hintsUsed += attemptHintsUsed(attempt);

  const seconds = attemptSeconds(attempt);
  bucket.totalSeconds += seconds;
  if (seconds > 0 && expected && expected > 0) {
    bucket.speedDeltas.push((seconds - expected) / expected);
  }
}

function finalizeBucket(bucket) {
  return {
    attempts: bucket.attempts,
    successes: bucket.successes,
    accuracy: bucket.attempts > 0 ? bucket.successes / bucket.attempts : 0,
    transferAccuracy: bucket.attempts > 0 ? bucket.transferSuccesses / bucket.attempts : 0,
    avgSeconds: bucket.attempts > 0 ? bucket.totalSeconds / bucket.attempts : 0,
    hintsUsed: bucket.hintsUsed,
    speedDelta: bucket.speedDeltas.length > 0
      ? bucket.speedDeltas.reduce((sum, d) => sum + d, 0) / bucket.speedDeltas.length
      : null
  };
}

/**
 * Per-DS/technique-node interview performance.
 *
 * An attempt contributes to EVERY node in its problem's solution chain, the
 * same fan-out tag_mastery.js uses for mastery credit — so a compound
 * problem's interview result is attributed to each concept it exercised
 * rather than only to its cell's primary pair.
 * @param {Array<Object>} attempts
 * @param {Map<string, {attempts:number, avgSeconds:number}>} nodeBaselines
 * @returns {Array<{node:string, node_type:string, attempts:number, transferAccuracy:number, speedDelta:number|null}>}
 */
export function analyzeNodeInterviewPerformance(attempts = [], nodeBaselines = new Map()) {
  const byNode = new Map();

  for (const attempt of attempts) {
    const problemRef = { leetcode_id: attempt.leetcode_id, problem_id: attempt.problem_id };
    const chain = getProblemChain(problemRef);
    if (!chain) continue;

    const expected = resolveExpectedSeconds(problemRef, nodeBaselines);
    for (const nodeId of [...chain.ds, ...chain.techniques]) {
      if (!byNode.has(nodeId)) byNode.set(nodeId, emptyBucket());
      accumulate(byNode.get(nodeId), attempt, expected);
    }
  }

  return [...byNode.entries()]
    .map(([nodeId, bucket]) => ({
      node: nodeId,
      node_type: isDsNode(nodeId) ? "ds" : "technique",
      ...finalizeBucket(bucket)
    }))
    .sort((a, b) => a.transferAccuracy - b.transferAccuracy);
}

/**
 * Per-cell (DS×technique) interview performance — the granularity interview
 * problem selection itself works at, so weak results can be traced back to
 * the cells the session actually drew from.
 * @param {Array<Object>} attempts
 * @param {Map<string, {attempts:number, avgSeconds:number}>} nodeBaselines
 * @returns {Array<{cell:string, attempts:number, transferAccuracy:number, speedDelta:number|null}>}
 */
export function analyzeCellInterviewPerformance(attempts = [], nodeBaselines = new Map()) {
  const byCell = new Map();

  for (const attempt of attempts) {
    const problemRef = { leetcode_id: attempt.leetcode_id, problem_id: attempt.problem_id };
    const classification = getProblemClassification(problemRef);
    if (!isCreditable(classification)) continue;

    if (!byCell.has(classification.cell)) byCell.set(classification.cell, emptyBucket());
    accumulate(byCell.get(classification.cell), attempt, resolveExpectedSeconds(problemRef, nodeBaselines));
  }

  return [...byCell.entries()]
    .map(([cellId, bucket]) => ({ cell: cellId, ...finalizeBucket(bucket) }))
    .sort((a, b) => a.transferAccuracy - b.transferAccuracy);
}

/**
 * The DS/technique nodes whose interview transfer is weak enough to redirect
 * ordinary practice toward. Returns node ids, which is the same vocabulary
 * focus areas are selected in — the old version returned flat LeetCode tag
 * names, which never matched anything the focus-tag code compared them
 * against, so the redirect silently did nothing.
 * @param {Array<{node:string, attempts:number, transferAccuracy:number}>} nodePerformance
 * @returns {string[]}
 */
export function identifyWeakInterviewNodes(nodePerformance = []) {
  return nodePerformance
    .filter((entry) => entry.attempts > 0 && entry.transferAccuracy < WEAK_NODE_THRESHOLD)
    .sort((a, b) => a.transferAccuracy - b.transferAccuracy)
    .slice(0, MAX_WEAK_NODES)
    .map((entry) => entry.node);
}

/**
 * Actionable feedback, naming the specific nodes that struggled rather than
 * only describing the aggregate.
 * @param {Object} metrics
 * @param {number} transferReadinessScore
 * @param {Array<Object>} nodePerformance
 * @returns {{strengths:string[], improvements:string[], nextActions:string[]}}
 */
export function generateInterviewFeedback(metrics, transferReadinessScore, nodePerformance = []) {
  const feedback = { strengths: [], improvements: [], nextActions: [] };

  if (metrics.transferAccuracy >= 0.8) feedback.strengths.push("Solved unaided under pressure on most problems");
  if (metrics.speedDelta <= 0) feedback.strengths.push("Matched or beat your usual pace in interview conditions");
  if (metrics.hintPressure <= 0.2) feedback.strengths.push("Low dependency on hints during problem solving");
  if (metrics.approachLatency > 0 && metrics.approachLatency <= 2 * 60000) {
    feedback.strengths.push("Quick problem approach identification");
  }

  const weakNodes = identifyWeakInterviewNodes(nodePerformance);
  if (weakNodes.length > 0) {
    feedback.improvements.push(`Practice transfer without hints on: ${weakNodes.join(", ")}`);
  } else if (metrics.transferAccuracy < 0.6) {
    feedback.improvements.push("Practice pattern transfer without hints");
  }
  if (metrics.speedDelta > 0.3) {
    feedback.improvements.push(`Interview pace ran ${Math.round(metrics.speedDelta * 100)}% slower than your practice pace`);
  }
  if (metrics.hintPressure > 0.5) feedback.improvements.push("Build independence from hint system");
  if (metrics.approachLatency > 3 * 60000) feedback.improvements.push("Practice quick problem categorization skills");

  if (transferReadinessScore < 0.5) {
    feedback.nextActions.push("Focus on mastering fundamental patterns before interview practice");
  } else if (transferReadinessScore < 0.7) {
    feedback.nextActions.push("Continue Interview-Like mode to build confidence");
  } else {
    feedback.nextActions.push("Ready for Full Interview mode or real interviews");
  }

  return feedback;
}

/**
 * The empty shape every metrics consumer can rely on. `nodePerformance` and
 * `cellPerformance` are plain arrays rather than the old `tagPerformance`
 * Map — this object is persisted into session_analytics, and arrays of plain
 * objects survive that round trip and read back as ordinary JSON.
 */
export function emptyInterviewMetrics() {
  return {
    transferReadinessScore: null,
    interventionNeedScore: null,
    nodePerformance: [],
    cellPerformance: [],
    overallMetrics: {
      transferAccuracy: null,
      speedDelta: null,
      hintPressure: null,
      approachLatency: null
    },
    feedbackGenerated: { strengths: [], improvements: [], nextActions: [] }
  };
}

/**
 * Full transfer analysis for one interview session's attempts.
 * @param {Array<Object>} attempts - attempts store records for the session
 * @param {Map<string, {attempts:number, avgSeconds:number}>} nodeBaselines - from interviewBaselines.getNodeBaselines()
 * @returns {Object} same shape as emptyInterviewMetrics(), populated
 */
export function calculateTransferMetrics(attempts = [], nodeBaselines = new Map()) {
  if (!attempts || attempts.length === 0) return emptyInterviewMetrics();

  const overallMetrics = {
    transferAccuracy: calculateTransferAccuracy(attempts),
    speedDelta: calculateSpeedDelta(attempts, nodeBaselines),
    hintPressure: calculateHintPressure(attempts),
    approachLatency: calculateApproachLatency(attempts)
  };

  const transferReadinessScore = calculateTransferReadinessScore(overallMetrics);
  const nodePerformance = analyzeNodeInterviewPerformance(attempts, nodeBaselines);

  return {
    transferReadinessScore,
    interventionNeedScore: 1 - transferReadinessScore,
    nodePerformance,
    cellPerformance: analyzeCellInterviewPerformance(attempts, nodeBaselines),
    overallMetrics,
    feedbackGenerated: generateInterviewFeedback(overallMetrics, transferReadinessScore, nodePerformance)
  };
}
