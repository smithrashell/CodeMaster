/**
 * Tests for problemReasoningService.js
 *
 * Regression coverage for the enrich-never-replace contract: the reasoning
 * generator must never change selectionReason.type or drop the real
 * type-specific fields problemServiceSession.js already set (this replaces
 * issue #151's "attempted problems misclassified as new" concern -- that
 * class of bug is now structurally impossible since type is never derived
 * here, only enriched).
 */
jest.mock('../../../shared/db/stores/cellSelection.js', () => ({
  getActiveCells: jest.fn(),
  buildCellDecisionHelpers: jest.fn(),
}));
jest.mock('../../../shared/db/stores/tag_mastery.js', () => ({
  getAllTagMastery: jest.fn(),
}));
jest.mock('../../../shared/constants/cellStats.js', () => ({
  getCellStats: jest.fn(),
}));
jest.mock('../../../shared/db/stores/cell_progress.js', () => ({
  getCellProgress: jest.fn(),
}));
jest.mock('../../../shared/constants/masteryNodes.js', () => ({
  getProblemClassification: jest.fn(),
  getProblemChain: jest.fn(),
}));
jest.mock('../../../shared/db/stores/cellProblemSelection.js', () => ({
  buildChainReadinessCheck: jest.fn(),
}));

import {
  buildCellReasoningContext,
  enrichSelectionReason,
  generateSessionReasons,
} from '../problemReasoningService.js';
import { getActiveCells, buildCellDecisionHelpers } from '../../../shared/db/stores/cellSelection.js';
import { getAllTagMastery } from '../../../shared/db/stores/tag_mastery.js';
import { getCellStats } from '../../../shared/constants/cellStats.js';
import { getCellProgress } from '../../../shared/db/stores/cell_progress.js';
import { getProblemClassification, getProblemChain } from '../../../shared/constants/masteryNodes.js';
import { buildChainReadinessCheck } from '../../../shared/db/stores/cellProblemSelection.js';

