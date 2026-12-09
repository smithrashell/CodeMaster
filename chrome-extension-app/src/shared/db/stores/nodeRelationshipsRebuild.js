import { getChainNodeSet } from "../../constants/problemRelatedness.js";
import { dbHelper } from "../index.js";
import { createDownloadableBackup } from "../migrations/backupDB.js";
import { orderAttempts, traceReplay } from "../../utils/fsrs/fsrsMigration.js";
import { toTimestamp } from "../../utils/fsrs/fsrsAdapter.js";
import { EDGE_AFFINITY_STRONG, EDGE_AFFINITY_WEAK } from "./cellSelection.js";
import { fetchAllProblems } from "./problems.js";
import {
  collectDistinctPairs,
  isStrugglingWithProblem,
  personalConsolidationFloor,
  strengthDelta,
  applyStrengthDelta,
} from "./node_relationships.js";

const openDB = dbHelper.openDB;
const SAMPLE_SIZE = 10;

/**
 * Rebuilds node_relationships from the attempt history, for after the writer
 * changed (previous-attempt comparison, one attempt per call) and the stored
 * rows were built under the old rules.
 *
 * The same fold the live writer runs, over every attempt oldest-first: each
 * attempt is paired with the one before it, and each pair moves by the shared
 * strengthDelta/applyStrengthDelta. The one input the live writer reads from
 * the database, a problem's CURRENT record (for the struggle gate and the
 * learner's typical box), is reconstructed as it stood at that attempt, from an
 * FSRS replay of that problem's attempts up to that point.
 *
 * Not recoverable from attempts: skip penalties ("too difficult" / "not
 * relevant"), which were applied at the time and never recorded as attempts. A
 * rebuild drops them; previewNodeRelationships shows what that changes.
 */

/**
 * Per attempt: the problem's box as of that attempt and its running totals,
 * both counting the attempt itself (the live writer runs after the problem
 * record is updated).
 * @returns {Map<Object, {box:number, total:number, passed:number, failed:number}>}
 */
function buildAttemptStates(problems, attempts) {
  const problemById = new Map(problems.map((p) => [p.problem_id, p]));
  const byProblem = new Map();
  attempts.forEach((attempt) => {
    if (!byProblem.has(attempt.problem_id)) byProblem.set(attempt.problem_id, []);
    byProblem.get(attempt.problem_id).push(attempt);
  });

  const states = new Map();
  for (const [problemId, list] of byProblem) {
    const ordered = orderAttempts(list);
    const rows = traceReplay(problemById.get(problemId) || { problem_id: problemId }, ordered);
    let passed = 0;
    let failed = 0;
    ordered.forEach((attempt, i) => {
      if (attempt.success) passed++;
      else failed++;
      states.set(attempt, { box: rows[i].box, total: i + 1, passed, failed });
    });
  }
  return states;
}

/** Index of the nearest earlier attempt on a different, classified problem; -1 when there is none. */
function findPreviousIndex(timeline, times, i) {
  for (let j = i - 1; j >= 0; j--) {
    const candidate = timeline[j];
    const usable =
      times[j] < times[i] &&
      candidate.leetcode_id &&
      Number(candidate.leetcode_id) !== Number(timeline[i].leetcode_id) &&
      getChainNodeSet({ id: candidate.leetcode_id }).size > 0;
    if (usable) return j;
  }
  return -1;
}

/**
 * Pure: the node-pair strengths a learner's history produces.
 * @param {Array<Object>} problems - problem records (any state; box and totals are recomputed)
 * @param {Array<Object>} attempts - every attempt, any order
 * @returns {{strengths: Map<string, {first:string, second:string, strength:number, updatedAt:string}>, attemptsReplayed:number, transitions:number}}
 */
export function replayNodeStrengths(problems, attempts) {
  const states = buildAttemptStates(problems, attempts);
  const timeline = orderAttempts(attempts);
  const times = timeline.map((attempt) => toTimestamp(attempt.attempt_date));
  const boxByProblem = new Map();
  const strengths = new Map();
  let transitions = 0;

  timeline.forEach((attempt, i) => {
    const state = states.get(attempt);
    boxByProblem.set(attempt.problem_id, state.box);

    const chain = attempt.leetcode_id ? getChainNodeSet({ id: attempt.leetcode_id }) : new Set();
    if (chain.size === 0) return;
    const previousIndex = findPreviousIndex(timeline, times, i);
    if (previousIndex < 0) return;
    transitions++;

    const floor = personalConsolidationFloor(
      [...boxByProblem.values()].map((box) => ({ box_level: box, attempt_stats: { total_attempts: 1 } }))
    );
    const struggling = isStrugglingWithProblem(
      {
        box_level: state.box,
        attempt_stats: { total_attempts: state.total, successful_attempts: state.passed, unsuccessful_attempts: state.failed },
      },
      floor
    );
    const delta = strengthDelta(attempt, attempt.leetcode_id, struggling);

    for (const [first, second] of collectDistinctPairs(chain, [timeline[previousIndex]], attempt.leetcode_id)) {
      const key = `${first}|${second}`;
      strengths.set(key, {
        first,
        second,
        strength: applyStrengthDelta(strengths.get(key)?.strength, delta),
        updatedAt: new Date(times[i]).toISOString(),
      });
    }
  });

  return { strengths, attemptsReplayed: timeline.length, transitions };
}

