/**
 * dashboardInterviewAnalyticsHelpers — the interview analytics view, and the
 * `{ metrics, analytics }` slice InterviewService feeds back into adaptive
 * learning.
 *
 * Every fixture here uses the REAL store field names (session_type, id, date,
 * session_id, success, time_spent). The previous implementation read camelCase
 * equivalents that no store writes, so it reported "no interview sessions" for
 * everyone; several tests below exist specifically to pin that down.
 */

jest.mock('../../../../shared/utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../../../shared/db/stores/sessions.js', () => ({
  getAllSessions: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../../shared/db/stores/attempts.js', () => ({
  getAllAttempts: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../../shared/db/stores/sessionAnalytics.js', () => ({
  getRecentSessionAnalytics: jest.fn().mockResolvedValue([]),
}));

import {
  getEmptyInterviewAnalytics,
  calculateSessionMetrics,
  generateProgressTrend,
  calculateTransferMetrics,
  aggregateInterviewMetrics,
  generateRecommendations,
  getInterviewAnalyticsData,
} from '../dashboardInterviewAnalyticsHelpers.js';

import { getAllSessions } from '../../../../shared/db/stores/sessions.js';
import { getAllAttempts } from '../../../../shared/db/stores/attempts.js';
import { getRecentSessionAnalytics } from '../../../../shared/db/stores/sessionAnalytics.js';

const session = (id, sessionType, { date = '2026-01-01', problems = 2 } = {}) => ({
  id, session_type: sessionType, date, problems: new Array(problems).fill({}),
});

const attempt = (sessionId, { success = true, seconds = 600 } = {}) => ({
  session_id: sessionId, success, time_spent: seconds,
});

const analysis = (sessionId, { trs = 0.7, transferAccuracy = 0.6, speedDelta = 0.1, hintPressure = 0.3, nodes = [] } = {}) => ({
  session_id: sessionId,
  interview_analysis: {
    mode: 'full-interview',
    transferReadinessScore: trs,
    overallMetrics: { transferAccuracy, speedDelta, hintPressure, approachLatency: 60000 },
    nodePerformance: nodes,
  },
});

describe('calculateSessionMetrics', () => {
  it('joins attempts on session_id and scores them on the success column', () => {
    const metrics = calculateSessionMetrics(
      [session('s1', 'full-interview')],
      [attempt('s1', { success: true }), attempt('s1', { success: false })]
    );

    expect(metrics.totalProblemsAttempted).toBe(2);
    expect(metrics.accuracy).toBe(50);
    expect(metrics.interviewModeBreakdown['full-interview']).toBe(1);
  });

  it('averages time from the seconds column the store writes', () => {
    const metrics = calculateSessionMetrics(
      [session('s1', 'interview-like')],
      [attempt('s1', { seconds: 300 }), attempt('s1', { seconds: 900 })]
    );

    expect(metrics.averageTimePerProblem).toBe(600);
  });

  it('reports completion separately from accuracy', () => {
    // These used to be incremented on the same condition and were therefore
    // always equal. Completion is served problems that were attempted at all.
    const metrics = calculateSessionMetrics(
      [session('s1', 'full-interview', { problems: 4 })],
      [attempt('s1', { success: false }), attempt('s1', { success: false })]
    );

    expect(metrics.accuracy).toBe(0);
    expect(metrics.completionRate).toBe(50);
  });

  it('handles a session with no attempts', () => {
    const metrics = calculateSessionMetrics([session('s1', 'full-interview')], []);
    expect(metrics.accuracy).toBe(0);
    expect(metrics.completionRate).toBe(0);
  });
});

