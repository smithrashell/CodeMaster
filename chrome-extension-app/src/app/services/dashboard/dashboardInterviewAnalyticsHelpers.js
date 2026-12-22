/**
 * Helper functions for interview analytics data generation
 * Extracted from dashboardService.js to reduce file complexity
 *
 * Field names here are the stores' real snake_case ones (`session_type`,
 * `id`, `date`, `session_id`, `success`, `time_spent`), not camelCase.
 *
 * Transfer numbers are not inferred by comparing raw session accuracy:
 * interview sessions persist a real `interview_analysis` block into
 * session_analytics (sessionInterviewHelpers.js), scored per DS/technique node
 * against the learner's own non-interview baselines. This module reads that.
 */

import { roundToPrecision } from "../../../shared/utils/leitner/Utils.js";
import { getAllSessions } from "../../../shared/db/stores/sessions.js";
import { getAllAttempts } from "../../../shared/db/stores/attempts.js";
import { getRecentSessionAnalytics } from "../../../shared/db/stores/sessionAnalytics.js";
import logger from "../../../shared/utils/logging/logger.js";

const SECONDS_PER_MINUTE = 60;

/** Analytics records to scan for interview history. */
const ANALYTICS_SCAN_LIMIT = 200;

/**
 * Returns empty interview analytics data when no sessions exist
 */
export function getEmptyInterviewAnalytics() {
  return {
    totalInterviewSessions: 0,
    interviewModeBreakdown: {
      'interview-like': 0,
      'full-interview': 0
    },
    averagePerformance: {
      accuracy: 0,
      timePerProblem: 0,
      completionRate: 0
    },
    progressTrend: [],
    transferMetrics: {
      standardToInterview: 0,
      improvementRate: 0
    },
    recentSessions: [],
    recommendations: [
      "Start with Interview-Like mode to practice with limited hints",
      "Build confidence before moving to Full Interview mode"
    ],
    // Adaptive-learning view. InterviewService.getInterviewInsightsForAdaptiveLearning
    // destructures exactly these two keys; without them it can never see
    // interview data, which is how the insights path silently no-opped.
    analytics: [],
    metrics: null
  };
}

/** Attempts belonging to one session, keyed on the real `session_id` column. */
function attemptsForSession(allAttempts, sessionId) {
  return allAttempts.filter((attempt) => attempt.session_id === sessionId);
}

/** Accuracy over a set of attempts, using the boolean `success` column. */
function accuracyOf(attempts) {
  if (attempts.length === 0) return 0;
  return (attempts.filter((a) => a.success === true).length / attempts.length) * 100;
}

/**
 * Calculates session metrics from interview sessions and attempts
 */
export function calculateSessionMetrics(interviewSessions, allAttempts) {
  const interviewModeBreakdown = {};
  let totalTimeSpent = 0;
  let totalProblemsAttempted = 0;
  let totalProblemsCompleted = 0;

  interviewSessions.forEach(session => {
    const mode = session.session_type || 'interview-like';
    interviewModeBreakdown[mode] = (interviewModeBreakdown[mode] || 0) + 1;

    attemptsForSession(allAttempts, session.id).forEach(attempt => {
      totalProblemsAttempted++;
      if (attempt.success === true) totalProblemsCompleted++;
      totalTimeSpent += Number(attempt.time_spent) || 0;
    });
  });

  const accuracy = totalProblemsAttempted > 0 ? (totalProblemsCompleted / totalProblemsAttempted) * 100 : 0;
  const averageTimePerProblem = totalProblemsAttempted > 0 ? totalTimeSpent / totalProblemsAttempted : 0;

  return {
    interviewModeBreakdown,
    accuracy,
    averageTimePerProblem,
    // Completion rate and accuracy were computed from two counters that were
    // incremented on exactly the same condition, so they were always equal.
    // Completion is now what it says: attempts that finished, however they
    // went, out of the problems the session served.
    completionRate: completionRateFor(interviewSessions, allAttempts),
    totalProblemsAttempted,
    totalProblemsCompleted
  };
}

/** Share of served problems that were actually attempted, across the given sessions. */
function completionRateFor(interviewSessions, allAttempts) {
  let served = 0;
  let attempted = 0;
  for (const session of interviewSessions) {
    served += session.problems?.length || 0;
    attempted += attemptsForSession(allAttempts, session.id).length;
  }
  if (served === 0) return 0;
  return Math.min(100, (attempted / served) * 100);
}

