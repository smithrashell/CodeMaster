/**
 * Tests for IndividualSessionData.js
 * Covers: getNewVsReviewProblemsPerSession
 *
 * Regression coverage: the real session-assembly pipeline
 * (problemServiceSession.js) never produces the old "review_problem" type
 * getNewVsReviewProblemsPerSession used to check for -- only new_problem,
 * triggered_review, learning_review, and passive_mastered_review. The old
 * check silently miscounted every real review problem as neither new nor
 * review. Fixed rule: new_problem -> new; any other truthy type -> review.
 *
 * DataAdapterHelpers' cache key is derived from string LENGTHS (session.date
 * length + attempts-count digit count + index digit count), not values --
 * same-shaped sessions across test cases collide on one cache entry
 * regardless of actual content. Mocked out here so every call is a real,
 * fresh computation.
 */
jest.mock('../DataAdapterHelpers.js', () => ({
  createCacheKey: jest.fn(() => null),
  getCachedResult: jest.fn(() => null),
  setCachedResult: jest.fn(),
}));

import { getNewVsReviewProblemsPerSession } from '../IndividualSessionData.js';

function makeSession(date, problems) {
  return { id: date, date, problems };
}

describe('getNewVsReviewProblemsPerSession', () => {
  it('returns [] for a non-array input', () => {
    expect(getNewVsReviewProblemsPerSession(null)).toEqual([]);
    expect(getNewVsReviewProblemsPerSession(undefined)).toEqual([]);
  });

  it('counts new_problem as new', () => {
    const session = makeSession('2026-01-01', [
      { selectionReason: { type: 'new_problem' } },
    ]);

    const [result] = getNewVsReviewProblemsPerSession([session]);

    expect(result.newProblems).toBe(1);
    expect(result.reviewProblems).toBe(0);
  });

  it('counts triggered_review as review', () => {
    const session = makeSession('2026-01-02', [
      { selectionReason: { type: 'triggered_review' } },
    ]);

    const [result] = getNewVsReviewProblemsPerSession([session]);

    expect(result.newProblems).toBe(0);
    expect(result.reviewProblems).toBe(1);
  });

  it('counts learning_review as review', () => {
    const session = makeSession('2026-01-03', [
      { selectionReason: { type: 'learning_review' } },
    ]);

    const [result] = getNewVsReviewProblemsPerSession([session]);

    expect(result.newProblems).toBe(0);
    expect(result.reviewProblems).toBe(1);
  });

  it('counts passive_mastered_review as review', () => {
    const session = makeSession('2026-01-04', [
      { selectionReason: { type: 'passive_mastered_review' } },
    ]);

    const [result] = getNewVsReviewProblemsPerSession([session]);

    expect(result.newProblems).toBe(0);
    expect(result.reviewProblems).toBe(1);
  });

  it('counts a historical old-vocabulary type (e.g. review_problem) as review, not a silent drop', () => {
    const session = makeSession('2026-01-05', [
      { selectionReason: { type: 'review_problem' } },
    ]);

    const [result] = getNewVsReviewProblemsPerSession([session]);

    expect(result.newProblems).toBe(0);
    expect(result.reviewProblems).toBe(1);
  });

  it('counts neither new nor review when selectionReason is missing entirely', () => {
    const session = makeSession('2026-01-06', [{}]);

    const [result] = getNewVsReviewProblemsPerSession([session]);

    expect(result.newProblems).toBe(0);
    expect(result.reviewProblems).toBe(0);
  });

  it('tallies a mixed session correctly', () => {
    const session = makeSession('2026-01-07', [
      { selectionReason: { type: 'new_problem' } },
      { selectionReason: { type: 'new_problem' } },
      { selectionReason: { type: 'triggered_review' } },
      { selectionReason: { type: 'learning_review' } },
      { selectionReason: { type: 'passive_mastered_review' } },
    ]);

    const [result] = getNewVsReviewProblemsPerSession([session]);

    expect(result.newProblems).toBe(2);
    expect(result.reviewProblems).toBe(3);
  });

  it('skips sessions with no problems or a future date', () => {
    const future = new Date();
    future.setDate(future.getDate() + 30);

    const sessions = [
      makeSession('2026-01-08', []),
      { id: 'no-problems', date: '2026-01-09' },
      makeSession(future.toISOString(), [{ selectionReason: { type: 'new_problem' } }]),
    ];

    expect(getNewVsReviewProblemsPerSession(sessions)).toEqual([]);
  });
});
