/**
 * Tests for tagMasteryGateHelpers.js
 *
 * evaluateMasteryGates is already exercised indirectly through tag_mastery.js's
 * own tests; this file is scoped to computeMasteryCloseness (new, used by
 * cellSelection.js's mastery-closeness ranking tiebreak -- see
 * docs/traversal-algorithm-spec.md §3).
 */
import { computeMasteryCloseness } from '../tagMasteryGateHelpers.js';

const requirements = {
  masteryThreshold: 0.8,
  minAttemptsRequired: 10,
  minUniqueRequired: 7,
  breadthMinRequired: 2,
};

describe('computeMasteryCloseness', () => {
  it('returns 0 for a never-attempted node', () => {
    const score = computeMasteryCloseness({
      totalAttempts: 0,
      uniqueProblems: 0,
      masteryRatio: 0,
      requirements,
      breadthCount: 0,
    });
    expect(score).toBe(0);
  });

  it('returns 1 once every applicable gate is at or past its bar', () => {
    const score = computeMasteryCloseness({
      totalAttempts: 10,
      uniqueProblems: 7,
      masteryRatio: 0.8,
      requirements,
      breadthCount: 2,
    });
    expect(score).toBe(1);
  });

  it('caps a gate at 1 even when the value exceeds the requirement', () => {
    const atBar = computeMasteryCloseness({
      totalAttempts: 10,
      uniqueProblems: 7,
      masteryRatio: 0.8,
      requirements,
      breadthCount: 2,
    });
    const overBar = computeMasteryCloseness({
      totalAttempts: 50,
      uniqueProblems: 30,
      masteryRatio: 1,
      requirements,
      breadthCount: 10,
    });
    expect(overBar).toBe(atBar);
    expect(overBar).toBe(1);
  });

  it('averages partial progress across all 4 applicable gates', () => {
    // volume 5/10=0.5, unique 0/7=0, accuracy 0.4/0.8=0.5, breadth 1/2=0.5
    const score = computeMasteryCloseness({
      totalAttempts: 5,
      uniqueProblems: 0,
      masteryRatio: 0.4,
      requirements,
      breadthCount: 1,
    });
    expect(score).toBeCloseTo((0.5 + 0 + 0.5 + 0.5) / 4, 5);
  });

  it('skips the breadth gate entirely when breadthMinRequired is null', () => {
    const reqNoBreadth = { ...requirements, breadthMinRequired: null };
    // volume 5/10=0.5, unique 7/7=1 (capped), accuracy 0.4/0.8=0.5 -> avg of 3, not 4
    const score = computeMasteryCloseness({
      totalAttempts: 5,
      uniqueProblems: 7,
      masteryRatio: 0.4,
      requirements: reqNoBreadth,
      breadthCount: 0,
    });
    expect(score).toBeCloseTo((0.5 + 1 + 0.5) / 3, 5);
  });

  it('treats a zero-valued requirement as already-satisfied (fraction 1) rather than dividing by zero', () => {
    const reqZeroUnique = { ...requirements, minUniqueRequired: 0 };
    const score = computeMasteryCloseness({
      totalAttempts: 0,
      uniqueProblems: 0,
      masteryRatio: 0,
      requirements: reqZeroUnique,
      breadthCount: 0,
    });
    // volume 0, unique 1 (0-required treated as satisfied), accuracy 0, breadth 0 -> avg of 4
    expect(score).toBeCloseTo((0 + 1 + 0 + 0) / 4, 5);
  });
});
