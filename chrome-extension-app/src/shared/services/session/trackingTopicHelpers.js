/**
 * Tracking Topic Helpers
 *
 * Decides when a tracking session (attempts made outside a guided session)
 * has moved on to a different topic. "Topic" is the problem's DS and technique
 * node, the same vocabulary the cell system uses -- not LeetCode tags, which
 * tracking attempts never carry.
 *
 * Relatedness is measured against a short rolling window of the session's most
 * recent attempts, not the whole session (a growing set eventually relates to
 * everything) and not just the previous attempt (slow drift never splits).
 * Splitting needs two consecutive off-topic attempts so one stray problem
 * doesn't cut a session in half.
 */

import { getProblemClassification } from "../../constants/masteryNodes.js";

export const TOPIC_WINDOW = 3;

/** DS/technique node ids a problem sits on, or null when it can't be classified. */
function topicNodes(problem) {
  const classification = problem ? getProblemClassification(problem) : null;
  if (!classification) return null;
  const ids = [classification.primary_ds, classification.primary_technique]
    .filter((id) => id && id !== "none");
  return ids.length ? new Set(ids) : null;
}

/**
 * Unclassified problems, or a window with nothing classifiable in it, count as
 * related: missing data must never be what splits a session.
 */
function isRelatedToWindow(windowAttempts, problem) {
  const incoming = topicNodes(problem);
  if (!incoming) return true;
  const known = windowAttempts.map(topicNodes).filter(Boolean);
  if (known.length === 0) return true;
  return known.some((nodes) => [...incoming].some((id) => nodes.has(id)));
}

function isOffTopic(attempts, index) {
  if (index === 0) return false;
  const windowAttempts = attempts.slice(Math.max(0, index - TOPIC_WINDOW), index);
  return !isRelatedToWindow(windowAttempts, attempts[index]);
}

/**
 * Whether an incoming problem should start a new tracking session instead of
 * joining this one: it is unrelated to the recent window AND the attempt
 * before it was already off-topic.
 * @param {Array<{leetcode_id: number}>} attempts - the session's attempts, oldest first
 * @param {Object|null} problem - the incoming problem
 */
export function shouldSplitOnTopic(attempts, problem) {
  if (!attempts?.length) return false;
  const windowAttempts = attempts.slice(-TOPIC_WINDOW);
  if (isRelatedToWindow(windowAttempts, problem)) return false;
  return isOffTopic(attempts, attempts.length - 1);
}
