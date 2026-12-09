/**
 * Tests for leitnerHelpers: time scoring (an input to the FSRS grade) and the
 * attempt_stats / obsolete-field helpers.
 */

import {
  calculateTimePerformanceScore,
  updateProblemStats,
  stripObsoleteProblemFields,
  OBSOLETE_PROBLEM_FIELDS,
  BOX_INTERVALS
} from "../leitnerHelpers.js";

describe("calculateTimePerformanceScore", () => {
  it("should return neutral 1.0 when attemptData is null", () => {
    const { timePerformanceScore, exceededTimeLimit } = calculateTimePerformanceScore(null);

    expect(timePerformanceScore).toBe(1.0);
    expect(exceededTimeLimit).toBe(false);
  });

  // TIME_LIMITS_BY_DIFFICULTY: { 1: 15min, 2: 25min, 3: 40min }
  // difficulty 2 → 25min → 1500s recommended

  it("should return 1.2 (excellent) when time_spent is within recommended limit", () => {
    const attemptData = { difficulty: 2, time_spent: 1000 }; // 1000s < 1500s

    const { timePerformanceScore } = calculateTimePerformanceScore(attemptData);

    expect(timePerformanceScore).toBe(1.2);
  });

  it("should return 1.0 (good) when time_spent is within 1.5x recommended limit", () => {
    const attemptData = { difficulty: 2, time_spent: 2000 }; // 2000s < 2250s (1500 * 1.5)

    const { timePerformanceScore } = calculateTimePerformanceScore(attemptData);

    expect(timePerformanceScore).toBe(1.0);
  });

  it("should return 0.8 (slow) when time_spent is within 2x recommended limit", () => {
    const attemptData = { difficulty: 2, time_spent: 2500 }; // 2500s < 3000s (1500 * 2)

    const { timePerformanceScore } = calculateTimePerformanceScore(attemptData);

    expect(timePerformanceScore).toBe(0.8);
  });

  it("should return 0.6 and exceededTimeLimit when time_spent exceeds 2x recommended", () => {
    const attemptData = { difficulty: 2, time_spent: 3500 }; // 3500s > 3000s

    const { timePerformanceScore, exceededTimeLimit } = calculateTimePerformanceScore(attemptData);

    expect(timePerformanceScore).toBe(0.6);
    expect(exceededTimeLimit).toBe(true);
  });

  it("should apply 0.9 penalty when user_intent is 'stuck'", () => {
    const attemptData = { difficulty: 2, time_spent: 1000, user_intent: "stuck" };

    const { timePerformanceScore } = calculateTimePerformanceScore(attemptData);

    expect(timePerformanceScore).toBeCloseTo(1.2 * 0.9);
  });

  it("should apply 1.1 bonus when user_intent is 'solving' and time exceeded 2x limit", () => {
    // difficulty 2 → 1500s recommended, 3500s > 3000s (2x) → exceededTimeLimit=true, base=0.6
    const attemptData = { difficulty: 2, time_spent: 3500, user_intent: "solving" };

    const { timePerformanceScore, exceededTimeLimit } = calculateTimePerformanceScore(attemptData);

    expect(exceededTimeLimit).toBe(true);
    expect(timePerformanceScore).toBeCloseTo(0.6 * 1.1);
  });

  it("should NOT apply persistence bonus when user_intent is 'solving' but time is within limit", () => {
    // Within recommended time → exceededTimeLimit=false, so no bonus
    const attemptData = { difficulty: 2, time_spent: 1000, user_intent: "solving" };

    const { timePerformanceScore, exceededTimeLimit } = calculateTimePerformanceScore(attemptData);

    expect(exceededTimeLimit).toBe(false);
    expect(timePerformanceScore).toBe(1.2); // No 1.1 bonus applied
  });

  it("should default to 25min recommended time when difficulty is unknown", () => {
    const attemptData = { difficulty: 99, time_spent: 1000 }; // unknown difficulty → 25min → 1500s

    const { timePerformanceScore } = calculateTimePerformanceScore(attemptData);

    expect(timePerformanceScore).toBe(1.2); // 1000s < 1500s → excellent
  });
});

describe("updateProblemStats", () => {
  it("counts successes and failures in attempt_stats", () => {
    const problem = { attempt_stats: { total_attempts: 2, successful_attempts: 1, unsuccessful_attempts: 1 } };

    updateProblemStats(problem, { success: true });
    updateProblemStats(problem, { success: false });

    expect(problem.attempt_stats).toEqual({ total_attempts: 4, successful_attempts: 2, unsuccessful_attempts: 2 });
  });

  it("creates attempt_stats when the record has none and ignores a missing attempt", () => {
    const problem = {};
    updateProblemStats(problem, null);
    expect(problem.attempt_stats).toBeUndefined();

    updateProblemStats(problem, { success: true });
    expect(problem.attempt_stats).toEqual({ total_attempts: 1, successful_attempts: 1, unsuccessful_attempts: 0 });
  });

  it("does not accumulate perceived difficulty on the problem", () => {
    const problem = {};
    updateProblemStats(problem, { success: true, perceived_difficulty: 3 });
    expect(problem).not.toHaveProperty("perceived_difficulty");
  });
});

describe("stripObsoleteProblemFields", () => {
  it("removes every obsolete field and keeps the rest", () => {
    const problem = { problem_id: "p", stability: 5, box_level: 3 };
    OBSOLETE_PROBLEM_FIELDS.forEach((field) => { problem[field] = 1; });

    stripObsoleteProblemFields(problem);

    expect(problem).toEqual({ problem_id: "p", stability: 5, box_level: 3 });
  });
});

describe("BOX_INTERVALS", () => {
  it("is the tier table the derived box level is read from", () => {
    expect(BOX_INTERVALS).toEqual([1, 3, 7, 14, 30, 60, 90, 120]);
  });
});
