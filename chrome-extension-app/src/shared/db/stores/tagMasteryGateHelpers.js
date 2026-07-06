/**
 * Shared mastery gate evaluation, used by both the incremental (per-attempt)
 * and full-recompute mastery calculation paths in tag_mastery.js so they
 * cannot drift out of sync with each other.
 *
 * Demotion hysteresis: once mastered, a record only comes off "mastered"
 * if volume or unique-problem coverage regress, or if accuracy falls more
 * than 10 points below threshold. The ladder gate is an initial
 * qualification only — pattern ladders regenerate periodically and
 * resetting mastery every time would be spurious — so it is excluded from
 * demotion criteria.
 * @param {Object} params
 * @param {number} params.totalAttempts
 * @param {number} params.uniqueProblems
 * @param {number} params.masteryRatio - Windowed (or cumulative) success ratio
 * @param {{attempted:number, total:number, percentage:number}} params.ladderCoverage
 * @param {{masteryThreshold:number, minAttemptsRequired:number, minUniqueRequired:number, minLadderCoverage:number}} params.requirements
 * @param {boolean} params.wasAlreadyMastered
 * @returns {{mastered:boolean, volumeOK:boolean, uniqueOK:boolean, accuracyOK:boolean, ladderOK:boolean, allGatesPass:boolean}}
 */
export function evaluateMasteryGates({
  totalAttempts,
  uniqueProblems,
  masteryRatio,
  ladderCoverage,
  requirements,
  wasAlreadyMastered
}) {
  const volumeOK = totalAttempts >= requirements.minAttemptsRequired;
  const uniqueOK = uniqueProblems >= requirements.minUniqueRequired;
  const accuracyOK = masteryRatio >= requirements.masteryThreshold;
  const ladderCompleted = ladderCoverage.total > 0 && uniqueProblems >= ladderCoverage.total;
  const ladderOK = ladderCoverage.percentage >= requirements.minLadderCoverage || ladderCompleted;
  const allGatesPass = volumeOK && uniqueOK && accuracyOK && ladderOK;

  let mastered;
  if (wasAlreadyMastered && !allGatesPass) {
    const nonAccuracyGatesPass = volumeOK && uniqueOK;
    if (nonAccuracyGatesPass) {
      const demotionThreshold = Math.round((requirements.masteryThreshold - 0.10) * 100) / 100;
      mastered = masteryRatio >= demotionThreshold;
    } else {
      mastered = false;
    }
  } else {
    mastered = allGatesPass;
  }

  return { mastered, volumeOK, uniqueOK, accuracyOK, ladderOK, allGatesPass };
}
