/**
 * interviewTransferMetrics — TRS and its per-node/per-cell breakdown.
 *
 * No mocks: every input is a plain attempt record, and the DS×Technique
 * classification is the real bundled data, so node attribution is exercised
 * through the same lookup mastery crediting uses.
 */

import {
  attemptHintsUsed,
  attemptSeconds,
  isTransferSuccess,
  calculateTransferAccuracy,
  calculateSpeedDelta,
  calculateHintPressure,
  calculateApproachLatency,
  calculateTransferReadinessScore,
  measureComponents,
  analyzeNodeInterviewPerformance,
  analyzeCellInterviewPerformance,
  identifyWeakInterviewNodes,
  generateInterviewFeedback,
  emptyInterviewMetrics,
  calculateTransferMetrics,
} from '../interviewTransferMetrics.js';

// hash table::none (chain: ["hash table"]) and hash table::sliding window
// (chain: ["hash table", "string"] x ["sliding window"]).
const TWO_SUM = 1;
const LONGEST_SUBSTRING = 3;

const attempt = (leetcodeId, { seconds = 600, success = true, hints = 0, planMs } = {}) => ({
  leetcode_id: leetcodeId,
  time_spent: seconds,
  success,
  interviewSignals: { hintsUsed: hints, ...(planMs === undefined ? {} : { timeToFirstPlanMs: planMs }) },
});

const baselines = (entries) => new Map(entries.map(([node, avgSeconds]) => [node, { attempts: 5, avgSeconds }]));

describe('attempt field readers', () => {
  it('reads hints from the interview signal, falling back to the attempt column', () => {
    expect(attemptHintsUsed({ interviewSignals: { hintsUsed: 2 } })).toBe(2);
    expect(attemptHintsUsed({ hints_used: 3 })).toBe(3);
    expect(attemptHintsUsed({})).toBe(0);
    expect(attemptHintsUsed(null)).toBe(0);
  });

  it('reads time_spent, the seconds column the attempts store actually writes', () => {
    expect(attemptSeconds({ time_spent: 420 })).toBe(420);
    expect(attemptSeconds({})).toBe(0);
  });
});

describe('isTransferSuccess', () => {
  it('counts a solve only when it was unaided', () => {
    expect(isTransferSuccess(attempt(TWO_SUM, { success: true, hints: 0 }))).toBe(true);
    expect(isTransferSuccess(attempt(TWO_SUM, { success: true, hints: 1 }))).toBe(false);
    expect(isTransferSuccess(attempt(TWO_SUM, { success: false, hints: 0 }))).toBe(false);
  });
});

describe('calculateTransferAccuracy', () => {
  it('is derived from success and hints, not from a stored transferAccuracy flag', () => {
    // The capture side used to hardcode interviewSignals.transferAccuracy to
    // null, so the old filter matched nothing and this always returned 0.
    const attempts = [
      attempt(TWO_SUM, { success: true, hints: 0 }),
      attempt(TWO_SUM, { success: true, hints: 2 }),
      attempt(TWO_SUM, { success: false, hints: 0 }),
      attempt(TWO_SUM, { success: true, hints: 0 }),
    ];

    expect(calculateTransferAccuracy(attempts)).toBe(0.5);
  });

  it('returns 0 for no scored attempts', () => {
    expect(calculateTransferAccuracy([])).toBe(0);
    expect(calculateTransferAccuracy([{ leetcode_id: TWO_SUM }])).toBe(0);
  });
});