describe('problemReasoningService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getActiveCells.mockResolvedValue([{ cell: 'array::two pointers', role: 'primary' }]);
    getAllTagMastery.mockResolvedValue([]);
    buildCellDecisionHelpers.mockReturnValue({ getNodeCloseness: () => 0 });
    buildChainReadinessCheck.mockReturnValue(() => true);
    getCellStats.mockReturnValue(null);
    getCellProgress.mockResolvedValue(null);
    getProblemClassification.mockReturnValue(null);
    getProblemChain.mockReturnValue(null);
  });

  describe('enrichSelectionReason', () => {
    it('never changes selectionReason.type', async () => {
      const context = await buildCellReasoningContext();
      const problem = { id: 1, selectionReason: { type: 'triggered_review', connectedProblems: 2 } };

      const result = await enrichSelectionReason(problem, context);

      expect(result.type).toBe('triggered_review');
    });

    it('preserves the real type-specific fields problemServiceSession.js already set', async () => {
      const context = await buildCellReasoningContext();
      const problem = {
        id: 1,
        selectionReason: {
          type: 'triggered_review',
          reason: 'prerequisite_reinforcement',
          triggeredBy: [5, 6],
          aggregateStrength: 3,
          connectedProblems: 2,
        },
      };

      const result = await enrichSelectionReason(problem, context);

      expect(result.reason).toBe('prerequisite_reinforcement');
      expect(result.triggeredBy).toEqual([5, 6]);
      expect(result.aggregateStrength).toBe(3);
      expect(result.connectedProblems).toBe(2);
    });

    it('adds shortText, fullText, and details', async () => {
      const context = await buildCellReasoningContext();
      const problem = { id: 1, selectionReason: { type: 'new_problem' } };

      const result = await enrichSelectionReason(problem, context);

      expect(typeof result.shortText).toBe('string');
      expect(typeof result.fullText).toBe('string');
      expect(result.details).toBeDefined();
    });

    it('frames a new_problem served from the active cell as active', async () => {
      getProblemClassification.mockReturnValue({ cell: 'array::two pointers' });
      getCellStats.mockReturnValue({ primary_ds: 'array', primary_technique: 'two pointers' });
      const context = await buildCellReasoningContext();
      const problem = { id: 1, selectionReason: { type: 'new_problem' } };

      const result = await enrichSelectionReason(problem, context);

      expect(result.details.isActiveCell).toBe(true);
      expect(result.fullText).toContain('active');
    });

    it('frames a new_problem served from an adjacent cell as a fallback pick', async () => {
      getProblemClassification.mockReturnValue({ cell: 'array::sliding window' });
      getCellStats.mockReturnValue({ primary_ds: 'array', primary_technique: 'sliding window' });
      const context = await buildCellReasoningContext(); // active cell is array::two pointers
      const problem = { id: 1, selectionReason: { type: 'new_problem' } };

      const result = await enrichSelectionReason(problem, context);

      expect(result.details.isActiveCell).toBe(false);
      expect(result.fullText).toContain('adjacent');
    });

    it('calls out mastery closeness above the threshold', async () => {
      getProblemClassification.mockReturnValue({ cell: 'array::two pointers' });
      getCellStats.mockReturnValue({ primary_ds: 'array', primary_technique: 'two pointers' });
      buildCellDecisionHelpers.mockReturnValue({ getNodeCloseness: () => 0.8 });
      const context = await buildCellReasoningContext();
      const problem = { id: 1, selectionReason: { type: 'new_problem' } };

      const result = await enrichSelectionReason(problem, context);

      expect(result.fullText).toContain('close to mastering');
    });

    it('flags a compound, chain-cold problem as a stretch problem', async () => {
      getProblemClassification.mockReturnValue({ cell: 'array::sorting' });
      getProblemChain.mockReturnValue({ ds: ['array', 'hash table'], techniques: ['sorting', 'backtracking'] });
      buildChainReadinessCheck.mockReturnValue(() => false);
      const context = await buildCellReasoningContext();
      const problem = { id: 1, selectionReason: { type: 'new_problem' } };

      const result = await enrichSelectionReason(problem, context);

      expect(result.details.isCompound).toBe(true);
      expect(result.details.chainReady).toBe(false);
      expect(result.fullText).toContain('stretch');
    });

    it('builds triggered_review text from the real reason/connectedProblems fields', async () => {
      const context = await buildCellReasoningContext();
      const problem = {
        id: 1,
        selectionReason: {
          type: 'triggered_review',
          reason: 'prerequisite_reinforcement',
          connectedProblems: 2,
          triggeredBy: [5, 6],
        },
      };

      const result = await enrichSelectionReason(problem, context);

      expect(result.fullText).toContain('2 problems');
      expect(result.details.connectedProblems).toBe(2);
    });

    it('builds learning_review text with recency framing', async () => {
      const context = await buildCellReasoningContext();
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
      const problem = { id: 1, last_attempt_date: threeDaysAgo, selectionReason: { type: 'learning_review' } };

      const result = await enrichSelectionReason(problem, context);

      expect(result.fullText).toContain('3 days ago');
    });

    it('defaults to a general reason when no selectionReason exists', async () => {
      const context = await buildCellReasoningContext();
      const problem = { id: 1 };

      const result = await enrichSelectionReason(problem, context);

      expect(result.type).toBe('general');
      expect(typeof result.fullText).toBe('string');
    });

    it('falls back gracefully when a context lookup throws, without touching type', async () => {
      getProblemClassification.mockReturnValue({ cell: 'array::two pointers' });
      getCellProgress.mockRejectedValue(new Error('db down'));
      const context = await buildCellReasoningContext();
      const problem = { id: 1, selectionReason: { type: 'new_problem' } };

      const result = await enrichSelectionReason(problem, context);

      expect(result.type).toBe('new_problem');
      expect(typeof result.fullText).toBe('string');
    });
  });

  describe('generateSessionReasons', () => {
    it('enriches every problem in the batch, fetching cell context once', async () => {
      const problems = [
        { id: 1, selectionReason: { type: 'new_problem' } },
        { id: 2, selectionReason: { type: 'learning_review' } },
      ];

      const result = await generateSessionReasons(problems);

      expect(result).toHaveLength(2);
      expect(getActiveCells).toHaveBeenCalledTimes(1);
      result.forEach((p) => expect(typeof p.selectionReason.fullText).toBe('string'));
    });

    it('never reclassifies an already-typed problem as new_problem', async () => {
      const problems = [
        { id: 9, attempt_stats: { total_attempts: 2 }, selectionReason: { type: 'learning_review' } },
      ];

      const result = await generateSessionReasons(problems);

      expect(result[0].selectionReason.type).not.toBe('new_problem');
      expect(result[0].selectionReason.type).toBe('learning_review');
    });
  });
});
