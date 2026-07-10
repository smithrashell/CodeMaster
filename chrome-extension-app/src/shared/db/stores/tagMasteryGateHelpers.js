/**
 * Shared mastery gate evaluation, used by both the incremental (per-attempt)
 * and full-recompute mastery calculation paths in tag_mastery.js so they
 * cannot drift out of sync with each other.
 *
 * Exactly the 4 gates documented in docs/traversal-algorithm-spec.md §2:
 * Volume, Unique, Accuracy, Breadth. (A legacy `ladderOK` gate tied to the
 * flat-tag `pattern_ladders` store was removed 2026-07-10 — it was never
 * part of the DS×Technique node-mastery design and only gated an arbitrary
 * subset of nodes that happened to share a name with an old tag ladder.)
 *
 * Demotion hysteresis: once mastered, a record only comes off "mastered"
 * if volume, unique-problem coverage, or breadth regress, or if accuracy
 * falls more than 10 points below threshold.
 *
 * The breadth gate (requirements.breadthMinRequired) is optional — pass
 * `null`/`undefined` for record types that don't track breadth (e.g. legacy
 * flat tags), and it is skipped entirely.
 * @param {Object} params
 * @param {number} params.totalAttempts
 * @param {number} params.uniqueProblems
 * @param {number} params.masteryRatio - Windowed (or cumulative) success ratio
 * @param {{masteryThreshold:number, minAttemptsRequired:number, minUniqueRequired:number, breadthMinRequired?:number|null}} params.requirements
 * @param {boolean} params.wasAlreadyMastered
 * @param {number} [params.breadthCount] - Distinct counterpart nodes touched (required if breadthMinRequired is set)
 * @returns {{mastered:boolean, volumeOK:boolean, uniqueOK:boolean, accuracyOK:boolean, breadthOK:boolean, allGatesPass:boolean}}
 */
export function evaluateMasteryGates({
  totalAttempts,
  uniqueProblems,
  masteryRatio,
  requirements,
  wasAlreadyMastered,
  breadthCount
}) {
  const volumeOK = totalAttempts >= requirements.minAttemptsRequired;
  const uniqueOK = uniqueProblems >= requirements.minUniqueRequired;
  const accuracyOK = masteryRatio >= requirements.masteryThreshold;
  const breadthOK = requirements.breadthMinRequired == null
    || breadthCount >= requirements.breadthMinRequired;
  const allGatesPass = volumeOK && uniqueOK && accuracyOK && breadthOK;

  let mastered;
  if (wasAlreadyMastered && !allGatesPass) {
    const nonAccuracyGatesPass = volumeOK && uniqueOK && breadthOK;
    if (nonAccuracyGatesPass) {
      const demotionThreshold = Math.round((requirements.masteryThreshold - 0.10) * 100) / 100;
      mastered = masteryRatio >= demotionThreshold;
    } else {
      mastered = false;
    }
  } else {
    mastered = allGatesPass;
  }

  return { mastered, volumeOK, uniqueOK, accuracyOK, breadthOK, allGatesPass };
}