describe('calculateSpeedDelta', () => {
  it('measures against the node baseline: positive is slower', () => {
    const delta = calculateSpeedDelta(
      [attempt(TWO_SUM, { seconds: 1200 })],
      baselines([['hash table', 600]])
    );

    expect(delta).toBeCloseTo(1.0);
  });

  it('reports negative when faster than baseline', () => {
    const delta = calculateSpeedDelta(
      [attempt(TWO_SUM, { seconds: 300 })],
      baselines([['hash table', 600]])
    );

    expect(delta).toBeCloseTo(-0.5);
  });

  it('skips unmeasurable attempts rather than scoring them as on-pace', () => {
    // Scoring an attempt with no baseline as 0 would drag a genuinely slow
    // session back toward "normal".
    const delta = calculateSpeedDelta(
      [
        attempt(TWO_SUM, { seconds: 1200 }),
        attempt(99999999, { seconds: 1200 }),
      ],
      baselines([['hash table', 600]])
    );

    expect(delta).toBeCloseTo(1.0);
  });

  it('returns 0 when nothing is measurable', () => {
    expect(calculateSpeedDelta([attempt(TWO_SUM)], new Map())).toBe(0);
    expect(calculateSpeedDelta([], new Map())).toBe(0);
  });
});

describe('calculateHintPressure', () => {
  it('is hints per MINUTE, computed from session totals', () => {
    // 3 hints over 6 minutes.
    const attempts = [
      attempt(TWO_SUM, { seconds: 180, hints: 2 }),
      attempt(TWO_SUM, { seconds: 180, hints: 1 }),
    ];

    expect(calculateHintPressure(attempts)).toBeCloseTo(0.5);
  });

  it('does not let one very short attempt dominate, as a mean of rates would', () => {
    const attempts = [
      attempt(TWO_SUM, { seconds: 40, hints: 1 }),   // 1.5 hints/min alone
      attempt(TWO_SUM, { seconds: 2700, hints: 1 }), // 0.02 hints/min alone
    ];

    // Session total: 2 hints over ~45.7 minutes.
    const pressure = calculateHintPressure(attempts);
    expect(pressure).toBeCloseTo(2 / ((40 + 2700) / 60), 5);
    expect(pressure).toBeLessThan(0.1);
  });

  it('returns 0 with no recorded time', () => {
    expect(calculateHintPressure([{ interviewSignals: { hintsUsed: 5 } }])).toBe(0);
    expect(calculateHintPressure([])).toBe(0);
  });
});

describe('calculateApproachLatency', () => {
  it('averages the captured time-to-first-plan signal', () => {
    const attempts = [
      attempt(TWO_SUM, { planMs: 60000 }),
      attempt(TWO_SUM, { planMs: 120000 }),
    ];

    expect(calculateApproachLatency(attempts)).toBe(90000);
  });

  it('returns 0 when the signal is absent', () => {
    expect(calculateApproachLatency([attempt(TWO_SUM)])).toBe(0);
    expect(calculateApproachLatency([])).toBe(0);
  });
});

describe('calculateTransferReadinessScore', () => {
  it('weights TA 35%, speed 25%, hints 20%, approach 20%', () => {
    const score = calculateTransferReadinessScore({
      transferAccuracy: 0.8,
      speedDelta: 0.1,
      hintPressure: 0.2,
      approachLatency: 60000,
    });

    // 0.8*0.35 + 0.9*0.25 + 0.9*0.20 + 0.8*0.20
    expect(score).toBeCloseTo(0.845, 3);
  });

  it('returns 1.0 for perfect metrics', () => {
    expect(calculateTransferReadinessScore({
      transferAccuracy: 1, speedDelta: -0.5, hintPressure: 0, approachLatency: 0,
    })).toBeCloseTo(1.0);
  });

  it('floors at 0 rather than going negative on very poor metrics', () => {
    expect(calculateTransferReadinessScore({
      transferAccuracy: 0, speedDelta: 2, hintPressure: 5, approachLatency: 10 * 60000,
    })).toBe(0);
  });
});