describe('generateProgressTrend', () => {
  it('orders oldest-first and carries the measured transfer score', () => {
    const trend = generateProgressTrend(
      [session('s1', 'full-interview', { date: '2026-01-01' }), session('s2', 'full-interview', { date: '2026-02-01' })],
      [attempt('s1'), attempt('s2', { success: false })],
      new Map([['s1', analysis('s1', { trs: 0.4 })], ['s2', analysis('s2', { trs: 0.8 })]])
    );

    expect(trend.map((t) => t.sessionId)).toEqual(['s1', 's2']);
    expect(trend[0].transferReadiness).toBe(0.4);
    expect(trend[1].transferReadiness).toBe(0.8);
  });

  it('leaves transferReadiness null for a session with no stored analysis', () => {
    const trend = generateProgressTrend([session('s1', 'full-interview')], [attempt('s1')]);
    expect(trend[0].transferReadiness).toBeNull();
  });

  it('caps at ten sessions', () => {
    const sessions = Array.from({ length: 15 }, (_, i) => session(`s${i}`, 'full-interview', { date: `2026-01-${i + 1}` }));
    expect(generateProgressTrend(sessions, [])).toHaveLength(10);
  });

  it('tolerates bad input', () => {
    expect(generateProgressTrend(null, null)).toEqual([]);
  });
});

describe('calculateTransferMetrics', () => {
  it('compares interview accuracy against standard-session accuracy', () => {
    const result = calculateTransferMetrics(
      [session('s1', 'full-interview'), session('s2', 'standard'), session('s3', undefined)],
      [attempt('s2', { success: true }), attempt('s2', { success: false })],
      50,
      []
    );

    // Standard accuracy is 50%, interview accuracy passed in as 50%.
    expect(result.standardToInterview).toBe(1);
  });

  it('returns 0 when there is no standard baseline to compare against', () => {
    expect(calculateTransferMetrics([session('s1', 'full-interview')], [], 80, []).standardToInterview).toBe(0);
  });
});

describe('aggregateInterviewMetrics', () => {
  it('returns null when no session carries an analysis', () => {
    expect(aggregateInterviewMetrics([])).toBeNull();
    expect(aggregateInterviewMetrics([{ session_id: 's1' }])).toBeNull();
  });

  it('means the overall metrics across sessions', () => {
    const metrics = aggregateInterviewMetrics([
      analysis('s1', { transferAccuracy: 0.4, speedDelta: 0.0, hintPressure: 0.2, trs: 0.5 }),
      analysis('s2', { transferAccuracy: 0.8, speedDelta: 0.4, hintPressure: 0.6, trs: 0.9 }),
    ]);

    expect(metrics.transferAccuracy).toBeCloseTo(0.6);
    expect(metrics.avgSpeedDelta).toBeCloseTo(0.2);
    expect(metrics.avgHintPressure).toBeCloseTo(0.4);
    expect(metrics.avgTransferReadiness).toBeCloseTo(0.7);
  });

  it('merges node performance attempt-weighted, weakest first', () => {
    const metrics = aggregateInterviewMetrics([
      analysis('s1', { nodes: [{ node: 'array', node_type: 'ds', attempts: 1, transferAccuracy: 0.0 }] }),
      analysis('s2', { nodes: [{ node: 'array', node_type: 'ds', attempts: 3, transferAccuracy: 1.0 }] }),
    ]);

    // One weak attempt should not outweigh three strong ones.
    expect(metrics.nodePerformance[0].node).toBe('array');
    expect(metrics.nodePerformance[0].attempts).toBe(4);
    expect(metrics.nodePerformance[0].transferAccuracy).toBeCloseTo(0.75);
  });

  it('sorts the weakest node first so it can drive the redirect', () => {
    const metrics = aggregateInterviewMetrics([
      analysis('s1', {
        nodes: [
          { node: 'array', attempts: 4, transferAccuracy: 0.9 },
          { node: 'backtracking', attempts: 4, transferAccuracy: 0.2 },
        ],
      }),
    ]);

    expect(metrics.nodePerformance[0].node).toBe('backtracking');
  });
});

describe('generateRecommendations', () => {
  it('reads the time threshold in seconds, matching the stored column', () => {
    // 30 minutes. The old check compared against 1800 as if it were minutes,
    // which no realistic session could ever exceed.
    expect(generateRecommendations(80, 30 * 60, 1).some((r) => r.includes('time management'))).toBe(true);
    expect(generateRecommendations(80, 10 * 60, 1).some((r) => r.includes('time management'))).toBe(false);
  });

  it('names the weakest node when it is genuinely weak', () => {
    const recs = generateRecommendations(80, 600, 1, {
      nodePerformance: [{ node: 'backtracking', attempts: 4, transferAccuracy: 0.25 }],
    });

    expect(recs.some((r) => r.includes('backtracking') && r.includes('4 attempts'))).toBe(true);
  });

  it('stays quiet about nodes that are doing fine', () => {
    const recs = generateRecommendations(80, 600, 1, {
      nodePerformance: [{ node: 'array', attempts: 4, transferAccuracy: 0.9 }],
    });

    expect(recs.some((r) => r.includes('array'))).toBe(false);
  });

  it('always returns at least one recommendation', () => {
    expect(generateRecommendations(0, 0, 0).length).toBeGreaterThan(0);
  });
});

