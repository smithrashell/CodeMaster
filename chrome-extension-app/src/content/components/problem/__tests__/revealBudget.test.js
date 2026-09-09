/**
 * revealBudget — the single pre-solve reveal allowance shared by the concept
 * primers and the solution-approach reveal.
 *
 * Interview mode is the ONLY place seeing the answer is restricted: hint use is
 * recorded but never scored against mastery anywhere in the app, so this is
 * what carries the "interview is a test" semantics.
 */

import { getInterviewModeConfig, DEFAULT_STRATEGY_LIMITS } from '../revealBudget.js';

describe('getInterviewModeConfig', () => {
  describe('standard practice', () => {
    it('is unlimited and always available', () => {
      const config = getInterviewModeConfig('standard', null, 99);

      expect(config.isInterviewMode).toBe(false);
      expect(config.primersAvailable).toBe(true);
      expect(config.maxStrategies).toBeNull();
      expect(config.strategiesRemaining).toBeNull();
      expect(config.canExpandMore).toBe(true);
    });

    it('treats a missing session type as standard', () => {
      expect(getInterviewModeConfig(null, null, 50).canExpandMore).toBe(true);
    });
  });

  describe('interview-like', () => {
    const config = (used) => getInterviewModeConfig('interview-like', { primers: { available: true, max: 2 } }, used);

    it('allows reveals up to the configured max', () => {
      expect(config(0).canExpandMore).toBe(true);
      expect(config(1).canExpandMore).toBe(true);
      expect(config(2).canExpandMore).toBe(false);
    });

    it('reports how many reveals are left', () => {
      expect(config(0).strategiesRemaining).toBe(2);
      expect(config(2).strategiesRemaining).toBe(0);
    });

    it('never reports a negative remainder if the budget is overspent', () => {
      expect(config(5).strategiesRemaining).toBe(0);
    });
  });

  describe('full-interview', () => {
    it('disallows reveals outright', () => {
      const config = getInterviewModeConfig('full-interview', { primers: { available: false, max: 0 } }, 0);

      expect(config.primersAvailable).toBe(false);
      expect(config.canExpandMore).toBe(false);
    });

    it('falls back to a zero limit when the config omits primers', () => {
      // The config is the authority when present; DEFAULT_STRATEGY_LIMITS
      // covers a session whose stored interviewConfig predates the field.
      expect(getInterviewModeConfig('full-interview', null, 0).maxStrategies).toBe(0);
      expect(DEFAULT_STRATEGY_LIMITS['full-interview']).toBe(0);
    });

    // Regression: primersAvailable was `interviewConfig?.primers?.available
    // !== false`, so a MISSING config read as permission and SolutionApproaches
    // rendered its grid — leaking every approach's role and complexity in the
    // one mode that permits no reveals at all. maxStrategies already fell back
    // to 0, so the two halves actively disagreed.
    it('stays unavailable when the session config never reached the client', () => {
      expect(getInterviewModeConfig('full-interview', null, 0).primersAvailable).toBe(false);
      expect(getInterviewModeConfig('full-interview', undefined, 0).primersAvailable).toBe(false);
    });

    it('stays unavailable when the config exists but carries no primers block', () => {
      expect(getInterviewModeConfig('full-interview', { hints: { max: 0 } }, 0).primersAvailable).toBe(false);
    });

    it('never marks reveals encouraged while they are unavailable', () => {
      expect(getInterviewModeConfig('full-interview', null, 0).primersEncouraged).toBe(false);
    });
  });

  describe('mode is authoritative, config only refines it', () => {
    it('keeps interview-like usable when its config is missing', () => {
      // The fix must not over-correct: interview-like permits 2 reveals, and a
      // missing config should fall back to that, not to zero.
      const config = getInterviewModeConfig('interview-like', null, 0);

      expect(config.primersAvailable).toBe(true);
      expect(config.maxStrategies).toBe(2);
      expect(config.canExpandMore).toBe(true);
    });

    it('still honours an explicit refusal from the config', () => {
      const config = getInterviewModeConfig('interview-like', { primers: { available: false, max: 2 } }, 0);

      expect(config.primersAvailable).toBe(false);
    });
  });

  describe('shared budget', () => {
    it('is spent down by both surfaces together, not per widget', () => {
      // One primer opened plus one approach reveal exhausts interview-like's
      // allowance of 2 — the bug this module exists to prevent is each
      // component counting to 2 on its own and handing out four.
      const interviewConfig = { primers: { available: true, max: 2 } };

      expect(getInterviewModeConfig('interview-like', interviewConfig, 1).canExpandMore).toBe(true);
      expect(getInterviewModeConfig('interview-like', interviewConfig, 2).canExpandMore).toBe(false);
    });
  });
});
