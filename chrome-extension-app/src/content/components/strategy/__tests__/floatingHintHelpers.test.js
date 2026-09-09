/**
 * calculateInterviewRestrictions — the hint ladder's allowance for the current
 * session.
 *
 * Same contract as revealBudget's primer allowance, and the same rule: the mode
 * name decides what is permitted, interviewConfig only refines it. Full
 * interview is defined by allowing no hints, so it must never be possible for a
 * missing config to turn that into "unlimited".
 */

import { calculateInterviewRestrictions } from '../floatingHintHelpers.js';

describe('calculateInterviewRestrictions', () => {
  describe('standard practice', () => {
    it('is unlimited', () => {
      const restrictions = calculateInterviewRestrictions(null, 'standard', 12);

      expect(restrictions.hintsAllowed).toBe(true);
      expect(restrictions.hintsAvailable).toBe(true);
      expect(restrictions.maxHints).toBeNull();
    });

    it('treats a missing session type as standard', () => {
      expect(calculateInterviewRestrictions(null, null, 5).hintsAvailable).toBe(true);
    });
  });

  describe('interview-like', () => {
    const config = { hints: { max: 2 } };

    it('allows hints up to the configured max', () => {
      expect(calculateInterviewRestrictions(config, 'interview-like', 0).hintsAvailable).toBe(true);
      expect(calculateInterviewRestrictions(config, 'interview-like', 1).hintsAvailable).toBe(true);
      expect(calculateInterviewRestrictions(config, 'interview-like', 2).hintsAvailable).toBe(false);
    });

    it('reports the remainder without going negative', () => {
      expect(calculateInterviewRestrictions(config, 'interview-like', 0).hintsRemaining).toBe(2);
      expect(calculateInterviewRestrictions(config, 'interview-like', 9).hintsRemaining).toBe(0);
    });

    it('falls back to the mode allowance when the config is missing', () => {
      const restrictions = calculateInterviewRestrictions(null, 'interview-like', 0);

      expect(restrictions.maxHints).toBe(2);
      expect(restrictions.hintsAvailable).toBe(true);
    });
  });

  describe('full-interview', () => {
    it('allows no hints', () => {
      const restrictions = calculateInterviewRestrictions({ hints: { max: 0 } }, 'full-interview', 0);

      expect(restrictions.hintsAllowed).toBe(false);
      expect(restrictions.hintsAvailable).toBe(false);
    });

    // Regression: the guard bailed out on `!interviewConfig` and returned
    // { maxHints: null, hintsAvailable: true } — an UNLIMITED ladder in the one
    // mode defined by having none, whenever the config failed to reach the
    // client.
    it('allows no hints when the session config never reached the client', () => {
      const restrictions = calculateInterviewRestrictions(null, 'full-interview', 0);

      expect(restrictions.maxHints).toBe(0);
      expect(restrictions.hintsAllowed).toBe(false);
      expect(restrictions.hintsAvailable).toBe(false);
      expect(restrictions.isInterviewMode).toBe(true);
    });

    it('allows no hints when the config carries no hints block', () => {
      const restrictions = calculateInterviewRestrictions({ primers: { max: 0 } }, 'full-interview', 0);

      expect(restrictions.hintsAvailable).toBe(false);
    });
  });
});