const bucketCounts = (values) => ({
  weak: values.filter((v) => v < EDGE_AFFINITY_WEAK).length,
  neutral: values.filter((v) => v >= EDGE_AFFINITY_WEAK && v < EDGE_AFFINITY_STRONG).length,
  strong: values.filter((v) => v >= EDGE_AFFINITY_STRONG).length,
});

const round = (n) => Number(n.toFixed(2));

/**
 * Pure: what replacing the stored rows with the rebuilt ones would change.
 * @param {Array<{node_id1:string, node_id2:string, strength:number}>} storedRows
 * @param {{strengths:Map, attemptsReplayed:number, transitions:number}} rebuilt
 */
export function buildRebuildPreview(storedRows, rebuilt) {
  const stored = new Map(storedRows.map((row) => [`${row.node_id1}|${row.node_id2}`, row.strength]));
  const after = new Map([...rebuilt.strengths].map(([key, entry]) => [key, entry.strength]));

  const shifts = [...after]
    .filter(([key]) => stored.has(key))
    .map(([key, rebuiltStrength]) => ({
      pair: key.replace("|", " – "),
      stored: round(stored.get(key)),
      rebuilt: round(rebuiltStrength),
      change: round(rebuiltStrength - stored.get(key)),
    }))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));

  const ranked = [...after].map(([key, strength]) => ({ pair: key.replace("|", " – "), strength: round(strength) }));
  ranked.sort((a, b) => b.strength - a.strength);

  return {
    attemptsReplayed: rebuilt.attemptsReplayed,
    transitions: rebuilt.transitions,
    rows: { stored: stored.size, rebuilt: after.size },
    buckets: { stored: bucketCounts([...stored.values()]), rebuilt: bucketCounts([...after.values()]) },
    onlyInStored: [...stored.keys()].filter((key) => !after.has(key)).length,
    onlyInRebuilt: [...after.keys()].filter((key) => !stored.has(key)).length,
    biggestShifts: shifts.slice(0, SAMPLE_SIZE),
    strongest: ranked.slice(0, 5),
    weakest: ranked.slice(-5).reverse(),
  };
}

function getAllFromStore(db, storeName) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

async function readHistory() {
  const db = await openDB();
  const [problems, attempts, storedRows] = await Promise.all([
    fetchAllProblems(),
    getAllFromStore(db, "attempts"),
    getAllFromStore(db, "node_relationships"),
  ]);
  return { db, problems, attempts, storedRows };
}

/**
 * Read-only: replays the history and reports how the rebuilt strengths differ
 * from the stored ones. Run this before rebuildNodeRelationships().
 */
export async function previewNodeRelationships() {
  const { problems, attempts, storedRows } = await readHistory();
  return buildRebuildPreview(storedRows, replayNodeStrengths(problems, attempts));
}

/**
 * Replaces node_relationships with the rebuilt strengths in one transaction.
 * Returns the replaced rows as `backup` (an in-memory snapshot, not
 * backup_storage, whose single "latestBackup" record also holds the FSRS
 * pre-migration copy of the problems store). Keep the return value in a
 * console variable if you may want to restore: restoreIndexedDB(backup).
 */
export async function rebuildNodeRelationships() {
  const { db, problems, attempts, storedRows } = await readHistory();
  const { strengths } = replayNodeStrengths(problems, attempts);
  const backup = await createDownloadableBackup(["node_relationships"]);

  await new Promise((resolve, reject) => {
    const tx = db.transaction("node_relationships", "readwrite");
    const store = tx.objectStore("node_relationships");
    store.clear();
    strengths.forEach(({ first, second, strength, updatedAt }) => {
      store.add({ node_id1: first, node_id2: second, strength, updated_at: updatedAt });
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });

  return { replacedRows: storedRows.length, rebuiltRows: strengths.size, backup };
}
