/**
 * v58: store every attempt's attempt_date as an ISO string.
 *
 * Attempts written before Oct 2025 hold ISO strings, newer ones held Dates.
 * IndexedDB orders every Date key before every string key, so the mixed store
 * broke by_attempt_date (the "newest" attempt was the newest string row) and
 * by_problem_and_date. Strings match how session dates are stored and sort
 * chronologically, so converting the Date rows fixes both indexes.
 */

/**
 * Returns the attempt with attempt_date as an ISO string, or null if it needs no change.
 * Values that are already strings, missing, or invalid Dates are left alone.
 * @param {Object} attempt
 * @returns {Object|null}
 */
export function withStringAttemptDate(attempt) {
  if (!attempt || !(attempt.attempt_date instanceof Date)) return null;
  if (Number.isNaN(attempt.attempt_date.getTime())) return null;
  return { ...attempt, attempt_date: attempt.attempt_date.toISOString() };
}

/**
 * Rewrites Date attempt_date values in the attempts store, inside the
 * upgrade transaction so it is atomic with the version bump.
 * @param {IDBTransaction} transaction - The upgrade transaction
 */
export function convertAttemptDatesToString(transaction) {
  const request = transaction.objectStore("attempts").openCursor();
  let converted = 0;
  request.onsuccess = (event) => {
    const cursor = event.target.result;
    if (!cursor) {
      console.log(`✅ Migration v58: converted ${converted} attempt_date Dates to ISO strings`);
      return;
    }
    const updated = withStringAttemptDate(cursor.value);
    if (updated) {
      cursor.update(updated);
      converted++;
    }
    cursor.continue();
  };
}
