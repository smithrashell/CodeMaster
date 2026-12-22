/**
 * Tests for sessionInterviewHelpers.js — interview session scheduling and the
 * transfer analysis attached to a completed interview session's summary.
 */

jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../../db/stores/sessions.js', () => ({
  getLatestSessionByType: jest.fn(),
}));

jest.mock('../../../db/stores/attempts.js', () => ({
  getAttemptsBySessionId: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../db/stores/tag_mastery.js', () => ({
  getTagMastery: jest.fn().mockResolvedValue([]),
}));

// Only the bucketing is stubbed — MIN_MASTERED_CELLS_FOR_FULL stays real so
// these tests move with the threshold instead of pinning a stale copy of it.
jest.mock('../interviewCellHelpers.js', () => ({
  ...jest.requireActual('../interviewCellHelpers.js'),
  getCellMasteryBuckets: jest.fn(),
}));

// Only the DB-backed entry point is stubbed — interviewTransferMetrics imports
// resolveExpectedSeconds from this same module, and replacing that with
// undefined would make every scoring call throw into the fallback path.
jest.mock('../interviewBaselines.js', () => ({
  ...jest.requireActual('../interviewBaselines.js'),
  getNodeBaselines: jest.fn().mockResolvedValue(new Map()),
}));

import {
  shouldCreateInterviewSession,
  isInterviewSession,
  summarizeInterviewPerformance,
} from '../sessionInterviewHelpers.js';

import { getLatestSessionByType } from '../../../db/stores/sessions.js';
import { getAttemptsBySessionId } from '../../../db/stores/attempts.js';
import { getTagMastery } from '../../../db/stores/tag_mastery.js';
import { getCellMasteryBuckets, MIN_MASTERED_CELLS_FOR_FULL } from '../interviewCellHelpers.js';
import { getNodeBaselines } from '../interviewBaselines.js';

const STANDARD_SUMMARY = { session_id: 's1', performance: { accuracy: 0.5 } };

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

/** Answers getLatestSessionByType per interview type. */
const mockInterviewSessions = (byType = {}) => {
  getLatestSessionByType.mockImplementation(async (type) => byType[type] ?? null);
};

/** Sets how many cells currently count as mastered. */
const mockMasteredCellCount = (count) => {
  getCellMasteryBuckets.mockReturnValue({
    masteredCells: Array.from({ length: count }, (_, i) => `cell-${i}`),
    nearMasteryCells: [],
  });
};

