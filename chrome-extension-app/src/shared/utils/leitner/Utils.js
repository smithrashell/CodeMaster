// eslint-disable-next-line no-restricted-imports
import { dbHelper } from "../../db/index.js";
import { v4 as uuidv4 } from "uuid";

const openDB = dbHelper.openDB;

/**
 * Helper function to check if a problem's difficulty is allowed
 * @param {string} difficulty - Problem's difficulty (Easy, Medium, Hard)
 * @param {string} maxDifficulty - Max allowed difficulty level
 * @returns {boolean}
 */
export function isDifficultyAllowed(difficulty, maxDifficulty) {
  const difficultyLevels = ["Easy", "Medium", "Hard"];
  return (
    difficultyLevels.indexOf(difficulty) <=
    difficultyLevels.indexOf(maxDifficulty)
  );
}

/**
 * Deduplicates an array of problems based on their ID
 * @param {Array} problems - Array of problem objects
 * @returns {Array} - Deduplicated problems
 */
export function deduplicateById(problems) {
  const seen = new Set();
  return problems.filter((problem) => {
    if (seen.has(problem.id)) return false;
    seen.add(problem.id);
    return true;
  });
}

/**
 * Calculates a problem's decay score based on time since last attempt and success rate
 * @param {Date} lastAttemptDate - Date of last attempt
 * @param {number} successRate - Ratio of successful attempts to total attempts
 * @returns {number} - Decay score
 */
export function calculateDecayScore(lastAttemptDate, successRate, stability) {
  const today = new Date();
  const lastAttempt = new Date(lastAttemptDate);
  const daysSinceLastAttempt = (today - lastAttempt) / (1000 * 60 * 60 * 24);
  const retrievability = Math.exp(-daysSinceLastAttempt / stability);
  return (1 - successRate) * (daysSinceLastAttempt / (1 + retrievability));
}

export function createAttemptRecord(attemptData) {
  const rawDate = attemptData.attempt_date;
  // attempt_date is always stored as an ISO string (like session dates). IndexedDB
  // sorts keys by type first, so every row must use the same type for the
  // by_attempt_date and by_problem_and_date indexes to order correctly.
  // A missing or unparseable date falls back to now: an attempt is recorded when it happens.
  const parsedDate = new Date(rawDate);
  const attemptDate = (Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate).toISOString();

  const baseRecord = {
    id: attemptData.id || uuidv4(), // Generate UUID if not provided
    session_id: attemptData.session_id,
    problem_id: attemptData.problem_id,
    success: attemptData.success,
    attempt_date: attemptDate,
    time_spent: Number(attemptData.time_spent || 0),
    comments: attemptData.comments || "",
  };

  // Add optional fields only if they have values
  if (attemptData.leetcode_id !== undefined) {
    baseRecord.leetcode_id = attemptData.leetcode_id;
  }

  if (attemptData.perceived_difficulty !== undefined && attemptData.perceived_difficulty !== 0) {
    baseRecord.perceived_difficulty = Number(attemptData.perceived_difficulty);
  }

  if (attemptData.hints_used !== undefined) {
    baseRecord.hints_used = attemptData.hints_used;
  }

  if (attemptData.source !== undefined) {
    baseRecord.source = attemptData.source;
  }

  if (attemptData.difficulty !== undefined) {
    baseRecord.difficulty = Number(attemptData.difficulty);
  }

  if (attemptData.user_intent !== undefined) {
    baseRecord.user_intent = attemptData.user_intent;
  }

  // Add interview signals if present. Raw signals only — transferAccuracy,
  // speedDelta and hintPressure are derived from these plus the attempt's
  // success/time_spent at scoring time (interviewTransferMetrics.js), not
  // frozen at capture. Records written before that change may still carry the
  // three old keys; nothing reads them.
  if (attemptData.interviewSignals) {
    baseRecord.interviewSignals = {
      timeToFirstPlanMs: attemptData.interviewSignals.timeToFirstPlanMs,
      timeToFirstKeystroke: attemptData.interviewSignals.timeToFirstKeystroke,
      hintsUsed: attemptData.interviewSignals.hintsUsed,
      hintsRequestedTimes: attemptData.interviewSignals.hintsRequestedTimes || [],
      approachChosen: attemptData.interviewSignals.approachChosen,
      stallReasons: attemptData.interviewSignals.stallReasons || []
    };
  }

  return baseRecord;
}

