import { dbHelper } from "../index.js";
import { getUnclassifiedProblemIds } from "../../constants/masteryNodes.js";

const openDB = () => dbHelper.openDB();

/**
 * Permanently excludes a problem from future session selection.
 * @param {number} leetcodeId - The LeetCode problem ID (matches standard_problems.id)
 * @param {string} reason - Exclusion reason (e.g. 'not_relevant')
 * @returns {Promise<void>}
 */
export async function excludeProblem(leetcodeId, reason) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("excluded_problems", "readwrite");
    const store = tx.objectStore("excluded_problems");
    const request = store.put({
      leetcode_id: Number(leetcodeId),
      excluded_at: new Date().toISOString(),
      reason
    });
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/**
 * Returns true if the given problem has been permanently excluded.
 * @param {number} leetcodeId
 * @returns {Promise<boolean>}
 */
export async function isExcluded(leetcodeId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("excluded_problems", "readonly");
    const store = tx.objectStore("excluded_problems");
    const request = store.get(Number(leetcodeId));
    request.onsuccess = () => resolve(!!request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Seeds permanent exclusions for problems the classification pipeline could
 * not place in a clean DS×Technique cell (cell_status "fallback"). These must
 * never be served by sessions or credit mastery. Skips ids already excluded
 * so original exclusion timestamps/reasons are preserved.
 * @returns {Promise<number>} count of newly excluded problems
 */
export async function seedUnclassifiedExclusions() {
  const unclassifiedIds = getUnclassifiedProblemIds();
  const alreadyExcluded = await getExcludedIds();
  const toExclude = unclassifiedIds.filter((id) => !alreadyExcluded.has(id));
  if (toExclude.length === 0) return 0;

  const db = await openDB();
  const excludedAt = new Date().toISOString();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("excluded_problems", "readwrite");
    const store = tx.objectStore("excluded_problems");
    toExclude.forEach((id) => {
      store.put({ leetcode_id: id, excluded_at: excludedAt, reason: "unclassified" });
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  console.log(`🚫 Excluded ${toExclude.length} unclassified problems from selection`);
  return toExclude.length;
}

/**
 * Returns the set of all excluded LeetCode IDs.
 * Loaded once at session assembly time for O(1) per-problem checks.
 * @returns {Promise<Set<number>>}
 */
export async function getExcludedIds() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("excluded_problems", "readonly");
    const store = tx.objectStore("excluded_problems");
    const request = store.getAll();
    request.onsuccess = () => {
      const ids = new Set(request.result.map(r => r.leetcode_id));
      resolve(ids);
    };
    request.onerror = () => reject(request.error);
  });
}
