/**
 * Session Adaptive Helpers
 * Extracted from sessions.js for better organization
 * Contains functions for adaptive session logic and onboarding
 */

import { getMostRecentAttempt } from "./attempts.js";
import SessionLimits from "../../utils/session/sessionLimits.js";
import logger from "../../utils/logging/logger.js";
import { MIN_NEW_PROBLEMS_PER_SESSION } from "../../utils/session/sessionConstants.js";

/**
 * Apply onboarding mode settings with safety constraints
 */
export function applyOnboardingSettings(settings, sessionState, allowedTags) {
  logger.info("Onboarding mode: Enforcing session parameters for optimal learning");

  const maxOnboardingSessionLength = SessionLimits.getMaxSessionLength(sessionState);

  const userSessionLength = settings.sessionLength;
  const normalizedUserLength = normalizeSessionLengthForCalculation(userSessionLength);
  let sessionLength = Math.min(normalizedUserLength, maxOnboardingSessionLength);
  let numberOfNewProblems = sessionLength;

  logger.info(`Session length calculation debug:`, {
    userSessionLength: userSessionLength,
    normalizedUserLength: normalizedUserLength,
    maxOnboardingSessionLength: maxOnboardingSessionLength,
    finalSessionLength: sessionLength,
    action: "respecting_user_preference_with_onboarding_cap"
  });

  logger.info(`Onboarding session length: ${sessionLength} problems (user preference ${userSessionLength}, max ${maxOnboardingSessionLength})`);

  const userMaxNewProblems = settings.numberofNewProblemsPerSession;
  const maxNewProblems = SessionLimits.getMaxNewProblems(sessionState);
  if (userMaxNewProblems && userMaxNewProblems !== 'auto' && userMaxNewProblems > 0) {
    numberOfNewProblems = Math.min(numberOfNewProblems, userMaxNewProblems, maxNewProblems);
    logger.info(`User new problems preference applied: ${userMaxNewProblems} → capped at ${numberOfNewProblems} for onboarding`);
  }

  logger.info(`Focus tags: [${allowedTags.join(', ')}]`);

  return { sessionLength, numberOfNewProblems };
}

/**
 * Apply post-onboarding adaptive logic with performance-based adjustments
 */
export async function applyPostOnboardingLogic({
  accuracy, newProblemAccuracy, efficiencyScore, settings, interviewInsights,
  allowedTags, focusTags, _sessionState, now, performanceTrend, consecutiveExcellentSessions
}) {
  let gapInDays = null;
  const lastAttempt = await getMostRecentAttempt();
  if (lastAttempt?.attempt_date) {
    const lastTime = new Date(lastAttempt.attempt_date);
    gapInDays = (now - lastTime) / (1000 * 60 * 60 * 24);
  }

  const baseLength = normalizeSessionLengthForCalculation(settings.sessionLength);
  const adaptiveSessionLength = computeSessionLength(accuracy, efficiencyScore, baseLength, performanceTrend, consecutiveExcellentSessions);

  let sessionLength = applySessionLengthPreference(adaptiveSessionLength, settings.sessionLength);

  sessionLength = applyInterviewInsightsToSessionLength(sessionLength, interviewInsights);

  if ((gapInDays !== null && gapInDays > 4) || accuracy < 0.5) {
    const originalLength = sessionLength;
    sessionLength = Math.min(sessionLength, 5);
    const gapText = gapInDays !== null ? `${gapInDays.toFixed(1)} days` : 'no gap data';
    logger.info(`Performance constraint applied: Session length capped from ${originalLength} to ${sessionLength} due to gap (${gapText}) or low accuracy (${(accuracy * 100).toFixed(1)}%)`);
  }

  let numberOfNewProblems = calculateNewProblems(accuracy, sessionLength, settings, interviewInsights, newProblemAccuracy);

  const tagResult = applyInterviewInsightsToTags(allowedTags, focusTags, interviewInsights, accuracy);

  return {
    sessionLength,
    numberOfNewProblems,
    allowedTags: tagResult.allowedTags,
    tag_index: tagResult.tag_index
  };
}

/**
 * Apply interview insights to session length
 */