/**
 * Generates progress trend data from recent interview sessions
 */
export function generateProgressTrend(interviewSessions, allAttempts, analyticsBySession = new Map()) {
  if (!Array.isArray(interviewSessions)) return [];
  if (!Array.isArray(allAttempts)) allAttempts = [];

  return interviewSessions
    .slice()
    .sort((a, b) => new Date(b.date) - new Date(a.date))
    .slice(0, 10)
    .map(session => {
      const sessionAttempts = attemptsForSession(allAttempts, session.id);
      const analysis = analyticsBySession.get(session.id)?.interview_analysis;

      return {
        sessionId: session.id,
        date: session.date,
        mode: session.session_type,
        accuracy: accuracyOf(sessionAttempts),
        // The measured transfer score for this session when it has one — the
        // trend a learner cares about is unaided solves under pressure, not
        // raw accuracy.
        transferReadiness: analysis?.transferReadinessScore ?? null,
        problemsAttempted: sessionAttempts.length,
        timeSpent: sessionAttempts.reduce((sum, a) => sum + (Number(a.time_spent) || 0), 0)
      };
    })
    .reverse();
}

/**
 * Calculates transfer metrics comparing interview vs standard performance
 */
export function calculateTransferMetrics(allSessions, allAttempts, accuracy, progressTrend) {
  const standardSessions = allSessions.filter(session =>
    !session.session_type || session.session_type === 'standard'
  );

  const standardSessionIds = new Set(standardSessions.map((s) => s.id));
  const standardAttempts = allAttempts.filter((a) => standardSessionIds.has(a.session_id));
  const standardAccuracy = accuracyOf(standardAttempts);

  const transferScore = standardAccuracy > 0 ? (accuracy / standardAccuracy) : 0;
  const improvementRate = progressTrend.length >= 2 ?
    Math.round(((progressTrend[progressTrend.length - 1].accuracy - progressTrend[0].accuracy) / progressTrend.length) * 10) / 10 : 0;

  return {
    standardToInterview: roundToPrecision(transferScore),
    improvementRate
  };
}

/**
 * Aggregates the per-session `interview_analysis` blocks into the rolling
 * signal adaptive learning consumes.
 *
 * Node performance is merged attempt-weighted across sessions, so a node seen
 * once in a weak session doesn't outrank one that has been consistently weak
 * across several.
 * @param {Array<Object>} interviewAnalytics - session_analytics records carrying interview_analysis
 * @returns {{transferAccuracy:number, avgSpeedDelta:number, avgHintPressure:number, avgTransferReadiness:number, nodePerformance:Array}|null}
 */
export function aggregateInterviewMetrics(interviewAnalytics = []) {
  const analyses = interviewAnalytics
    .map((record) => record?.interview_analysis)
    .filter(Boolean);
  if (analyses.length === 0) return null;

  const mean = (pick) => {
    const values = analyses.map(pick).filter((v) => typeof v === "number" && Number.isFinite(v));
    return values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
  };

  const byNode = new Map();
  for (const analysis of analyses) {
    for (const entry of analysis.nodePerformance || []) {
      if (!entry?.node) continue;
      if (!byNode.has(entry.node)) {
        byNode.set(entry.node, { node: entry.node, node_type: entry.node_type, attempts: 0, weightedTransfer: 0 });
      }
      const merged = byNode.get(entry.node);
      merged.attempts += entry.attempts || 0;
      merged.weightedTransfer += (entry.transferAccuracy || 0) * (entry.attempts || 0);
    }
  }

  const nodePerformance = [...byNode.values()]
    .map((entry) => ({
      node: entry.node,
      node_type: entry.node_type,
      attempts: entry.attempts,
      transferAccuracy: entry.attempts > 0 ? entry.weightedTransfer / entry.attempts : 0
    }))
    .sort((a, b) => a.transferAccuracy - b.transferAccuracy);

  return {
    transferAccuracy: mean((a) => a.overallMetrics?.transferAccuracy),
    avgSpeedDelta: mean((a) => a.overallMetrics?.speedDelta),
    avgHintPressure: mean((a) => a.overallMetrics?.hintPressure),
    avgTransferReadiness: mean((a) => a.transferReadinessScore),
    nodePerformance
  };
}

/**
 * Generates performance-based recommendations
 */
