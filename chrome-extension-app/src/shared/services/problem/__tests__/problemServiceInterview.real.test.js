/**
 * Tests for problemServiceInterview.js (240 lines, 0% coverage)
 */

jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../../db/stores/sessions.js', () => ({
  buildAdaptiveSessionSettings: jest.fn().mockResolvedValue({
    sessionLength: 5,
    numberOfNewProblems: 3,
    currentAllowedTags: ['array'],
    currentDifficultyCap: 'Medium',
    userFocusAreas: [],
    isOnboarding: false,
  }),
}));

jest.mock('../../session/interviewService.js', () => ({
  InterviewService: {
    createInterviewSession: jest.fn().mockResolvedValue({
      sessionLength: 5,
      selectionCriteria: { allowedCells: ['array::counting'], problemMix: { mastered: 0.3, nearMastery: 0.3 }, masteredCells: [], nearMasteryCells: [] },
      config: { mode: 'practice' },
      interviewMetrics: {},
      createdAt: new Date().toISOString(),
    }),
    getInterviewConfig: jest.fn().mockReturnValue({ timeLimit: 30 }),
  },
}));

jest.mock('../problemNormalizer.js', () => ({
  normalizeProblems: jest.fn((probs) => probs.map(p => ({ ...p, normalized: true }))),
}));

import {
  createInterviewSession,
  applyProblemMix,
  filterProblemsByCells,
  ensureSufficientProblems,
  handleInterviewSessionFallback,
  shuffleArray,
  addInterviewMetadata,
} from '../problemServiceInterview.js';

import { InterviewService } from '../../session/interviewService.js';
import { buildAdaptiveSessionSettings } from '../../../db/stores/sessions.js';