describe('sessionInterviewHelpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getNodeBaselines.mockResolvedValue(new Map());
    getTagMastery.mockResolvedValue([]);
    mockInterviewSessions();
    mockMasteredCellCount(0);
  });

  describe('shouldCreateInterviewSession', () => {
    it('returns false for null frequency', async () => {
      expect(await shouldCreateInterviewSession(null)).toBe(false);
    });

    it('returns false for manual frequency', async () => {
      expect(await shouldCreateInterviewSession('manual')).toBe(false);
    });

    describe('weekly', () => {
      it('returns true when no interview session has ever run', async () => {
        expect(await shouldCreateInterviewSession('weekly')).toBe(true);
      });

      it('returns true after 7+ days', async () => {
        mockInterviewSessions({ 'interview-like': { session_type: 'interview-like', date: daysAgo(8) } });
        expect(await shouldCreateInterviewSession('weekly')).toBe(true);
      });

      it('returns false within 7 days', async () => {
        mockInterviewSessions({ 'interview-like': { session_type: 'interview-like', date: daysAgo(2) } });
        expect(await shouldCreateInterviewSession('weekly')).toBe(false);
      });

      it('measures from the most recent interview across both interview types', async () => {
        mockInterviewSessions({
          'interview-like': { session_type: 'interview-like', date: daysAgo(30) },
          'full-interview': { session_type: 'full-interview', date: daysAgo(1) },
        });
        expect(await shouldCreateInterviewSession('weekly')).toBe(false);
      });

      it('ignores standard sessions entirely', async () => {
        // Regression: the old version read the latest session of ANY type and
        // treated its truthy session_type as an interview, so daily standard
        // practice kept the weekly interview permanently un-due.
        expect(await shouldCreateInterviewSession('weekly')).toBe(true);
        expect(getLatestSessionByType).not.toHaveBeenCalledWith('standard');
      });
    });

    describe('level-up', () => {
      it('returns false before there are enough mastered cells to test', async () => {
        mockMasteredCellCount(MIN_MASTERED_CELLS_FOR_FULL - 1);
        expect(await shouldCreateInterviewSession('level-up')).toBe(false);
      });

      it('returns true on the first interview once enough cells are mastered', async () => {
        mockMasteredCellCount(MIN_MASTERED_CELLS_FOR_FULL);
        expect(await shouldCreateInterviewSession('level-up')).toBe(true);
      });

      it('returns true when a new cell was mastered since the last interview', async () => {
        mockMasteredCellCount(4);
        mockInterviewSessions({
          'interview-like': { session_type: 'interview-like', date: daysAgo(3), mastered_cell_count: 3 },
        });
        expect(await shouldCreateInterviewSession('level-up')).toBe(true);
      });

      it('returns false when no new cell has been mastered since', async () => {
        mockMasteredCellCount(3);
        mockInterviewSessions({
          'interview-like': { session_type: 'interview-like', date: daysAgo(3), mastered_cell_count: 3 },
        });
        expect(await shouldCreateInterviewSession('level-up')).toBe(false);
      });

      it('returns true when the last interview predates the baseline stamp', async () => {
        mockMasteredCellCount(MIN_MASTERED_CELLS_FOR_FULL);
        mockInterviewSessions({
          'interview-like': { session_type: 'interview-like', date: daysAgo(3) },
        });
        expect(await shouldCreateInterviewSession('level-up')).toBe(true);
      });

      it('is unaffected by how long ago the last interview ran', async () => {
        mockMasteredCellCount(3);
        mockInterviewSessions({
          'interview-like': { session_type: 'interview-like', date: daysAgo(90), mastered_cell_count: 3 },
        });
        expect(await shouldCreateInterviewSession('level-up')).toBe(false);
      });
    });

    it('returns false when the lookup throws', async () => {
      getLatestSessionByType.mockRejectedValue(new Error('db down'));
      getTagMastery.mockRejectedValue(new Error('db down'));
      expect(await shouldCreateInterviewSession('weekly')).toBe(false);
    });
  });

  describe('isInterviewSession', () => {
    it('recognises interview modes and rejects standard/missing types', () => {
      expect(isInterviewSession({ session_type: 'interview-like' })).toBe(true);
      expect(isInterviewSession({ session_type: 'full-interview' })).toBe(true);
      expect(isInterviewSession({ session_type: 'standard' })).toBe(false);
      expect(isInterviewSession({})).toBe(false);
      expect(isInterviewSession(null)).toBe(false);
    });
  });

  describe('summarizeInterviewPerformance', () => {
    it('passes a standard session straight through without touching attempts', async () => {
      const result = await summarizeInterviewPerformance(
        { id: 's1', session_type: 'standard' }, STANDARD_SUMMARY
      );

      expect(result).toBe(STANDARD_SUMMARY);
      expect(getAttemptsBySessionId).not.toHaveBeenCalled();
    });

    it('scores the session from its real attempts, not from session.interviewMetrics', async () => {
      // The old implementation read the empty interviewMetrics written at
      // session CREATION, so every number it reported was null. Nothing is
      // supplied on the session here — the analysis comes from the attempts.
      getAttemptsBySessionId.mockResolvedValue([
        { leetcode_id: 1, success: true, time_spent: 600, interviewSignals: { hintsUsed: 0 } },
        { leetcode_id: 3, success: false, time_spent: 1800, interviewSignals: { hintsUsed: 2 } },
      ]);

      const result = await summarizeInterviewPerformance(
        { id: 's1', session_type: 'full-interview' }, STANDARD_SUMMARY
      );

      expect(getAttemptsBySessionId).toHaveBeenCalledWith('s1');
      expect(result.interview_analysis.mode).toBe('full-interview');
      expect(result.interview_analysis.overallMetrics.transferAccuracy).toBe(0.5);
      expect(result.interview_analysis.transferReadinessScore).toBeGreaterThan(0);
      expect(result.interview_analysis.nodePerformance.length).toBeGreaterThan(0);
      expect(result.interview_analysis.cellPerformance.length).toBe(2);
    });

    it('scores a failed full interview as 0 instead of crediting unmeasured components', async () => {
      // No baselines (getNodeBaselines -> empty Map) and no recorded plan time:
      // speed and approach are unmeasured, and the full-interview config allows
      // no hints, so hint independence is unmeasured too.
      getAttemptsBySessionId.mockResolvedValue([
        { leetcode_id: 1, success: false, time_spent: 1500, interviewSignals: { hintsUsed: 0 } },
        { leetcode_id: 3, success: false, time_spent: 1500, interviewSignals: { hintsUsed: 0 } },
      ]);

      const result = await summarizeInterviewPerformance(
        { id: 's1', session_type: 'full-interview', interviewConfig: { hints: { max: 0 } } }, STANDARD_SUMMARY
      );

      expect(result.interview_analysis.transferReadinessScore).toBe(0);
      expect(result.interview_analysis.measuredComponents).toEqual({ speed: false, hints: false, approach: false });
    });

    it('still scores hint independence in a mode that allows hints', async () => {
      getAttemptsBySessionId.mockResolvedValue([
        { leetcode_id: 1, success: true, time_spent: 600, interviewSignals: { hintsUsed: 1 } },
      ]);

      const result = await summarizeInterviewPerformance(
        { id: 's1', session_type: 'interview-like', interviewConfig: { hints: { max: 2 } } }, STANDARD_SUMMARY
      );

      expect(result.interview_analysis.measuredComponents.hints).toBe(true);
    });

    it('preserves the standard summary alongside the analysis', async () => {
      getAttemptsBySessionId.mockResolvedValue([
        { leetcode_id: 1, success: true, time_spent: 600, interviewSignals: { hintsUsed: 0 } },
      ]);

      const result = await summarizeInterviewPerformance(
        { id: 's1', session_type: 'interview-like' }, STANDARD_SUMMARY
      );

      expect(result.session_id).toBe('s1');
      expect(result.performance).toEqual({ accuracy: 0.5 });
      // Guards against this passing via the fallback path, which also returns
      // the standard summary intact.
      expect(result.interview_analysis).toBeDefined();
      expect(result).not.toBe(STANDARD_SUMMARY);
    });

    it('measures speed against the node baselines it loads', async () => {
      getAttemptsBySessionId.mockResolvedValue([
        { leetcode_id: 1, success: true, time_spent: 1200, interviewSignals: { hintsUsed: 0 } },
      ]);
      getNodeBaselines.mockResolvedValue(new Map([['hash table', { attempts: 5, avgSeconds: 600 }]]));

      const result = await summarizeInterviewPerformance(
        { id: 's1', session_type: 'interview-like' }, STANDARD_SUMMARY
      );

      expect(result.interview_analysis.overallMetrics.speedDelta).toBeCloseTo(1.0);
    });

    it('returns the standard summary unchanged when the session has no attempts', async () => {
      getAttemptsBySessionId.mockResolvedValue([]);

      const result = await summarizeInterviewPerformance(
        { id: 's1', session_type: 'interview-like' }, STANDARD_SUMMARY
      );

      expect(result).toBe(STANDARD_SUMMARY);
    });

    it('falls back to the standard summary when scoring throws', async () => {
      getAttemptsBySessionId.mockRejectedValue(new Error('db down'));

      const result = await summarizeInterviewPerformance(
        { id: 's1', session_type: 'interview-like' }, STANDARD_SUMMARY
      );

      expect(result).toBe(STANDARD_SUMMARY);
    });
  });
});