/**
 * Clear or rename fields from all records in an IndexedDB store.
 *
 * @param {string} storeName - The name of the object store (e.g. "tag_mastery")
 * @param {Object} options
 * @param {string[]} [options.remove] - Fields to remove entirely
 * @param {Object} [options.rename] - Keys are old names, values are new names
 */
export async function clearOrRenameStoreField(
  storeName,
  { remove = [], rename = {} } = {}
) {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction([storeName], "readwrite");
    const store = tx.objectStore(storeName);

    const request = store.getAll();

    request.onsuccess = () => {
      const records = request.result;

      for (const record of records) {
        const updated = { ...record };

        // Remove fields
        for (const field of remove) {
          delete updated[field];
        }

        // Rename fields
        for (const oldKey in rename) {
          if (oldKey in updated) {
            updated[rename[oldKey]] = updated[oldKey];
            delete updated[oldKey];
          }
        }

        // Put updated record back
        store.put(updated);
      }

      tx.oncomplete = () => {
        // Updated all records in storeName
        resolve();
      };
      tx.onerror = () => {
        // Failed updating storeName
        reject(tx.error);
      };
    };

    request.onerror = () => reject(request.error);
  });
}

export function getDifficultyAllowanceForTag(data = null) {
  // Default natural distribution if no tag-specific data available
  const defaultDistribution = { easy: 0.6, medium: 0.3, hard: 0.1 };

  // If no mastery data, use natural distribution with slight easy bias for safety
  if (!data || typeof data.totalAttempts !== "number") {
    return { Easy: 0.7, Medium: 0.25, Hard: 0.05 };
  }

  // Use real-world difficulty distribution from tag data if available
  const naturalDistribution = data.difficulty_distribution || defaultDistribution;
  const totalProblems = (naturalDistribution.easy || 0) + (naturalDistribution.medium || 0) + (naturalDistribution.hard || 0);

  console.log(`🎯 Difficulty allowance for tag:`, {
    hasDistribution: !!data.difficulty_distribution,
    naturalDistribution,
    totalProblems,
    attempts: data.totalAttempts,
    successRate: data.totalAttempts > 0 ? (data.successfulAttempts / data.totalAttempts) : 0
  });

  let baseAllowance;
  if (totalProblems > 0) {
    // Use actual proportions from real problem distribution (tag's natural difficulty mix)
    baseAllowance = {
      Easy: (naturalDistribution.easy || 0) / totalProblems,
      Medium: (naturalDistribution.medium || 0) / totalProblems,
      Hard: (naturalDistribution.hard || 0) / totalProblems
    };
    console.log(`✅ Using tag's natural distribution:`, baseAllowance);
  } else {
    // Fallback to default distribution (shouldn't happen with correct data)
    baseAllowance = { Easy: 0.6, Medium: 0.3, Hard: 0.1 };
    console.log(`⚠️ Using fallback distribution (no tag data):`, baseAllowance);
  }

  const successRate = data.totalAttempts > 0 ? data.successfulAttempts / data.totalAttempts : 0;
  const attempts = data.totalAttempts;

  // Apply readiness multipliers based on user performance
  // BUT preserve the tag's natural difficulty distribution as much as possible
  const allowance = { ...baseAllowance };

  console.log(`📊 Performance stats:`, { successRate, attempts });

  // For new tags (< 3 attempts), use the tag's natural distribution
  // Don't apply aggressive reductions - let the user experience the tag naturally
  if (attempts >= 3) {
    // Medium problems: only adjust after we have some data
    if (successRate < 0.6) {
      allowance.Medium *= 0.7; // Light reduction if struggling
      console.log(`⚖️ Reducing Medium (low success):`, allowance.Medium);
    } else if (successRate >= 0.85 && attempts >= 5) {
      allowance.Medium *= 1.1; // Slight boost for high performers
      console.log(`📈 Boosting Medium (high success):`, allowance.Medium);
    }

    // Hard problems: more conservative, but still preserve natural distribution
    if (successRate < 0.7 && attempts >= 5) {
      allowance.Hard *= 0.5; // Reduce if struggling with some experience
      console.log(`⚖️ Reducing Hard (low success):`, allowance.Hard);
    } else if (successRate >= 0.9 && attempts >= 8) {
      allowance.Hard *= 1.05; // Keep/boost for experts
      console.log(`📈 Boosting Hard (expert level):`, allowance.Hard);
    }
  } else {
    console.log(`🆕 New tag (${attempts} attempts) - using natural distribution without adjustment`);
  }

  // Normalize to ensure weights sum to 1.0
  const total = allowance.Easy + allowance.Medium + allowance.Hard;
  if (total > 0) {
    allowance.Easy /= total;
    allowance.Medium /= total;
    allowance.Hard /= total;
  }

  console.log(`✅ Final difficulty allowance:`, allowance);

  return allowance;
}