describe('getInterviewAnalyticsData', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getAllAttempts.mockResolvedValue([]);
    getRecentSessionAnalytics.mockResolvedValue([]);
  });

  it('returns the empty state without scanning attempts when nothing is an interview', async () => {
    getAllSessions.mockResolvedValue([session('s1', 'standard')]);

    const result = await getInterviewAnalyticsData();

    expect(result.totalInterviewSessions).toBe(0);
    expect(result.metrics).toBeNull();
    expect(result.analytics).toEqual([]);
    expect(getAllAttempts).not.toHaveBeenCalled();
  });

  it('finds interview sessions by session_type, the field the store writes', async () => {
    getAllSessions.mockResolvedValue([
      session('s1', 'full-interview'),
      session('s2', 'interview-like'),
      session('s3', 'standard'),
    ]);
    getAllAttempts.mockResolvedValue([attempt('s1'), attempt('s2')]);

    const result = await getInterviewAnalyticsData();

    expect(result.totalInterviewSessions).toBe(2);
    expect(result.interviewModeBreakdown).toEqual({ 'interview-like': 1, 'full-interview': 1 });
  });

  it('limits the per-session analyses to options.dateRange.start', async () => {
    getAllSessions.mockResolvedValue([session('s1', 'full-interview'), session('s2', 'full-interview')]);
    getAllAttempts.mockResolvedValue([attempt('s1'), attempt('s2')]);
    getRecentSessionAnalytics.mockResolvedValue([
      { ...analysis('s2'), completed_at: '2026-12-01T00:00:00.000Z' },
      { ...analysis('s1'), completed_at: '2026-01-01T00:00:00.000Z' },
    ]);

    const all = await getInterviewAnalyticsData();
    const recent = await getInterviewAnalyticsData({ dateRange: { start: '2026-11-01T00:00:00.000Z' } });

    expect(all.analytics).toHaveLength(2);
    expect(recent.analytics.map((a) => a.session_id)).toEqual(['s2']);
  });

  it('exposes the metrics/analytics slice adaptive learning destructures', async () => {
    getAllSessions.mockResolvedValue([session('s1', 'full-interview')]);
    getAllAttempts.mockResolvedValue([attempt('s1')]);
    getRecentSessionAnalytics.mockResolvedValue([
      analysis('s1', { nodes: [{ node: 'backtracking', attempts: 3, transferAccuracy: 0.2 }] }),
    ]);

    const result = await getInterviewAnalyticsData();

    expect(result.analytics).toHaveLength(1);
    expect(result.metrics.nodePerformance[0].node).toBe('backtracking');
    expect(result.recentSessions[0].transferReadiness).toBe(0.7);
  });

  it('reports minutes per problem from the seconds column', async () => {
    getAllSessions.mockResolvedValue([session('s1', 'full-interview')]);
    getAllAttempts.mockResolvedValue([attempt('s1', { seconds: 1500 })]);

    expect((await getInterviewAnalyticsData()).averagePerformance.timePerProblem).toBe(25);
  });

  it('leaves metrics null when interview sessions exist but none has been scored', async () => {
    getAllSessions.mockResolvedValue([session('s1', 'full-interview')]);
    getAllAttempts.mockResolvedValue([attempt('s1')]);

    const result = await getInterviewAnalyticsData();

    expect(result.totalInterviewSessions).toBe(1);
    expect(result.metrics).toBeNull();
  });
});

describe('getEmptyInterviewAnalytics', () => {
  it('carries the adaptive-learning keys so the insights path can short-circuit cleanly', () => {
    const empty = getEmptyInterviewAnalytics();
    expect(empty.metrics).toBeNull();
    expect(empty.analytics).toEqual([]);
    expect(empty.recommendations.length).toBeGreaterThan(0);
  });
});
