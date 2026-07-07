import { dbHelper } from "../index.js";
import { CELL_DIFFICULTY_WINDOW_SIZE } from "../../utils/leitner/Utils.js";
import { getProblemClassification, isCreditable } from "../../constants/masteryNodes.js";
import { getCellProblemCounts } from "../../constants/cellStats.js";

/**
 * cell_progress — DS×Technique cell-scoped traversal state (current
 * difficulty, cell-scoped recent results, attempted problems within the
 * cell, and the difficulty-stepping decision state). See
 * docs/traversal-algorithm-spec.md §1 and §5.
 */

const openDB = () => dbHelper.openDB();

export const DIFFICULTY_ORDER = ["easy", "medium", "hard"];

// Difficulty-stepping thresholds (docs/traversal-algorithm-spec.md §5).
const STEP_UP_ACCURACY_THRESHOLD = 0.8;
const MIN_ATTEMPTS_FOR_STEP_UP = 3;
const CONSECUTIVE_FAILS_FOR_PROBE = 3;

/**
 * Returns the difficulties this cell actually has problems for, in
 * ascending order — a cell can have zero problems at a given tier (e.g.
 * "monotonic queue" cells are all Hard), so stepping must never assume
 * Easy/Medium/Hard all exist.
 * @param {{easy?:number, medium?:number, hard?:number}} problemCounts
 * @returns {string[]}
 */
export function availableDifficulties(problemCounts) {
  return DIFFICULTY_ORDER.filter((d) => (problemCounts?.[d] || 0) > 0);
}

/**
 * Normalizes settings.maxDifficulty ('all' | 'Medium' | 'Easy', per
 * GuardrailsSection.jsx) to this module's lowercase tier representation.
 * 'all' / missing means no cap, i.e. the ceiling is "hard".
 * @param {string} [settingsMaxDifficulty]
 * @returns {"easy"|"medium"|"hard"}
 */
export function normalizeMaxDifficulty(settingsMaxDifficulty) {
  if (!settingsMaxDifficulty || settingsMaxDifficulty.toLowerCase() === "all") return "hard";
  return settingsMaxDifficulty.toLowerCase();
}

/**
 * Moves one step (+1 or -1) through this cell's available difficulties.
 * Returns the current difficulty unchanged if already at a bound, or if
 * the current difficulty isn't in the available list at all (defensive —
 * see the initializeCellProgress caveat about needing real problemCounts).
 * @param {string} currentDifficulty
 * @param {1|-1} direction
 * @param {Object} problemCounts
 * @returns {string}
 */
function stepDifficulty(currentDifficulty, direction, problemCounts) {
  const available = availableDifficulties(problemCounts);
  const idx = available.indexOf(currentDifficulty);
  if (idx === -1) return currentDifficulty;
  const nextIdx = idx + direction;
  if (nextIdx < 0 || nextIdx >= available.length) return currentDifficulty;
  return available[nextIdx];
}

/**
 * Builds a default cell_progress record.
 *
 * Starts at the LOWEST difficulty this cell actually has problems for, when
 * problemCounts is supplied — a cell like "array::monotonic queue" (all
 * Hard, no Easy/Medium) would otherwise be initialized to "easy" and never
 * find a problem to serve. Callers that don't yet have problemCounts
 * available (no pattern_stats-based cell lookup exists yet — see
 * docs/traversal-algorithm-spec.md's deferred items) fall back to "easy",
 * matching the spec's stated default; this is a known gap until that
 * lookup is built.
 * @param {string} cell - e.g. "array::two pointers"
 * @param {string} primaryDs
 * @param {string} primaryTechnique
 * @param {{easy?:number, medium?:number, hard?:number}} [problemCounts]
 * @returns {Object}
 */