export const MASTERY_WINDOW_SIZE = 20;

// Per-cell difficulty-stepping window (docs/traversal-algorithm-spec.md §5) —
// deliberately much smaller than MASTERY_WINDOW_SIZE: stepping decisions need
// to react to a recent stretch at the *current difficulty specifically*,
// not an all-time or whole-session view.
export const CELL_DIFFICULTY_WINDOW_SIZE = 5;

export function calculateWindowedSuccessRate(recentResults) {
  if (!Array.isArray(recentResults) || recentResults.length === 0) return null;
  return recentResults.filter(Boolean).length / recentResults.length;
}

export function calculateWindowedProgressPercentage(recentResults) {
  const rate = calculateWindowedSuccessRate(recentResults);
  return rate !== null ? Math.round(rate * 100) : null;
}

/**
 * Calculate success rate with safe division handling
 * @param {number} successfulAttempts - Number of successful attempts
 * @param {number} totalAttempts - Total number of attempts
 * @returns {number} Success rate between 0 and 1, or 0 if no attempts
 */
export function calculateSuccessRate(successfulAttempts, totalAttempts) {
  if (!totalAttempts || totalAttempts === 0) {
    return 0;
  }
  return successfulAttempts / totalAttempts;
}

/**
 * Calculate progress percentage with rounding
 * @param {number} successfulAttempts - Number of successful attempts
 * @param {number} totalAttempts - Total number of attempts
 * @returns {number} Progress percentage (0-100), or 0 if no attempts
 */
export function calculateProgressPercentage(successfulAttempts, totalAttempts) {
  const successRate = calculateSuccessRate(successfulAttempts, totalAttempts);
  return Math.round(successRate * 100);
}

/**
 * Calculate failed attempts count
 * @param {number} successfulAttempts - Number of successful attempts
 * @param {number} totalAttempts - Total number of attempts
 * @returns {number} Number of failed attempts
 */
export function calculateFailedAttempts(successfulAttempts, totalAttempts) {
  if (!totalAttempts || totalAttempts === 0) {
    return 0;
  }
  return totalAttempts - successfulAttempts;
}

/**
 * Calculate failure rate with safe division handling
 * @param {number} successfulAttempts - Number of successful attempts
 * @param {number} totalAttempts - Total number of attempts
 * @returns {number} Failure rate between 0 and 1, or 0 if no attempts
 */
export function calculateFailureRate(successfulAttempts, totalAttempts) {
  const successRate = calculateSuccessRate(successfulAttempts, totalAttempts);
  return 1 - successRate;
}

/**
 * Calculate comprehensive progress statistics
 * @param {number} successfulAttempts - Number of successful attempts
 * @param {number} totalAttempts - Total number of attempts
 * @returns {Object} Object containing all progress statistics
 */
export function calculateProgressStats(successfulAttempts, totalAttempts) {
  const successRate = calculateSuccessRate(successfulAttempts, totalAttempts);
  const failedAttempts = calculateFailedAttempts(successfulAttempts, totalAttempts);
  
  return {
    successfulAttempts,
    totalAttempts,
    failedAttempts,
    successRate,
    failureRate: 1 - successRate,
    progressPercentage: Math.round(successRate * 100)
  };
}

/**
 * Round value to specified number of decimal places
 * @param {number} value - Value to round
 * @param {number} decimals - Number of decimal places (default 2)
 * @returns {number} Rounded value
 */
export function roundToPrecision(value, decimals = 2) {
  const multiplier = Math.pow(10, decimals);
  return Math.round(value * multiplier) / multiplier;
}
