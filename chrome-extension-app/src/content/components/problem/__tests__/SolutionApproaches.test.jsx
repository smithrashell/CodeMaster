/**
 * SolutionApproaches — visibility of a problem's solution chain.
 *
 * These tests exist for one rule that is easy to break and silent when broken:
 * a LIFETIME solve must not unlock the chain inside an interview session.
 * Interview mixes draw ~60% of their problems from mastered cells, so
 * "solved before" is true for most of the session — reading it as permission
 * hands over the answer in the mode defined by permitting no reveals.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';

jest.mock('../../../services/strategyService.js', () => ({
  __esModule: true,
  default: {
    getSolutionComparison: jest.fn(() => ({
      optimal: { time: 'O(n)', space: 'O(1)', ds: ['array'], techniques: ['two pointers'], rationale: 'linear scan' },
      alternatives: [
        { time: 'O(n log n)', space: 'O(1)', ds: ['array'], techniques: ['sorting'], rationale: 'sort first' }
      ]
    })),
    getHintLadder: jest.fn(() => ({ totalRungs: 4 })),
  },
}));

jest.mock('../../../../shared/services/chrome/chromeAPIErrorHandler.js', () => ({
  __esModule: true,
  default: { sendMessageWithRetry: jest.fn().mockResolvedValue({}) },
}));

jest.mock('../../../../shared/utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import SolutionApproaches from '../SolutionApproaches.jsx';

const FULL_INTERVIEW = { primers: { available: false, max: 0 }, hints: { max: 0 } };
const INTERVIEW_LIKE = { primers: { available: true, max: 2 }, hints: { max: 2 } };

const renderApproaches = (props = {}) =>
  render(<SolutionApproaches problemId={1} {...props} />);

const sectionShown = () => screen.queryByText(/Solution approaches/i) !== null;

describe('SolutionApproaches visibility', () => {
  describe('standard practice', () => {
    it('shows the collapsed grid whether or not the problem is solved', () => {
      renderApproaches({ sessionType: 'standard', hasSolved: false });
      expect(sectionShown()).toBe(true);
    });

    it('marks reveals free once the problem has been solved', () => {
      renderApproaches({ sessionType: 'standard', hasSolved: true });
      // "counts as a hint" is the paid affordance; solving removes it.
      expect(screen.queryByTitle(/counts as a hint/i)).toBeNull();
    });

    it('charges for reveals when the problem has never been solved', () => {
      renderApproaches({ sessionType: 'standard', hasSolved: false });
      expect(screen.queryAllByTitle(/counts as a hint/i).length).toBeGreaterThan(0);
    });
  });

  describe('full-interview', () => {
    it('hides the section entirely', () => {
      renderApproaches({ sessionType: 'full-interview', interviewConfig: FULL_INTERVIEW, hasSolved: false });
      expect(sectionShown()).toBe(false);
    });

    // The reported bug: hasSolved is lifetime, and full-interview is mostly
    // problems the learner has already solved, so this short-circuited the
    // gate for nearly every problem in the session.
    it('stays hidden for a problem solved in some earlier session', () => {
      renderApproaches({ sessionType: 'full-interview', interviewConfig: FULL_INTERVIEW, hasSolved: true });
      expect(sectionShown()).toBe(false);
    });

    it('stays hidden when the session config never reached the client', () => {
      renderApproaches({ sessionType: 'full-interview', interviewConfig: null, hasSolved: true });
      expect(sectionShown()).toBe(false);
    });
  });

  describe('interview-like', () => {
    it('shows the grid, since it permits a small reveal budget', () => {
      renderApproaches({ sessionType: 'interview-like', interviewConfig: INTERVIEW_LIKE, hasSolved: false });
      expect(sectionShown()).toBe(true);
    });

    it('still charges for reveals on a previously solved problem', () => {
      // Same lifetime-solve hole, milder: it would have granted unlimited free
      // reveals despite the budget of 2.
      renderApproaches({ sessionType: 'interview-like', interviewConfig: INTERVIEW_LIKE, hasSolved: true });
      expect(screen.queryAllByTitle(/counts as a hint/i).length).toBeGreaterThan(0);
    });

    it('locks reveals once the shared budget is spent', () => {
      renderApproaches({
        sessionType: 'interview-like', interviewConfig: INTERVIEW_LIKE, hasSolved: true, strategiesUsed: 2
      });
      expect(screen.queryAllByTitle(/Reveal limit reached/i).length).toBeGreaterThan(0);
    });
  });

  it('renders nothing when the problem has no recorded approaches', () => {
    const StrategyService = require('../../../services/strategyService.js').default;
    StrategyService.getSolutionComparison.mockReturnValueOnce(null);

    renderApproaches({ sessionType: 'standard' });
    expect(sectionShown()).toBe(false);
  });
});