export function generateRecommendations(accuracy, averageTimePerProblem, transferScore, metrics = null) {
  const recommendations = [];
  if (accuracy < 50) {
    recommendations.push("Focus on Interview-Like mode to build confidence with reduced pressure");
  } else if (accuracy < 70) {
    recommendations.push("Good progress! Continue practicing in Interview-Like mode");
  } else {
    recommendations.push("Excellent performance! Ready to try Full Interview mode");
  }

  // time_spent is seconds; 25 minutes is the upper end of a real interview slot.
  if (averageTimePerProblem > 25 * SECONDS_PER_MINUTE) {
    recommendations.push("Work on time management - aim for 20-25 minutes per problem");
  }

  if (transferScore < 0.8) {
    recommendations.push("Practice more standard sessions to strengthen fundamentals");
  }

  const weakest = metrics?.nodePerformance?.[0];
  if (weakest && weakest.transferAccuracy < 0.6) {
    recommendations.push(
      `Weakest under pressure: ${weakest.node} (${Math.round(weakest.transferAccuracy * 100)}% unaided over ${weakest.attempts} attempts)`
    );
  }

  return recommendations;
}

/**
 * Get data specifically for the Interview Analytics page
 */
export async function getInterviewAnalyticsData(options = {}) {
  try {
    logger.info("🎯 Getting interview analytics data...");

    const allSessions = await getAllSessions();
    const interviewSessions = allSessions.filter(session =>
      session.session_type && session.session_type !== 'standard'
    );

    logger.info(`Found ${interviewSessions.length} interview sessions`);

    // Bail before touching attempts or analytics — a learner who has never run
    // an interview shouldn't pay for a full attempts scan to be told so.
    if (interviewSessions.length === 0) {
      return getEmptyInterviewAnalytics();
    }

    const [allAttempts, recentAnalytics] = await Promise.all([
      getAllAttempts(),
      getRecentSessionAnalytics(ANALYTICS_SCAN_LIMIT)
    ]);

    const analyticsBySession = new Map(recentAnalytics.map((record) => [record.session_id, record]));
    // options.dateRange.start (ISO string) limits the per-session transfer analyses
    // that feed `metrics`/`analytics`, so callers like the adaptive-learning insights
    // can ask for "the last 30 days" and not get every interview ever run.
    const rangeStartValue = options?.dateRange?.start ?? options?.dateRange?.startDate;
    const rangeStart = rangeStartValue ? new Date(rangeStartValue).getTime() : null;
    const inRange = (record) => rangeStart === null
      || new Date(record.completed_at).getTime() >= rangeStart;
    const interviewAnalytics = recentAnalytics.filter((record) => record.interview_analysis && inRange(record));

    const sessionMetrics = calculateSessionMetrics(interviewSessions, allAttempts);
    const progressTrend = generateProgressTrend(interviewSessions, allAttempts, analyticsBySession);
    const transferMetrics = calculateTransferMetrics(allSessions, allAttempts, sessionMetrics.accuracy, progressTrend);
    const metrics = aggregateInterviewMetrics(interviewAnalytics);
    const recommendations = generateRecommendations(
      sessionMetrics.accuracy, sessionMetrics.averageTimePerProblem, transferMetrics.standardToInterview, metrics
    );

    return {
      totalInterviewSessions: interviewSessions.length,
      interviewModeBreakdown: {
        'interview-like': sessionMetrics.interviewModeBreakdown['interview-like'] || 0,
        'full-interview': sessionMetrics.interviewModeBreakdown['full-interview'] || 0
      },
      averagePerformance: {
        accuracy: Math.round(sessionMetrics.accuracy * 10) / 10,
        timePerProblem: Math.round(sessionMetrics.averageTimePerProblem / SECONDS_PER_MINUTE),
        completionRate: Math.round(sessionMetrics.completionRate * 10) / 10
      },
      progressTrend,
      transferMetrics,
      recentSessions: interviewSessions
        .slice()
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .slice(0, 5)
        .map(session => {
          const sessionAttempts = attemptsForSession(allAttempts, session.id);
          return {
            sessionId: session.id,
            date: session.date,
            mode: session.session_type,
            problemsAttempted: sessionAttempts.length,
            accuracy: accuracyOf(sessionAttempts),
            transferReadiness: analyticsBySession.get(session.id)?.interview_analysis?.transferReadinessScore ?? null
          };
        }),
      recommendations,
      analytics: interviewAnalytics,
      metrics
    };

  } catch (error) {
    logger.error("Error in getInterviewAnalyticsData:", error);
    throw error;
  }
}