export function initializeCellProgress(cell, primaryDs, primaryTechnique, problemCounts) {
  const startingDifficulty = problemCounts ? (availableDifficulties(problemCounts)[0] || "easy") : "easy";
  return {
    cell,
    primary_ds: primaryDs,
    primary_technique: primaryTechnique,
    total_attempts: 0,
    successful_attempts: 0,
    attempted_problem_ids: [],
    current_difficulty: startingDifficulty,
    recent_results: [],
    consecutive_fails: 0,
    probe_difficulty: null,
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
 * Changes current_difficulty and resets everything scoped to "how's the
 * current tier going" — recent_results (a window mixing attempts from two
 * different difficulty tiers doesn't tell you anything about the *new*
 * tier) and consecutive_fails/probe_difficulty (any pending struggle signal
 * or probe is resolved by a difficulty change, one way or the other).
 * @param {Object} cellProgress
 * @param {"easy"|"medium"|"hard"} newDifficulty
 * @returns {Object} the mutated record
 */
export function setCellDifficulty(cellProgress, newDifficulty) {
  cellProgress.current_difficulty = newDifficulty;
  cellProgress.recent_results = [];
  cellProgress.consecutive_fails = 0;
  cellProgress.probe_difficulty = null;
  return cellProgress;
}

/**
 * Decides whether to adjust a cell's difficulty-stepping state, given the
 * outcome of the attempt just recorded. Must be called AFTER
 * updateCellProgressForAttempt for the same attempt, so recent_results
 * already reflects it.
 *
 * Implements docs/traversal-algorithm-spec.md §5:
 *  - If a probe is pending (this attempt was served one level below
 *    current_difficulty to check whether a struggle streak is a real gap
 *    or a fluke): success resumes at the original difficulty untouched;
 *    failure confirms the gap and steps current_difficulty down for real.
 *  - Otherwise (a normal attempt at current_difficulty): 3 consecutive
 *    fails triggers a probe one level down (not an immediate demotion);
 *    a recent-window accuracy of >=80% (once >=3 samples exist) steps up
 *    one level.
 *  - At the cell's floor difficulty with no lower tier to probe with, logs
 *    the condition and resets the fail streak rather than getting stuck —
 *    mirrors the existing new_problem_difficulty_cap circuit breaker's
 *    behavior at Easy (sessionEscapeHatchHelpers.js).
 *
 * Never steps UP past settings.maxDifficulty ('all' | 'Medium' | 'Easy',
 * GuardrailsSection.jsx) — this is a hard ceiling the user configured on the
 * Goals/Progress page, composed the same way applyUserDifficultyCeiling
 * already composes it for the whole-session adaptive cap (sessions.js):
 * finalDifficulty = min(cellComputedDifficulty, settings.maxDifficulty),
 * never the reverse. Stepping DOWN (probe or confirmed demotion) is never
 * blocked by this ceiling — a ceiling only restricts how high you can go.
 * @param {Object} cellProgress - mutated in place
 * @param {boolean} isSuccess - outcome of the attempt just recorded
 * @param {{easy?:number, medium?:number, hard?:number}} problemCounts - the cell's population
 * @param {string} [settingsMaxDifficulty] - settings.maxDifficulty; missing/undefined means no cap (caller must pass the real value once this is wired into live selection)
 * @returns {Object} the mutated record
 */
export function evaluateDifficultyStep(cellProgress, isSuccess, problemCounts, settingsMaxDifficulty) {
  if (!Array.isArray(cellProgress.recent_results)) cellProgress.recent_results = [];
  if (typeof cellProgress.consecutive_fails !== "number") cellProgress.consecutive_fails = 0;
  if (cellProgress.probe_difficulty === undefined) cellProgress.probe_difficulty = null;

  if (cellProgress.probe_difficulty) {
    // This attempt resolved a pending probe — it was served at probe_difficulty,
    // not at current_difficulty.
    const probedDifficulty = cellProgress.probe_difficulty;
    if (isSuccess) {
      // Fluke, not a gap — resume at the original difficulty untouched.
      cellProgress.probe_difficulty = null;
      cellProgress.consecutive_fails = 0;
    } else {
      // Confirmed gap — step down for real (this also clears probe_difficulty
      // and consecutive_fails via setCellDifficulty).
      setCellDifficulty(cellProgress, probedDifficulty);
    }
    return cellProgress;
  }

  // Normal attempt at current_difficulty.
  cellProgress.consecutive_fails = isSuccess ? 0 : cellProgress.consecutive_fails + 1;

  if (cellProgress.consecutive_fails >= CONSECUTIVE_FAILS_FOR_PROBE) {
    const probeDifficulty = stepDifficulty(cellProgress.current_difficulty, -1, problemCounts);
    if (probeDifficulty === cellProgress.current_difficulty) {
      console.warn(
        `⚠️ Cell "${cellProgress.cell}" struggling at floor difficulty (${cellProgress.current_difficulty}) with no lower tier to probe`
      );
      cellProgress.consecutive_fails = 0;
    } else {
      cellProgress.probe_difficulty = probeDifficulty;
    }
    return cellProgress;
  }

  if (cellProgress.recent_results.length >= MIN_ATTEMPTS_FOR_STEP_UP) {
    const accuracy = cellProgress.recent_results.filter(Boolean).length / cellProgress.recent_results.length;
    if (accuracy >= STEP_UP_ACCURACY_THRESHOLD) {
      const nextDifficulty = stepDifficulty(cellProgress.current_difficulty, 1, problemCounts);
      const ceiling = normalizeMaxDifficulty(settingsMaxDifficulty);
      const withinCeiling = DIFFICULTY_ORDER.indexOf(nextDifficulty) <= DIFFICULTY_ORDER.indexOf(ceiling);
      if (nextDifficulty !== cellProgress.current_difficulty && withinCeiling) {
        setCellDifficulty(cellProgress, nextDifficulty);
      }
    }
  }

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

/**
 * Rebuilds cell_progress state from full attempt history by REPLAYING each
 * attempt, in the order it really happened, through the exact same
 * incremental functions used live (updateCellProgressForAttempt +
 * evaluateDifficultyStep) — not a retroactive guess. This reconstructs
 * current_difficulty/recent_results/consecutive_fails/probe_difficulty
 * exactly as if the stepping logic had been running the whole time,
 * including probes correctly resolving against the next real historical
 * attempt in that cell.
 *
 * Mirrors calculateTagMastery's replay-from-attempts pattern in
 * tag_mastery.js, at cell granularity instead of node granularity.
 * @param {IDBDatabase} db
 * @param {string} [settingsMaxDifficulty] - current settings.maxDifficulty, applied throughout the replay
 * @returns {Promise<Map<string, Object>>} cell id -> rebuilt cell_progress record
 */
export async function buildCellProgressFromAttempts(db, settingsMaxDifficulty) {
  const allAttempts = await new Promise((resolve, reject) => {
    const tx = db.transaction("attempts", "readonly");
    const store = tx.objectStore("attempts");
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const sortedAttempts = allAttempts
    .filter((a) => a.attempt_date)
    .sort((a, b) => new Date(a.attempt_date) - new Date(b.attempt_date));

  const cellProgressByCell = new Map();

  for (const attempt of sortedAttempts) {
    const classification = getProblemClassification({
      leetcode_id: attempt.leetcode_id,
      problem_id: attempt.problem_id
    });
    if (!isCreditable(classification)) continue;

    const problemId = attempt.leetcode_id || attempt.problem_id;
    const attemptDate = attempt.attempt_date instanceof Date
      ? attempt.attempt_date.toISOString()
      : attempt.attempt_date;
    const { cell, primary_ds: primaryDs, primary_technique: primaryTechnique } = classification;
    const problemCounts = getCellProblemCounts(cell);

    let cellProgress = cellProgressByCell.get(cell);
    if (!cellProgress) {
      cellProgress = initializeCellProgress(cell, primaryDs, primaryTechnique, problemCounts);
      cellProgressByCell.set(cell, cellProgress);
    }

    updateCellProgressForAttempt(cellProgress, problemId, attempt.success, attemptDate);
    evaluateDifficultyStep(cellProgress, attempt.success, problemCounts, settingsMaxDifficulty);
  }

  return cellProgressByCell;
}

/**
 * Rebuilds every cell_progress record from attempt history and writes them.
 * Used both as a user-triggered recompute and as the one-time migration
 * backfill for existing users who have attempt history but predate this
 * store's existence (see onboardingService.js's needsCellProgressBackfill).
 * @param {string} [settingsMaxDifficulty]
 * @returns {Promise<void>}
 */
export async function calculateCellProgress(settingsMaxDifficulty) {
  try {
    const db = await openDB();
    const cellProgressByCell = await buildCellProgressFromAttempts(db, settingsMaxDifficulty);

    const transaction = db.transaction(["cell_progress"], "readwrite");
    const store = transaction.objectStore("cell_progress");

    for (const record of cellProgressByCell.values()) {
      await saveCellProgressRecord(store, record);
    }

    await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(new Error("Transaction aborted"));
    });

    console.log(`✅ Cell progress backfilled for ${cellProgressByCell.size} cells`);
  } catch (error) {
    console.error("❌ Error calculating cell progress:", error);
  }
}
