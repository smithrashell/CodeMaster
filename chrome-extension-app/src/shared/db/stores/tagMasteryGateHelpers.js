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

/**
 * Continuous 0-1 "how close to fully mastered" score for one node, built
 * from the same 4 gates evaluateMasteryGates checks pass/fail on -- but
 * unlike that function, this never collapses to a boolean. Each applicable
 * gate contributes its own progress fraction (value/required, capped at 1
 * so an already-cleared gate doesn't earn extra credit for exceeding its
 * bar), then the whole thing is averaged. Mirrors the progressFraction
 * formula cellTraversalService.js's gateGapEntries already uses for the
 * Learning Path page's "Road Ahead" display -- this is the same idea
 * reused as a ranking signal instead of a display one (see
 * docs/traversal-algorithm-spec.md §3's mastery-closeness tiebreak).
 *
 * The breadth gate is skipped (never included in the average) when
 * requirements.breadthMinRequired is null, same "applicable" convention
 * evaluateMasteryGates and gateGapEntries both already use.
 * @param {Object} params
 * @param {number} params.totalAttempts
 * @param {number} params.uniqueProblems
 * @param {number} params.masteryRatio
 * @param {{masteryThreshold:number, minAttemptsRequired:number, minUniqueRequired:number, breadthMinRequired?:number|null}} params.requirements
 * @param {number} [params.breadthCount]
 * @returns {number} 0-1, 1 meaning every applicable gate is already satisfied
 */
export function computeMasteryCloseness({ totalAttempts, uniqueProblems, masteryRatio, requirements, breadthCount }) {
  const progressFraction = (value, required) => (required > 0 ? Math.min(1, value / required) : 1);

  const fractions = [
    progressFraction(totalAttempts, requirements.minAttemptsRequired),
    progressFraction(uniqueProblems, requirements.minUniqueRequired),
    progressFraction(masteryRatio, requirements.masteryThreshold),
  ];
  if (requirements.breadthMinRequired != null) {
    fractions.push(progressFraction(breadthCount ?? 0, requirements.breadthMinRequired));
  }

  return fractions.reduce((sum, f) => sum + f, 0) / fractions.length;
}