describe('analyzeNodeInterviewPerformance', () => {
  it('attributes an attempt to every node in its solution chain', () => {
    const result = analyzeNodeInterviewPerformance([attempt(LONGEST_SUBSTRING)]);
    const nodes = result.map((entry) => entry.node);

    expect(nodes).toEqual(expect.arrayContaining(['hash table', 'string', 'sliding window']));
    result.forEach((entry) => expect(entry.attempts).toBe(1));
  });

  it('labels ds and technique nodes', () => {
    const result = analyzeNodeInterviewPerformance([attempt(LONGEST_SUBSTRING)]);

    expect(result.find((e) => e.node === 'hash table').node_type).toBe('ds');
    expect(result.find((e) => e.node === 'sliding window').node_type).toBe('technique');
  });

  it('separates accuracy from transfer accuracy', () => {
    const result = analyzeNodeInterviewPerformance([
      attempt(TWO_SUM, { success: true, hints: 0 }),
      attempt(TWO_SUM, { success: true, hints: 3 }),
    ]);
    const hashTable = result.find((e) => e.node === 'hash table');

    expect(hashTable.accuracy).toBe(1);
    expect(hashTable.transferAccuracy).toBe(0.5);
    expect(hashTable.hintsUsed).toBe(3);
  });

  it('sorts weakest-first so the first entry is the node to act on', () => {
    const result = analyzeNodeInterviewPerformance([
      attempt(LONGEST_SUBSTRING, { success: false }),
      attempt(TWO_SUM, { success: true }),
    ]);

    expect(result[0].transferAccuracy).toBeLessThanOrEqual(result[result.length - 1].transferAccuracy);
  });

  it('leaves speedDelta null when no baseline covers the chain', () => {
    const result = analyzeNodeInterviewPerformance([attempt(TWO_SUM)], new Map());
    expect(result[0].speedDelta).toBeNull();
  });

  it('returns an empty list for unclassified attempts', () => {
    expect(analyzeNodeInterviewPerformance([attempt(99999999)])).toEqual([]);
  });
});

describe('analyzeCellInterviewPerformance', () => {
  it('buckets by the problem cell', () => {
    const result = analyzeCellInterviewPerformance([
      attempt(TWO_SUM, { success: true }),
      attempt(LONGEST_SUBSTRING, { success: false }),
    ]);

    expect(result.map((e) => e.cell).sort()).toEqual(['hash table::none', 'hash table::sliding window']);
    expect(result.find((e) => e.cell === 'hash table::sliding window').transferAccuracy).toBe(0);
  });

  it('drops attempts with no creditable classification', () => {
    expect(analyzeCellInterviewPerformance([attempt(99999999)])).toEqual([]);
  });
});

describe('identifyWeakInterviewNodes', () => {
  it('returns node ids below the weak threshold, weakest first', () => {
    const weak = identifyWeakInterviewNodes([
      { node: 'array', attempts: 4, transferAccuracy: 0.8 },
      { node: 'dynamic programming', attempts: 3, transferAccuracy: 0.4 },
      { node: 'backtracking', attempts: 2, transferAccuracy: 0.1 },
    ]);

    expect(weak).toEqual(['backtracking', 'dynamic programming']);
  });

  it('caps at three so adaptive learning cannot be handed the whole graph', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      node: `n${i}`, attempts: 3, transferAccuracy: i / 100,
    }));

    expect(identifyWeakInterviewNodes(many)).toHaveLength(3);
  });

  it('ignores nodes with no attempts', () => {
    expect(identifyWeakInterviewNodes([{ node: 'array', attempts: 0, transferAccuracy: 0 }])).toEqual([]);
  });

  it('returns empty when everything is strong', () => {
    expect(identifyWeakInterviewNodes([{ node: 'array', attempts: 5, transferAccuracy: 0.9 }])).toEqual([]);
  });
});

