/**
 * Full Interview is locked unless readiness explicitly says otherwise, so a
 * readiness check that is still loading, timed out or errored never opens it.
 */

import { isFullInterviewLocked } from '../useInterviewReadiness.js';

describe('isFullInterviewLocked', () => {
  it('is unlocked only on an explicit fullInterviewUnlocked: true', () => {
    expect(isFullInterviewLocked({ fullInterviewUnlocked: true })).toBe(false);
  });

  it('is locked when readiness says so', () => {
    expect(isFullInterviewLocked({ fullInterviewUnlocked: false, reasoning: 'Need 70%+ accuracy' })).toBe(true);
  });

  it('is locked while readiness is missing, loading or malformed', () => {
    expect(isFullInterviewLocked(undefined)).toBe(true);
    expect(isFullInterviewLocked(null)).toBe(true);
    expect(isFullInterviewLocked({})).toBe(true);
    expect(isFullInterviewLocked({ fullInterviewUnlocked: 'yes' })).toBe(true);
  });
});
