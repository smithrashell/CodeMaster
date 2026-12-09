/**
 * Helper functions for recalibrationService.js
 *
 * Extracted to reduce function complexity
 */

/**
 * Classify topics into retained vs forgotten based on accuracy threshold
 */
export function classifyTopics(topicPerformance, threshold = 0.7) {
  const topicsRetained = [];
  const topicsForgotten = [];

  topicPerformance.forEach((perf, tag) => {
    const accuracy = perf.correct / perf.total;
    const accuracyPercent = Math.round(accuracy * 100);

    if (accuracy >= threshold) {
      topicsRetained.push({ tag, accuracy: accuracyPercent });
    } else {
      topicsForgotten.push({ tag, accuracy: accuracyPercent });
    }
  });

  return { topicsRetained, topicsForgotten };
}

/**
 * Create diagnostic summary message based on accuracy
 */
export function createDiagnosticSummary(overallAccuracy, totalAttempts, topicsRetained, topicsForgotten, problemsRecalibrated) {
  const accuracyPercent = Math.round(overallAccuracy * 100);

  const message = overallAccuracy >= 0.7
    ? "Great retention! Your knowledge held up well."
    : overallAccuracy >= 0.4
    ? "Some topics need refreshing, but you're on the right track."
    : "Significant decay detected. Don't worry - we've adjusted your learning path.";

  return {
    totalProblems: totalAttempts,
    accuracy: accuracyPercent,
    topicsRetained,
    topicsForgotten,
    problemsRecalibrated,
    message
  };
}
