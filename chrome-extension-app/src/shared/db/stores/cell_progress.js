import { dbHelper } from "../index.js";
import { CELL_DIFFICULTY_WINDOW_SIZE } from "../../utils/leitner/Utils.js";

/**
 * cell_progress — DS×Technique cell-scoped traversal state (current
 * difficulty, cell-scoped recent results, attempted problems within the
 * cell). See docs/traversal-algorithm-spec.md §1 and §5.
 *
 * This module only accumulates volume/accuracy/attempted-id state per
 * attempt — it does not decide difficulty steps. That's a separate concern
 * (the probe-and-retry logic in the spec's §5), still to be built, which
 * will read a record's recent_results/current_difficulty to decide whether
 * to call setCellDifficulty.
 */

const openDB = () => dbHelper.openDB();

/**
 * Builds a default cell_progress record. New cells always start at "easy"
 * (docs/traversal-algorithm-spec.md §5).
 * @param {string} cell - e.g. "array::two pointers"
 * @param {string} primaryDs
 * @param {string} primaryTechnique
 * @returns {Object}
 */
export function initializeCellProgress(cell, primaryDs, primaryTechnique) {
  return {
    cell,
    primary_ds: primaryDs,
    primary_technique: primaryTechnique,
    total_attempts: 0,
    successful_attempts: 0,
    attempted_problem_ids: [],
    current_difficulty: "easy",
    recent_results: [],
    last_active_at: null
  };
}

/**
 * Reads a cell_progress record using an already-open object store — for use
 * inside a transaction shared with other writes (e.g. DS/technique node
 * crediting in tag_mastery.js), per the atomicity requirement in the spec.
 * @param {IDBObjectStore} cellProgressStore
 * @param {string} cell
 * @returns {Promise<Object|undefined>}
 */
export function getCellProgressRecord(cellProgressStore, cell) {
  return new Promise((resolve, reject) => {
    const request = cellProgressStore.get(cell);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Writes a cell_progress record using an already-open object store.
 * @param {IDBObjectStore} cellProgressStore
 * @param {Object} record
 * @returns {Promise<void>}
 */
export function saveCellProgressRecord(cellProgressStore, record) {
  return new Promise((resolve, reject) => {
    const request = cellProgressStore.put(record);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/**
 * Mutates a cell_progress record in place for a single attempt: volume,
 * accuracy, attempted-problem tracking, and the recent_results window
 * (capped to CELL_DIFFICULTY_WINDOW_SIZE, scoped to the current difficulty —
 * callers must reset it via setCellDifficulty whenever current_difficulty
 * changes, not carry it across tiers).
 * @param {Object} cellProgress
 * @param {number|string} problemId - Leetcode id of the attempted problem
 * @param {boolean} isSuccess
 * @param {string} attemptDate - ISO timestamp
 * @returns {Object} the mutated record
 */
export function updateCellProgressForAttempt(cellProgress, problemId, isSuccess, attemptDate) {
  cellProgress.total_attempts += 1;
  if (isSuccess) {
    cellProgress.successful_attempts += 1;
  }
  cellProgress.last_active_at = attemptDate;

  if (!Array.isArray(cellProgress.attempted_problem_ids)) {
    cellProgress.attempted_problem_ids = [];
  }
  if (
    problemId !== undefined &&
    problemId !== null &&
    !cellProgress.attempted_problem_ids.includes(problemId)
  ) {
    cellProgress.attempted_problem_ids.push(problemId);
  }

  if (!Array.isArray(cellProgress.recent_results)) {
    cellProgress.recent_results = [];
  }
  cellProgress.recent_results.push(!!isSuccess);
  if (cellProgress.recent_results.length > CELL_DIFFICULTY_WINDOW_SIZE) {
    cellProgress.recent_results = cellProgress.recent_results.slice(-CELL_DIFFICULTY_WINDOW_SIZE);
  }

  return cellProgress;
}

/**
 * Changes current_difficulty and resets the recent_results window — a
 * window mixing attempts from two different difficulty tiers doesn't tell
 * you anything about how the *new* tier is going (docs/traversal-algorithm-spec.md §5).
 * @param {Object} cellProgress
 * @param {"easy"|"medium"|"hard"} newDifficulty
 * @returns {Object} the mutated record
 */
export function setCellDifficulty(cellProgress, newDifficulty) {
  cellProgress.current_difficulty = newDifficulty;
  cellProgress.recent_results = [];
  return cellProgress;
}

/**
 * Returns the progress record for a single cell, or undefined if none
 * exists yet. Opens its own transaction — for standalone reads outside the
 * per-attempt crediting flow (e.g. the traversal algorithm's cell-selection
 * logic).
 * @param {string} cell
 * @returns {Promise<Object|undefined>}
 */
export async function getCellProgress(cell) {
  const db = await openDB();
  const tx = db.transaction("cell_progress", "readonly");
  const store = tx.objectStore("cell_progress");
  return getCellProgressRecord(store, cell);
}

/**
 * Returns every cell_progress record.
 * @returns {Promise<Object[]>}
 */
export async function getAllCellProgress() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("cell_progress", "readonly");
    const store = tx.objectStore("cell_progress");
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
