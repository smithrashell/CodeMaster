/**
 * v57: store every attempt's attempt_date as a Date.
 *
 * createAttemptRecord has written a Date since Oct 2025, but older rows hold ISO
 * strings. IndexedDB orders every Date key before every string key, so the
 * mixed store broke by_attempt_date (the "newest" attempt was the newest
 * string row) and by_problem_and_date (its range is built from Dates and
 * skips string rows). Converting the old rows makes both indexes sort
 * correctly again.
 */

/**
 * Returns the attempt with attempt_date as a Date, or null if it needs no change.
 * Values that are already Dates, missing, or unparseable are left alone.
 * @param {Object} attempt
 * @returns {Object|null}
 */
export function withDateAttemptDate(attempt) {
  if (!attempt || typeof attempt.attempt_date !== "string") return null;
  const parsed = new Date(attempt.attempt_date);
  if (Number.isNaN(parsed.getTime())) return null;
  return { ...attempt, attempt_date: parsed };
}

/**
 * Rewrites string attempt_date values in the attempts store, inside the
 * upgrade transaction so it is atomic with the version bump.
 * @param {IDBTransaction} transaction - The upgrade transaction
 */
export function convertAttemptDatesToDate(transaction) {
  const request = transaction.objectStore("attempts").openCursor();
  let converted = 0;
  request.onsuccess = (event) => {
    const cursor = event.target.result;
    if (!cursor) {
      console.log(`✅ Migration v57: converted ${converted} attempt_date strings to Date`);
      return;
    }
    const updated = withDateAttemptDate(cursor.value);
    if (updated) {
      cursor.update(updated);
      converted++;
    }
    cursor.continue();
  };
}