export function applyInterviewInsightsToSessionLength(sessionLength, interviewInsights) {
  if (interviewInsights.hasInterviewData) {
    const recs = interviewInsights.recommendations;

    if (recs.sessionLengthAdjustment !== 0) {
      const originalLength = sessionLength;
      sessionLength = Math.max(3, Math.min(8, sessionLength + recs.sessionLengthAdjustment));
      logger.info(`Interview insight: Session length adjusted from ${originalLength} to ${sessionLength} (transfer accuracy: ${(interviewInsights.transferAccuracy * 100).toFixed(1)}%)`);
    }

    if (recs.difficultyAdjustment !== 0) {
      if (recs.difficultyAdjustment < 0) {
        logger.info(`Interview insight: Conservative difficulty due to poor transfer (${(interviewInsights.transferAccuracy * 100).toFixed(1)}% accuracy)`);
      } else if (recs.difficultyAdjustment > 0) {
        logger.info(`Interview insight: Aggressive difficulty due to strong transfer (${(interviewInsights.transferAccuracy * 100).toFixed(1)}% accuracy)`);
      }
    }
  }
  return sessionLength;
}

/**
 * Calculate new problems based on performance and apply guardrails.
 * Uses newProblemAccuracy (rolling avg from recent sessions) when available
 * as the primary signal, falling back to overall accuracy.
 */
export function calculateNewProblems(accuracy, sessionLength, settings, interviewInsights, newProblemAccuracy = null) {
  let numberOfNewProblems;

  const signal = newProblemAccuracy !== null ? newProblemAccuracy : accuracy;
  if (newProblemAccuracy !== null) {
    logger.info(`calculateNewProblems: using new-problem accuracy signal ${(signal * 100).toFixed(1)}% (overall: ${(accuracy * 100).toFixed(1)}%)`);
  }

  if (signal >= 0.85) {
    numberOfNewProblems = Math.min(5, Math.floor(sessionLength / 2));
  } else if (signal < 0.6) {
    numberOfNewProblems = 1;
  } else {
    numberOfNewProblems = Math.floor(sessionLength * 0.3);
  }

  const userMaxNewProblems = settings.numberofNewProblemsPerSession;
  if (userMaxNewProblems && userMaxNewProblems !== 'auto' && userMaxNewProblems > 0) {
    const originalNewProblems = numberOfNewProblems;
    numberOfNewProblems = Math.min(numberOfNewProblems, userMaxNewProblems);
    if (originalNewProblems !== numberOfNewProblems) {
      logger.info(`User guardrail applied: New problems capped from ${originalNewProblems} to ${numberOfNewProblems}`);
    }
  }

  if (interviewInsights.hasInterviewData && interviewInsights.recommendations.newProblemsAdjustment !== 0) {
    const originalNewProblems = numberOfNewProblems;
    numberOfNewProblems = Math.max(0, numberOfNewProblems + interviewInsights.recommendations.newProblemsAdjustment);
    logger.info(`Interview insight: New problems adjusted from ${originalNewProblems} to ${numberOfNewProblems} (transfer performance: ${(interviewInsights.transferAccuracy * 100).toFixed(1)}%)`);
  }

  // Applied last so no cap or adjustment above can zero it out.
  return Math.max(MIN_NEW_PROBLEMS_PER_SESSION, numberOfNewProblems);
}

/**
 * Apply interview insights to focus area selection.
 *
 * `allowedTags` here are DS/technique NODE ids (see sessions.js's
 * determineSessionParameters, whose fallback is "array"), which is why the
 * insights now supply `weakNodes` rather than the old `weakTags`: those were
 * flat LeetCode tag names, so the `includes` check below never matched and
 * the weak-area redirect silently did nothing every time it fired.
 */
export function applyInterviewInsightsToTags(allowedTags, focusTags, interviewInsights, accuracy) {
  let tagCount = allowedTags.length;

  if (interviewInsights.hasInterviewData) {
    const recs = interviewInsights.recommendations;
    const focusWeight = recs.focusNodesWeight;

    if (focusWeight < 1.0) {
      const weakNodes = recs.weakNodes || [];
      if (weakNodes.length > 0) {
        const weakNodesInFocus = allowedTags.filter(nodeId => weakNodes.includes(nodeId));
        if (weakNodesInFocus.length > 0) {
          const originalTags = [...allowedTags];
          allowedTags = weakNodesInFocus.slice(0, Math.max(2, Math.ceil(tagCount * focusWeight)));
          logger.info(`Interview insight: Focusing on weak nodes [${allowedTags.join(', ')}] (was [${originalTags.join(', ')}]) due to poor transfer`);
        }
      }
    } else if (focusWeight > 1.0) {
      const additionalTags = focusTags.filter(tag => !allowedTags.includes(tag));
      const tagsToAdd = Math.floor((focusWeight - 1.0) * tagCount);
      if (additionalTags.length > 0 && tagsToAdd > 0) {
        const originalTags = [...allowedTags];
        allowedTags = [...allowedTags, ...additionalTags.slice(0, tagsToAdd)];
        logger.info(`Interview insight: Expanding tags [${allowedTags.join(', ')}] (was [${originalTags.join(', ')}]) due to strong transfer`);
      }
    }

    tagCount = allowedTags.length;
  }

  const tagIndex = tagCount - 1;

  logger.info(
    `Tag exposure from coordination service: ${tagCount}/${focusTags.length} focus tags (coordinated: [${allowedTags.join(', ')}], accuracy: ${(accuracy * 100).toFixed(1)}%)`
  );

  return { allowedTags, tag_index: tagIndex };
}