describe('generateInterviewFeedback', () => {
  const excellent = { transferAccuracy: 0.9, speedDelta: -0.1, hintPressure: 0.1, approachLatency: 60000 };
  const poor = { transferAccuracy: 0.4, speedDelta: 0.5, hintPressure: 0.8, approachLatency: 4 * 60000 };

  it('reports strengths and clears the learner for full interviews', () => {
    const feedback = generateInterviewFeedback(excellent, 0.9);

    expect(feedback.strengths.length).toBe(4);
    expect(feedback.nextActions).toContain('Ready for Full Interview mode or real interviews');
  });

  it('names the specific weak nodes rather than only the aggregate', () => {
    const feedback = generateInterviewFeedback(poor, 0.3, [
      { node: 'backtracking', attempts: 3, transferAccuracy: 0.2 },
    ]);

    expect(feedback.improvements.some((s) => s.includes('backtracking'))).toBe(true);
    expect(feedback.nextActions).toContain('Focus on mastering fundamental patterns before interview practice');
  });

  it('quantifies the pace gap instead of stating it qualitatively', () => {
    const feedback = generateInterviewFeedback(poor, 0.3);
    expect(feedback.improvements.some((s) => s.includes('50% slower'))).toBe(true);
  });

  it('suggests continuing interview-like mode for mid-range scores', () => {
    const feedback = generateInterviewFeedback(
      { transferAccuracy: 0.7, speedDelta: 0.1, hintPressure: 0.3, approachLatency: 150000 }, 0.6
    );

    expect(feedback.nextActions).toContain('Continue Interview-Like mode to build confidence');
  });

  it('does not credit a zero approach latency as fast, since zero means "not captured"', () => {
    const feedback = generateInterviewFeedback({ ...excellent, approachLatency: 0 }, 0.9);
    expect(feedback.strengths).not.toContain('Quick problem approach identification');
  });
});