describe('problemServiceInterview', () => {
  beforeEach(() => jest.clearAllMocks());

  // -------------------------------------------------------------------
  // createInterviewSession
  // -------------------------------------------------------------------
  describe('createInterviewSession', () => {
    it('creates interview session successfully', async () => {
      const fetchProblems = jest.fn().mockResolvedValue([{ id: 1, title: 'Two Sum' }]);
      const createSession = jest.fn();
      const result = await createInterviewSession('practice', fetchProblems, createSession);
      expect(result.session_type).toBe('practice');
      expect(result.problems).toHaveLength(1);
      expect(InterviewService.createInterviewSession).toHaveBeenCalledWith('practice');
    });

    it('falls back to standard session on error', async () => {
      InterviewService.createInterviewSession.mockRejectedValue(new Error('interview failed'));
      const createSession = jest.fn().mockResolvedValue([{ id: 2 }]);
      const result = await createInterviewSession('practice', jest.fn(), createSession);
      expect(result.fallbackUsed).toBe(true);
      expect(result.session_type).toBe('standard');
    });

    it('rethrows on timeout error', async () => {
      InterviewService.createInterviewSession.mockRejectedValue(new Error('timed out'));
      const createSession = jest.fn().mockRejectedValue(new Error('also failed'));
      await expect(createInterviewSession('practice', jest.fn(), createSession))
        .rejects.toThrow('timed out');
    });

    it('throws when both interview and fallback fail (non-timeout)', async () => {
      InterviewService.createInterviewSession.mockRejectedValue(new Error('config error'));
      const createSession = jest.fn().mockRejectedValue(new Error('fallback error'));
      await expect(createInterviewSession('practice', jest.fn(), createSession))
        .rejects.toThrow('Both interview and fallback');
    });
  });

  // -------------------------------------------------------------------
  // applyProblemMix
  // -------------------------------------------------------------------
  describe('applyProblemMix', () => {
    const problem = (id, cell, difficulty = 'easy') => ({ id, leetcode_id: id, _cell: cell, _difficulty: difficulty });

    it('draws each bucket from its own cells', () => {
      const problems = [
        problem(1, 'array::counting'),
        problem(2, 'array::greedy'),
        problem(3, 'binary tree::depth-first search'),
      ];
      const criteria = {
        problemMix: { mastered: 0.34, nearMastery: 0.34, challenging: 0.32 },
        masteredCells: ['array::counting'],
        nearMasteryCells: ['array::greedy'],
        stretchCells: ['binary tree::depth-first search'],
      };

      const result = applyProblemMix(problems, criteria, 3);

      expect(result.map((p) => p.id).sort()).toEqual([1, 2, 3]);
    });

    it('sources the stretch bucket from stretchCells, never from leftovers', () => {
      // An unrelated cell is present in the pool but is NOT a stretch cell.
      // The old implementation filled the challenging slice with "anything
      // not already picked", which would have served it.
      const problems = [
        problem(1, 'array::counting'),
        problem(2, 'string::rolling hash'),
      ];
      const criteria = {
        problemMix: { mastered: 0.5, nearMastery: 0, challenging: 0.5 },
        masteredCells: ['array::counting'],
        nearMasteryCells: [],
        stretchCells: [],
      };

      const result = applyProblemMix(problems, criteria, 2);

      expect(result.map((p) => p.id)).toEqual([1]);
    });

    it('prefers problems at the cell current difficulty', () => {
      const problems = [
        problem(1, 'array::counting', 'easy'),
        problem(2, 'array::counting', 'medium'),
      ];
      const criteria = {
        problemMix: { mastered: 1, nearMastery: 0, challenging: 0 },
        masteredCells: ['array::counting'],
        nearMasteryCells: [],
        stretchCells: [],
        difficultyTargets: new Map([['array::counting', 'medium']]),
      };

      const result = applyProblemMix(problems, criteria, 1);

      expect(result[0].id).toBe(2);
    });

    it('still serves an off-target problem when nothing on-target exists', () => {
      // Difficulty targeting is a preference, not a filter — the house style
      // everywhere else in cell selection.
      const problems = [problem(1, 'array::counting', 'easy')];
      const criteria = {
        problemMix: { mastered: 1, nearMastery: 0, challenging: 0 },
        masteredCells: ['array::counting'],
        nearMasteryCells: [],
        stretchCells: [],
        difficultyTargets: new Map([['array::counting', 'hard']]),
      };

      expect(applyProblemMix(problems, criteria, 1)).toHaveLength(1);
    });

    it('prefers chain-ready problems within a difficulty tier', () => {
      const problems = [
        problem(1, 'array::counting', 'easy'),
        problem(2, 'array::counting', 'easy'),
      ];
      const criteria = {
        problemMix: { mastered: 1, nearMastery: 0, challenging: 0 },
        masteredCells: ['array::counting'],
        nearMasteryCells: [],
        stretchCells: [],
        difficultyTargets: new Map([['array::counting', 'easy']]),
      };

      const result = applyProblemMix(problems, criteria, 1, (p) => p.id === 2);

      expect(result[0].id).toBe(2);
    });

    it('never serves the same problem in two buckets', () => {
      const shared = problem(1, 'array::counting');
      const criteria = {
        problemMix: { mastered: 0.5, nearMastery: 0.5, challenging: 0 },
        masteredCells: ['array::counting'],
        nearMasteryCells: ['array::counting'],
        stretchCells: [],
      };

      expect(applyProblemMix([shared], criteria, 2)).toHaveLength(1);
    });

    it('returns nothing when no bucket has cells to draw from', () => {
      const criteria = { problemMix: { mastered: 0.5, nearMastery: 0.5 } };
      expect(applyProblemMix([problem(1, 'array::counting')], criteria, 2)).toEqual([]);
    });
  });

  // -------------------------------------------------------------------
  // filterProblemsByCells
  // -------------------------------------------------------------------
  describe('filterProblemsByCells', () => {
    it('filters by allowed cells', () => {
      const problems = [
        { id: 1, _cell: 'array::counting' },
        { id: 2, _cell: 'array::greedy' },
        { id: 3, _cell: 'binary tree::depth-first search' },
      ];
      const result = filterProblemsByCells(problems, { allowedCells: ['array::counting'] });
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(1);
    });

    it('returns all problems when no matching cells', () => {
      const problems = [{ id: 1, _cell: 'binary tree::depth-first search' }];
      const result = filterProblemsByCells(problems, { allowedCells: ['array::greedy'] });
      expect(result).toEqual(problems); // Falls back
    });

    it('returns all problems when no criteria', () => {
      const problems = [{ id: 1 }, { id: 2 }];
      expect(filterProblemsByCells(problems, {})).toEqual(problems);
      expect(filterProblemsByCells(problems, null)).toEqual(problems);
    });

    it('handles problems with no _cell (unclassified)', () => {
      const problems = [{ id: 1 }, { id: 2, _cell: 'array::counting' }];
      const result = filterProblemsByCells(problems, { allowedCells: ['array::counting'] });
      expect(result).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------
  // ensureSufficientProblems
  // -------------------------------------------------------------------
  describe('ensureSufficientProblems', () => {
    it('tops the session up to the requested length', () => {
      const result = ensureSufficientProblems([{ id: 1 }], [{ id: 1 }, { id: 2 }, { id: 3 }], 3);
      expect(result).toHaveLength(3);
      expect(result.map((p) => p.id).sort()).toEqual([1, 2, 3]);
    });

    it('returns selected when already sufficient', () => {
      const selected = [{ id: 1 }, { id: 2 }];
      const result = ensureSufficientProblems(selected, [{ id: 1 }, { id: 2 }], 2);
      expect(result).toHaveLength(2);
    });

    it('dedups on id, not object identity', () => {
      // The buckets re-map their candidates, so an identity check would let a
      // structurally identical copy of an already-picked problem back in.
      const result = ensureSufficientProblems(
        [{ id: 1, leetcode_id: 1 }],
        [{ id: 1, leetcode_id: 1 }, { id: 2, leetcode_id: 2 }],
        2
      );

      expect(result.map((p) => p.leetcode_id).sort()).toEqual([1, 2]);
    });

    it('handles empty available', () => {
      expect(ensureSufficientProblems([{ id: 1 }], [], 3)).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------
  // handleInterviewSessionFallback
  // -------------------------------------------------------------------
  describe('handleInterviewSessionFallback', () => {
    it('creates fallback session', async () => {
      const fetchFn = jest.fn().mockResolvedValue([{ id: 1 }]);
      const result = await handleInterviewSessionFallback(new Error('test'), fetchFn);
      expect(result).toHaveLength(1);
      expect(buildAdaptiveSessionSettings).toHaveBeenCalled();
    });

    it('throws when fallback also fails', async () => {
      const fetchFn = jest.fn().mockRejectedValue(new Error('also failed'));
      await expect(handleInterviewSessionFallback(new Error('orig'), fetchFn))
        .rejects.toThrow('Both interview and fallback');
    });
  });

  // -------------------------------------------------------------------
  // shuffleArray
  // -------------------------------------------------------------------
  describe('shuffleArray', () => {
    it('returns array of same length', () => {
      const arr = [1, 2, 3, 4, 5];
      const result = shuffleArray(arr);
      expect(result).toHaveLength(5);
      expect(result.sort()).toEqual([1, 2, 3, 4, 5]);
    });

    it('does not mutate original', () => {
      const arr = [1, 2, 3];
      shuffleArray(arr);
      expect(arr).toEqual([1, 2, 3]);
    });

    it('handles empty array', () => {
      expect(shuffleArray([])).toEqual([]);
    });
  });

  // -------------------------------------------------------------------
  // addInterviewMetadata
  // -------------------------------------------------------------------
  describe('addInterviewMetadata', () => {
    it('adds interview metadata to problems', () => {
      const problems = [{ id: 1, title: 'Test' }];
      const result = addInterviewMetadata(problems, 'practice');
      expect(result[0].interviewMode).toBe('practice');
      expect(result[0].interviewConstraints).toBeDefined();
      expect(result[0].selectionReason.shortText).toContain('practice');
    });
  });
});