/**
 * Compute adaptive session length based on performance
 */
export function computeSessionLength(accuracy, efficiencyScore, userPreferredLength = 4, performanceTrend = 'stable', consecutiveExcellentSessions = 0) {
  const accWeight = Math.min(Math.max(accuracy ?? 0.5, 0), 1);
  const effWeight = Math.min(Math.max(efficiencyScore ?? 0.5, 0), 1);

  const baseLength = Math.max(userPreferredLength || 4, 3);

  let lengthMultiplier = 1.0;

  if (accWeight >= 0.9) {
    lengthMultiplier = 1.25;
  } else if (accWeight >= 0.7) {
    lengthMultiplier = 1.0;
  } else if (accWeight < 0.5) {
    lengthMultiplier = 0.8;
  }

  if (performanceTrend === 'sustained_excellence') {
    const momentumBonus = Math.min(consecutiveExcellentSessions * 0.15, 0.6);
    lengthMultiplier += momentumBonus;
    logger.info(`Sustained excellence bonus: ${(momentumBonus * 100).toFixed(0)}% (${consecutiveExcellentSessions} consecutive excellent sessions)`);
  } else if (performanceTrend === 'improving') {
    lengthMultiplier += 0.1;
    logger.info(`Improvement momentum: +10% session length`);
  } else if (performanceTrend === 'struggling') {
    lengthMultiplier = Math.max(lengthMultiplier - 0.2, 0.6);
    logger.info(`Struggling support: Extra session length reduction`);
  } else if (performanceTrend === 'stable') {
    if (accWeight >= 0.8) {
      lengthMultiplier += 0.05;
      logger.info(`Stable strong performance: +5% session length (${(accWeight * 100).toFixed(1)}% accuracy)`);
    } else if (accWeight >= 0.6) {
      lengthMultiplier += 0.025;
      logger.info(`Stable performance: +2.5% session length for engagement (${(accWeight * 100).toFixed(1)}% accuracy)`);
    }
  }

  if (effWeight > 0.8 && accWeight > 0.8) {
    lengthMultiplier *= 1.1;
  }

  const maxLength = performanceTrend === 'sustained_excellence' ? 12 : 8;
  const adaptedLength = Math.round(baseLength * lengthMultiplier);
  const finalLength = Math.min(Math.max(adaptedLength, 3), maxLength);

  console.log(`SESSION LENGTH COMPUTATION:`, {
    accuracy: accWeight,
    performanceTrend,
    consecutiveExcellentSessions,
    baseLength,
    lengthMultiplier,
    adaptedLength,
    maxLength,
    finalLength
  });

  return finalLength;
}

/**
 * Normalizes session length setting to a numeric value for calculations
 */
export function normalizeSessionLengthForCalculation(userSetting, defaultBase = 4) {
  if (!userSetting || userSetting === 'auto' || userSetting <= 0) {
    return defaultBase;
  }

  const numeric = Number(userSetting);
  return isNaN(numeric) ? defaultBase : numeric;
}

/**
 * Calculate maximum number of Hard problems allowed in a session
 * based on user accuracy and session length.
 */
export function calculateMaxHardProblems(accuracy, sessionLength, isOnboarding) {
  if (isOnboarding) return 0;
  let ratio;
  if (accuracy < 0.5) ratio = 0.2;
  else if (accuracy < 0.75) ratio = 0.3;
  else ratio = 0.4;
  return Math.max(1, Math.floor(sessionLength * ratio));
}

/**
 * Apply user session length preference as a maximum cap
 * When user explicitly sets a session length, adaptive can go lower but never higher
 */
export function applySessionLengthPreference(adaptiveLength, userPreferredLength) {
  if (!userPreferredLength || userPreferredLength === 'auto' || userPreferredLength <= 0) {
    return adaptiveLength;
  }

  const adjustedLength = Math.min(adaptiveLength, userPreferredLength);

  if (adjustedLength !== adaptiveLength) {
    logger.info(`Session length capped: Adaptive ${adaptiveLength} → User max ${userPreferredLength} = ${adjustedLength}`);
  }

  return adjustedLength;
}