describe('calculateTransferMetrics', () => {
  it('returns the empty shape for no attempts', () => {
    expect(calculateTransferMetrics([])).toEqual(emptyInterviewMetrics());
  });

  it('produces a complete, JSON-persistable analysis', () => {
    const result = calculateTransferMetrics(
      [
        attempt(TWO_SUM, { seconds: 600, success: true, hints: 0, planMs: 60000 }),
        attempt(LONGEST_SUBSTRING, { seconds: 1800, success: false, hints: 2, planMs: 180000 }),
      ],
      baselines([['hash table', 600], ['string', 600], ['sliding window', 900]])
    );

    expect(result.overallMetrics.transferAccuracy).toBe(0.5);
    expect(result.overallMetrics.speedDelta).toBeGreaterThan(0);
    expect(result.overallMetrics.hintPressure).toBeGreaterThan(0);
    expect(result.transferReadinessScore).toBeGreaterThan(0);
    expect(result.interventionNeedScore).toBeCloseTo(1 - result.transferReadinessScore);
    expect(result.nodePerformance.length).toBeGreaterThan(0);
    expect(result.cellPerformance.length).toBe(2);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
});

describe('measureComponents', () => {
  const base = baselines([['hash table', 600], ['string', 600], ['sliding window', 900]]);

  it('marks every optional component measured when the data is there', () => {
    const attempts = [attempt(TWO_SUM, { seconds: 600, planMs: 60000 })];
    expect(measureComponents(attempts, base)).toEqual({ speed: true, hints: true, approach: true });
  });

  it('marks speed unmeasured when no attempt has a baseline to compare against', () => {
    const attempts = [attempt(TWO_SUM, { seconds: 600, planMs: 60000 })];
    expect(measureComponents(attempts, new Map()).speed).toBe(false);
  });

  it('marks approach unmeasured when no plan time was recorded', () => {
    const attempts = [attempt(TWO_SUM, { seconds: 600 })];
    expect(measureComponents(attempts, base).approach).toBe(false);
  });

  it('marks hints unmeasured for a mode that allows none, whatever the data says', () => {
    const attempts = [attempt(TWO_SUM, { seconds: 600, planMs: 60000 })];
    expect(measureComponents(attempts, base, { hintsAllowed: false }).hints).toBe(false);
  });

  it('marks hints unmeasured when no time was recorded', () => {
    expect(measureComponents([attempt(TWO_SUM, { seconds: 0 })], base).hints).toBe(false);
  });
});

describe('calculateTransferReadinessScore with unmeasured components', () => {
  const failedEverything = { transferAccuracy: 0, speedDelta: 0, hintPressure: 0, approachLatency: 0 };

  it('is unchanged when every component is measured (default)', () => {
    const metrics = { transferAccuracy: 0.5, speedDelta: 0.2, hintPressure: 0.4, approachLatency: 60000 };
    const explicit = calculateTransferReadinessScore(metrics, { speed: true, hints: true, approach: true });
    expect(calculateTransferReadinessScore(metrics)).toBeCloseTo(explicit);
    expect(explicit).toBeCloseTo(0.5 * 0.35 + 0.8 * 0.25 + 0.8 * 0.2 + (1 - 60000 / 300000) * 0.2);
  });

  it('used to hand 65% to a learner who failed every problem; now scores them 0', () => {
    const nothingMeasured = { speed: false, hints: false, approach: false };
    expect(calculateTransferReadinessScore(failedEverything, nothingMeasured)).toBe(0);
    // The old behavior, with the unmeasured zeros read as perfect:
    expect(calculateTransferReadinessScore(failedEverything)).toBeCloseTo(0.65);
  });

  it('is the transfer accuracy when it is the only thing measured', () => {
    const nothingMeasured = { speed: false, hints: false, approach: false };
    const score = calculateTransferReadinessScore({ ...failedEverything, transferAccuracy: 0.75 }, nothingMeasured);
    expect(score).toBeCloseTo(0.75);
  });

  it('renormalizes the remaining weights across what was measured', () => {
    const metrics = { transferAccuracy: 1, speedDelta: 1, hintPressure: 0, approachLatency: 0 };
    // speed measured (0 after a 100% slowdown), hints and approach not:
    // (1 * 0.35 + 0 * 0.25) / (0.35 + 0.25)
    const score = calculateTransferReadinessScore(metrics, { speed: true, hints: false, approach: false });
    expect(score).toBeCloseTo(0.35 / 0.6);
  });
});

describe('calculateTransferMetrics with unmeasured components', () => {
  it('scores a full interview where every problem failed as 0, not 0.65', () => {
    const attempts = [
      attempt(TWO_SUM, { seconds: 1500, success: false }),
      attempt(LONGEST_SUBSTRING, { seconds: 1500, success: false }),
    ];

    const result = calculateTransferMetrics(attempts, new Map(), { hintsAllowed: false });

    expect(result.measuredComponents).toEqual({ speed: false, hints: false, approach: false });
    expect(result.transferReadinessScore).toBe(0);
  });

  it('persists unmeasured components as null, which the dashboard averages skip', () => {
    const result = calculateTransferMetrics(
      [attempt(TWO_SUM, { seconds: 600, success: true })], new Map(), { hintsAllowed: false }
    );

    expect(result.overallMetrics.transferAccuracy).toBe(1);
    expect(result.overallMetrics.speedDelta).toBeNull();
    expect(result.overallMetrics.hintPressure).toBeNull();
    expect(result.overallMetrics.approachLatency).toBeNull();
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it('does not praise unmeasured pace or hint use in the feedback', () => {
    const result = calculateTransferMetrics(
      [attempt(TWO_SUM, { seconds: 600, success: true })], new Map(), { hintsAllowed: false }
    );

    expect(result.feedbackGenerated.strengths).not.toContain('Matched or beat your usual pace in interview conditions');
    expect(result.feedbackGenerated.strengths).not.toContain('Low dependency on hints during problem solving');
  });

  it('still scores hints in a mode that allows them', () => {
    const result = calculateTransferMetrics([attempt(TWO_SUM, { seconds: 600, success: true, hints: 1 })], new Map());
    expect(result.measuredComponents.hints).toBe(true);
    expect(result.overallMetrics.hintPressure).toBeGreaterThan(0);
  });
});
