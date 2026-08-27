import { dbHelper } from "../index.js";
import { getUnclassifiedProblemIds } from "../../constants/masteryNodes.js";

const openDB = () => dbHelper.openDB();

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Backoff ladder for repeat "too difficult" skips, in days. A fourth skip of
 * the same problem makes the exclusion permanent -- if you have dodged it four
 * times across four months, the system should stop offering it.
 *
 * Retunable in place: expires_at is stored as an absolute timestamp, so
 * changing these values never retroactively shifts rows already written.
 */
export const SKIP_BACKOFF_DAYS = [7, 30, 90, null];

/**
 * True while an exclusion row is still in force. A row with no `expires_at`
 * is permanent -- which is exactly how rows written before this field existed
 * ('not_relevant' and 'unclassified') read, so no migration is needed.
 * @param {Object} record
 * @param {number} [now]
 * @returns {boolean}
 */
function isActiveExclusion(record, now = Date.now()) {
  if (!record) return false;
  if (!record.expires_at) return true;
  return new Date(record.expires_at).getTime() > now;
}

function readExclusionRecord(store, leetcodeId) {
  return new Promise((resolve, reject) => {
    const request = store.get(Number(leetcodeId));
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Excludes a problem from future session selection.
 *
 * Permanent by default. With `backoff: true` the exclusion expires instead,
 * on an escalating ladder (SKIP_BACKOFF_DAYS) keyed off how many times this
 * problem has been excluded before -- so "too difficult" backs a problem off
 * for a week rather than burying it forever, and only makes it permanent if
 * you keep dodging it.
 *
 * `expires_at` is stored as an absolute timestamp rather than a duration, so
 * retuning the ladder later never retroactively shifts rows already written.
 * @param {number} leetcodeId - The LeetCode problem ID (matches standard_problems.id)
 * @param {string} reason - Exclusion reason (e.g. 'not_relevant', 'too_difficult')
 * @param {Object} [options]
 * @param {boolean} [options.backoff] - expire the exclusion instead of making it permanent
 * @returns {Promise<{expires_at: string|null, skip_count: number}>}
 */
export async function excludeProblem(leetcodeId, reason, { backoff = false } = {}) {
  const db = await openDB();
  const id = Number(leetcodeId);

  return new Promise((resolve, reject) => {
    const tx = db.transaction("excluded_problems", "readwrite");
    const store = tx.objectStore("excluded_problems");

    readExclusionRecord(store, id)
      .then((prior) => {
        const skipCount = (prior?.skip_count ?? 0) + 1;
        const days = backoff
          ? SKIP_BACKOFF_DAYS[Math.min(skipCount - 1, SKIP_BACKOFF_DAYS.length - 1)]
          : null;
        const expiresAt = days === null ? null : new Date(Date.now() + days * MS_PER_DAY).toISOString();

        const request = store.put({
          leetcode_id: id,
          excluded_at: new Date().toISOString(),
          expires_at: expiresAt,
          skip_count: skipCount,
          reason
        });
        request.onsuccess = () => resolve({ expires_at: expiresAt, skip_count: skipCount });
        request.onerror = () => reject(request.error);
      })
      .catch(reject);
  });
}

/**
 * Returns true if the given problem is currently excluded. An expired
 * backoff reads as not excluded.
 * @param {number} leetcodeId
 * @returns {Promise<boolean>}
 */
export async function isExcluded(leetcodeId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("excluded_problems", "readonly");
    const store = tx.objectStore("excluded_problems");
    const request = store.get(Number(leetcodeId));
    request.onsuccess = () => resolve(isActiveExclusion(request.result));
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
      const now = Date.now();
      const ids = new Set(
        (request.result || [])
          .filter((r) => isActiveExclusion(r, now))
          .map((r) => r.leetcode_id)
      );
      resolve(ids);
    };
    request.onerror = () => reject(request.error);
  });
}
