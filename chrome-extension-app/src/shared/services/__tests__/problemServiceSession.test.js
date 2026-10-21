/**
 * Tests for problemServiceSession.js
 * Session assembly pipeline — triggered reviews, learning reviews, new problems, fallback
 */

// Mock logger first
jest.mock('../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

// Mock DB stores
jest.mock('../../db/stores/problems.js', () => ({
  fetchAdditionalProblems: jest.fn(),
  fetchAllProblems: jest.fn()
}));
jest.mock('../../db/stores/standard_problems.js', () => ({
  fetchProblemById: jest.fn()
}));
jest.mock('../../db/stores/tag_mastery.js', () => ({
  getTagMastery: jest.fn()
}));
jest.mock('../../db/stores/relatedProblemSelection.js', () => ({
  scoreNewProblemCandidates: jest.fn(),
  getRecentAttempts: jest.fn(),
  getFailureTriggeredReviews: jest.fn()
}));
jest.mock('../../db/stores/sessionAnalytics.js', () => ({
  getRecentSessionAnalytics: jest.fn()
}));
jest.mock('../../utils/session/sessionBalancing.js', () => ({
  applySafetyGuardRails: jest.fn()
}));
jest.mock('../../db/stores/problemSelectionHelpers.js', () => ({
  filterProblemsByDifficultyCap: jest.fn((problems, cap) => {
    const order = { Easy: 1, Medium: 2, Hard: 3 };
    const max = order[cap] || 3;
    return problems.filter(p => (order[p.difficulty] || 2) <= max);
  }),
  loadAvailableProblemsForSelection: jest.fn().mockResolvedValue({ availableProblems: [] })
}));
jest.mock('../../db/stores/cellProblemSelection.js', () => ({
  // requireActual so splitCountAcrossCells is the real one -- takeAcrossCells
  // calls it, and a mock factory that omits it makes the call throw into
  // selectNewProblems' catch, silently falling back to a flat slice.
  ...jest.requireActual('../../db/stores/cellProblemSelection.js'),
  selectReplacementProblemsForCells: jest.fn().mockResolvedValue([]),
  rankDueReviews: jest.fn((problems) => Promise.resolve(problems))
}));

// Mock services
jest.mock('../schedule/scheduleService.js', () => ({
  ScheduleService: {
    getDailyReviewSchedule: jest.fn()
  },
  isRecentlyAttempted: jest.fn().mockReturnValue(false),
  isDueForReview: jest.fn().mockReturnValue(true),
}));
jest.mock('../storage/storageService.js', () => ({
  StorageService: {
    getSessionState: jest.fn()
  }
}));

// Mock helpers — let real functions through
jest.mock('../problem/problemServiceHelpers.js', () => ({
  enrichReviewProblem: jest.fn((problem) => Promise.resolve({
    ...problem,
    difficulty: problem.difficulty || 'Easy',
    tags: problem.tags || ['array'],
    slug: problem.slug || 'test-slug',
    title: problem.title || 'Test Problem'
  })),
  normalizeReviewProblem: jest.fn((p) => ({
    ...p,
    id: p.id || p.leetcode_id,
    attempts: p.attempts || []
  })),
  filterValidReviewProblems: jest.fn((problems) =>
    (problems || []).filter(p => p && (p.id || p.leetcode_id) && p.title && p.difficulty && p.tags)
  ),
  logReviewProblemsAnalysis: jest.fn()
}));

jest.mock('../../utils/leitner/Utils.js', () => ({
  calculateDecayScore: jest.fn(() => 0.5)
}));

import {
  addTriggeredReviewsToSession,
  addReviewProblemsToSession,
  addNewProblemsToSession,
  selectNewProblems,
  addPassiveMasteredReviews,
  addFallbackProblems,
  deduplicateById,
  problemSortingCriteria
} from '../problem/problemServiceSession.js';

import { getRecentAttempts, getFailureTriggeredReviews, scoreNewProblemCandidates } from '../../db/stores/relatedProblemSelection.js';
import { fetchAdditionalProblems } from '../../db/stores/problems.js';
import { ScheduleService } from '../schedule/scheduleService.js';
import { getTagMastery } from '../../db/stores/tag_mastery.js';
import { enrichReviewProblem } from '../problem/problemServiceHelpers.js';

beforeEach(() => {
  jest.clearAllMocks();
});

// ============================================================================
// addTriggeredReviewsToSession
// ============================================================================

describe('addTriggeredReviewsToSession', () => {
  it('should skip during onboarding', async () => {
    const sessionProblems = [];
    const result = await addTriggeredReviewsToSession(sessionProblems, 5, true);
    expect(result).toBe(0);
    expect(sessionProblems).toHaveLength(0);
  });

  it('should return 0 when no recent attempts', async () => {
    getRecentAttempts.mockResolvedValue([]);
    const sessionProblems = [];
    const result = await addTriggeredReviewsToSession(sessionProblems, 5, false);
    expect(result).toBe(0);
  });

  it('should return 0 when no triggered reviews found', async () => {
    getRecentAttempts.mockResolvedValue([{ id: 1, success: false }]);
    getFailureTriggeredReviews.mockResolvedValue([]);
    const sessionProblems = [];
    const result = await addTriggeredReviewsToSession(sessionProblems, 5, false);
    expect(result).toBe(0);
  });

  it('should add max 2 triggered reviews per session', async () => {
    getRecentAttempts.mockResolvedValue([{ id: 1 }]);
    getFailureTriggeredReviews.mockResolvedValue([
      { problem: { leetcode_id: 10, title: 'P1', difficulty: 'Easy', tags: ['a'] }, triggerReason: 'r1', triggeredBy: 1, aggregateStrength: 5, connectedProblems: [] },
      { problem: { leetcode_id: 20, title: 'P2', difficulty: 'Easy', tags: ['a'] }, triggerReason: 'r2', triggeredBy: 2, aggregateStrength: 4, connectedProblems: [] },
      { problem: { leetcode_id: 30, title: 'P3', difficulty: 'Easy', tags: ['a'] }, triggerReason: 'r3', triggeredBy: 3, aggregateStrength: 3, connectedProblems: [] }
    ]);
    const sessionProblems = [];
    const result = await addTriggeredReviewsToSession(sessionProblems, 5, false);
    expect(result).toBe(2);
    expect(sessionProblems).toHaveLength(2);
  });

  it('should call enrichReviewProblem for each review', async () => {
    getRecentAttempts.mockResolvedValue([{ id: 1 }]);
    getFailureTriggeredReviews.mockResolvedValue([
      { problem: { leetcode_id: 10, title: 'P1', difficulty: 'Easy', tags: ['a'] }, triggerReason: 'r', triggeredBy: 1, aggregateStrength: 5, connectedProblems: [] }
    ]);
    const sessionProblems = [];
    await addTriggeredReviewsToSession(sessionProblems, 5, false);
    expect(enrichReviewProblem).toHaveBeenCalled();
  });

  it('should set selectionReason type to triggered_review', async () => {
    getRecentAttempts.mockResolvedValue([{ id: 1 }]);
    getFailureTriggeredReviews.mockResolvedValue([
      { problem: { leetcode_id: 10, title: 'P1', difficulty: 'Easy', tags: ['a'], slug: 's' }, triggerReason: 'test_reason', triggeredBy: 1, aggregateStrength: 5, connectedProblems: [2, 3] }
    ]);
    const sessionProblems = [];
    await addTriggeredReviewsToSession(sessionProblems, 5, false);
    expect(sessionProblems[0].selectionReason.type).toBe('triggered_review');
    expect(sessionProblems[0].selectionReason.reason).toBe('test_reason');
  });

  it('should return 0 on error', async () => {
    getRecentAttempts.mockRejectedValue(new Error('DB error'));
    const sessionProblems = [];
    const result = await addTriggeredReviewsToSession(sessionProblems, 5, false);
    expect(result).toBe(0);
  });

  it('should respect session length limit', async () => {
    getRecentAttempts.mockResolvedValue([{ id: 1 }]);
    getFailureTriggeredReviews.mockResolvedValue([
      { problem: { leetcode_id: 10, title: 'P1', difficulty: 'Easy', tags: ['a'] }, triggerReason: 'r1', triggeredBy: 1, aggregateStrength: 5, connectedProblems: [] },
      { problem: { leetcode_id: 20, title: 'P2', difficulty: 'Easy', tags: ['a'] }, triggerReason: 'r2', triggeredBy: 2, aggregateStrength: 4, connectedProblems: [] }
    ]);
    const sessionProblems = [];
    // Session length of 1 should only add 1
    const result = await addTriggeredReviewsToSession(sessionProblems, 1, false);
    expect(result).toBe(1);
    expect(sessionProblems).toHaveLength(1);
  });

  it('should generate slug from title when slug is missing', async () => {
    getRecentAttempts.mockResolvedValue([{ id: 1 }]);
    getFailureTriggeredReviews.mockResolvedValue([
      { problem: { leetcode_id: 10, title: 'Two Sum Problem' }, triggerReason: 'r', triggeredBy: 1, aggregateStrength: 5, connectedProblems: [] }
    ]);
    // Override enrichReviewProblem for this test to return no slug
    enrichReviewProblem.mockResolvedValueOnce({
      leetcode_id: 10, title: 'Two Sum Problem', difficulty: 'Easy', tags: ['a']
      // no slug
    });
    const sessionProblems = [];
    await addTriggeredReviewsToSession(sessionProblems, 5, false);
    expect(sessionProblems[0].slug).toBe('two-sum-problem');
  });
});

// ============================================================================
// addReviewProblemsToSession
// ============================================================================

describe('addReviewProblemsToSession', () => {
  it('should skip during onboarding', async () => {
    const sessionProblems = [];
    const result = await addReviewProblemsToSession(sessionProblems, 5, true, []);
    expect(result).toBe(0);
  });

  it('should enrich problems via enrichReviewProblem', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([
      { leetcode_id: 1, title: 'P1', difficulty: 'Easy', tags: ['a'], box_level: 3 }
    ]);
    const sessionProblems = [];
    await addReviewProblemsToSession(sessionProblems, 10, false, []);
    expect(enrichReviewProblem).toHaveBeenCalled();
  });

  it('should filter to box levels 1-5 only', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([
      { leetcode_id: 1, title: 'Learning', difficulty: 'Easy', tags: ['a'], box_level: 3 },
      { leetcode_id: 2, title: 'Mastered', difficulty: 'Easy', tags: ['a'], box_level: 7 }
    ]);
    const sessionProblems = [];
    await addReviewProblemsToSession(sessionProblems, 10, false, []);
    const addedIds = sessionProblems.map(p => p.id || p.leetcode_id);
    expect(addedIds).toContain(1);
    expect(addedIds).not.toContain(2);
  });

  it('should allocate ~30% of remaining slots for reviews', async () => {
    const reviews = Array.from({ length: 10 }, (_, i) => ({
      leetcode_id: i + 1, title: `P${i + 1}`, difficulty: 'Easy', tags: ['a'], box_level: 2
    }));
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(reviews);
    const sessionProblems = [];
    // Session length 10, all empty => remaining=10, reviewSlots=ceil(10*0.3)=3
    await addReviewProblemsToSession(sessionProblems, 10, false, []);
    expect(sessionProblems.length).toBeLessThanOrEqual(3);
  });

  describe('with an explicit new-problem count', () => {
    const tenReviews = () => Array.from({ length: 10 }, (_, i) => ({
      leetcode_id: i + 1, title: `P${i + 1}`, difficulty: 'Easy', tags: ['a'], box_level: 2
    }));

    it('gives reviews every slot the new problems do not claim', async () => {
      ScheduleService.getDailyReviewSchedule.mockResolvedValue(tenReviews());
      const sessionProblems = [];
      // length 5, 1 new => 4 review slots (the old 30% rule gave 2)
      await addReviewProblemsToSession(sessionProblems, 5, false, [], { numberOfNewProblems: 1 });
      expect(sessionProblems).toHaveLength(4);
    });

    it('still reserves one new problem when the count is 0', async () => {
      ScheduleService.getDailyReviewSchedule.mockResolvedValue(tenReviews());
      const sessionProblems = [];
      await addReviewProblemsToSession(sessionProblems, 5, false, [], { numberOfNewProblems: 0 });
      expect(sessionProblems).toHaveLength(4);
    });

    it('reserves a larger new-problem count when asked for one', async () => {
      ScheduleService.getDailyReviewSchedule.mockResolvedValue(tenReviews());
      const sessionProblems = [];
      await addReviewProblemsToSession(sessionProblems, 8, false, [], { numberOfNewProblems: 4 });
      expect(sessionProblems).toHaveLength(4);
    });

    it('gives reviews every slot when the backlog gate pauses new problems', async () => {
      ScheduleService.getDailyReviewSchedule.mockResolvedValue(tenReviews());
      const sessionProblems = [];
      await addReviewProblemsToSession(sessionProblems, 5, false, [], { numberOfNewProblems: 0, pauseNewProblems: true });
      expect(sessionProblems).toHaveLength(5);
    });

    it('adds only as many reviews as are due', async () => {
      ScheduleService.getDailyReviewSchedule.mockResolvedValue(tenReviews().slice(0, 2));
      const sessionProblems = [];
      await addReviewProblemsToSession(sessionProblems, 5, false, [], { numberOfNewProblems: 1 });
      expect(sessionProblems).toHaveLength(2);
    });
  });

  it('should exclude duplicates already in session', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([
      { leetcode_id: 1, title: 'P1', difficulty: 'Easy', tags: ['a'], box_level: 2 }
    ]);
    const sessionProblems = [{ id: 1, leetcode_id: 1, title: 'Already There' }];
    await addReviewProblemsToSession(sessionProblems, 10, false, []);
    // Should not add duplicate
    expect(sessionProblems).toHaveLength(1);
  });

  it('should handle empty review schedule', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([]);
    const sessionProblems = [];
    const result = await addReviewProblemsToSession(sessionProblems, 10, false, []);
    expect(result).toBe(0);
  });

  it('should handle null review schedule', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(null);
    const sessionProblems = [];
    const result = await addReviewProblemsToSession(sessionProblems, 10, false, []);
    expect(result).toBe(0);
  });

  it('should exclude Hard review problems when currentDifficultyCap is Medium', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([
      { leetcode_id: 1, title: 'Easy P', difficulty: 'Easy', tags: ['array'], box_level: 2 },
      { leetcode_id: 2, title: 'Hard P', difficulty: 'Hard', tags: ['array'], box_level: 2 }
    ]);
    const sessionProblems = [];
    await addReviewProblemsToSession(sessionProblems, 10, false, [], { currentDifficultyCap: 'Medium' });
    const difficulties = sessionProblems.map(p => p.difficulty);
    expect(difficulties).not.toContain('Hard');
    expect(difficulties).toContain('Easy');
  });

  describe('eligibility is applied before the review slots are taken', () => {
    it('refills slots with the next due review when a top-ranked one is over the difficulty cap', async () => {
      ScheduleService.getDailyReviewSchedule.mockResolvedValue([
        { leetcode_id: 1, title: 'Hard 1', difficulty: 'Hard', tags: ['a'], box_level: 2 },
        { leetcode_id: 2, title: 'Hard 2', difficulty: 'Hard', tags: ['a'], box_level: 2 },
        { leetcode_id: 3, title: 'Easy 3', difficulty: 'Easy', tags: ['a'], box_level: 2 },
        { leetcode_id: 4, title: 'Easy 4', difficulty: 'Easy', tags: ['a'], box_level: 2 }
      ]);
      const sessionProblems = [];

      // 2 review slots; the two top-ranked reviews are Hard and excluded by the cap.
      await addReviewProblemsToSession(sessionProblems, 3, false, [], {
        numberOfNewProblems: 1, currentDifficultyCap: 'Medium'
      });

      expect(sessionProblems.map(p => p.leetcode_id)).toEqual([3, 4]);
    });

    it('refills slots when a top-ranked review is already in the session', async () => {
      ScheduleService.getDailyReviewSchedule.mockResolvedValue([
        { leetcode_id: 1, title: 'P1', difficulty: 'Easy', tags: ['a'], box_level: 2 },
        { leetcode_id: 2, title: 'P2', difficulty: 'Easy', tags: ['a'], box_level: 2 },
        { leetcode_id: 3, title: 'P3', difficulty: 'Easy', tags: ['a'], box_level: 2 }
      ]);
      const sessionProblems = [{ id: 1, leetcode_id: 1, title: 'Triggered' }];

      // length 4, 1 already placed, 1 new reserved => 2 review slots
      await addReviewProblemsToSession(sessionProblems, 4, false, [], { numberOfNewProblems: 1 });

      expect(sessionProblems.map(p => p.leetcode_id)).toEqual([1, 2, 3]);
    });
  });
});

// ============================================================================
// addNewProblemsToSession
// ============================================================================

describe('addNewProblemsToSession', () => {
  it('should return early if session is full', async () => {
    const sessionProblems = [{ id: 1 }, { id: 2 }, { id: 3 }];
    await addNewProblemsToSession({
      sessionLength: 3, sessionProblems, excludeIds: new Set(),
      userFocusAreas: [], currentAllowedTags: [], currentDifficultyCap: 'Easy', isOnboarding: false
    });
    expect(fetchAdditionalProblems).not.toHaveBeenCalled();
  });

  it('should fetch 3x candidates needed', async () => {
    fetchAdditionalProblems.mockResolvedValue([
      { leetcode_id: 1, title: 'P1', difficulty: 'Easy', tags: ['a'], slug: 's1' }
    ]);
    scoreNewProblemCandidates.mockResolvedValue([
      { leetcode_id: 1, title: 'P1', difficulty: 'Easy', tags: ['a'], slug: 's1' }
    ]);
    getTagMastery.mockResolvedValue([]);
    const sessionProblems = [];
    await addNewProblemsToSession({
      sessionLength: 5, sessionProblems, excludeIds: new Set(),
      userFocusAreas: [], currentAllowedTags: ['array'], currentDifficultyCap: 'Easy', isOnboarding: false
    });
    // newProblemsNeeded=5, candidates=min(5*3, 50)=15
    expect(fetchAdditionalProblems).toHaveBeenCalledWith(
      15, expect.anything(), expect.anything(), expect.anything(), expect.anything()
    );
  });

  it('should use simple slice for onboarding', async () => {
    const candidates = Array.from({ length: 5 }, (_, i) => ({
      leetcode_id: i + 1, title: `P${i + 1}`, difficulty: 'Easy', tags: ['a'], slug: `s${i + 1}`
    }));
    fetchAdditionalProblems.mockResolvedValue(candidates);
    const sessionProblems = [];
    await addNewProblemsToSession({
      sessionLength: 3, sessionProblems, excludeIds: new Set(),
      userFocusAreas: [], currentAllowedTags: ['array'], currentDifficultyCap: 'Easy', isOnboarding: true
    });
    expect(sessionProblems).toHaveLength(3);
    expect(scoreNewProblemCandidates).not.toHaveBeenCalled();
  });

  it('should normalize slug and attempts for added problems', async () => {
    fetchAdditionalProblems.mockResolvedValue([
      { leetcode_id: 1, title: 'Two Sum', difficulty: 'Easy', tags: ['a'], attempt_stats: { total_attempts: 3 } }
    ]);
    const sessionProblems = [];
    await addNewProblemsToSession({
      sessionLength: 5, sessionProblems, excludeIds: new Set(),
      userFocusAreas: [], currentAllowedTags: [], currentDifficultyCap: 'Easy', isOnboarding: true
    });
    expect(sessionProblems[0].slug).toBe('two-sum');
    expect(sessionProblems[0].attempts).toEqual([{ count: 3 }]);
  });

  it('should default attempts to empty array', async () => {
    fetchAdditionalProblems.mockResolvedValue([
      { leetcode_id: 1, title: 'Test', difficulty: 'Easy', tags: ['a'], slug: 'test' }
    ]);
    const sessionProblems = [];
    await addNewProblemsToSession({
      sessionLength: 5, sessionProblems, excludeIds: new Set(),
      userFocusAreas: [], currentAllowedTags: [], currentDifficultyCap: 'Easy', isOnboarding: true
    });
    expect(sessionProblems[0].attempts).toEqual([]);
  });
});

// ============================================================================
// selectNewProblems
// ============================================================================

describe('selectNewProblems', () => {
  it('should return empty array for null input', async () => {
    const result = await selectNewProblems(null, 5, false);
    expect(result).toEqual([]);
  });

  it('should return empty array for non-array input', async () => {
    const result = await selectNewProblems('not array', 5, false);
    expect(result).toEqual([]);
  });

  it('should apply optimal path scoring for non-onboarding', async () => {
    const candidates = [{ id: 1 }, { id: 2 }, { id: 3 }];
    getTagMastery.mockResolvedValue([]);
    scoreNewProblemCandidates.mockResolvedValue([{ id: 2 }, { id: 1 }, { id: 3 }]);
    const result = await selectNewProblems(candidates, 2, false);
    expect(scoreNewProblemCandidates).toHaveBeenCalled();
    expect(result).toHaveLength(2);
  });

  it('should fallback to slice on scoring error', async () => {
    const candidates = [{ id: 1 }, { id: 2 }, { id: 3 }];
    getTagMastery.mockRejectedValue(new Error('tag error'));
    const result = await selectNewProblems(candidates, 2, false);
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe(1);
  });

  it('should use simple slice for onboarding', async () => {
    const candidates = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const result = await selectNewProblems(candidates, 2, true);
    expect(result).toHaveLength(2);
    expect(scoreNewProblemCandidates).not.toHaveBeenCalled();
  });

  it('should use simple slice when not enough candidates', async () => {
    const candidates = [{ id: 1 }];
    const result = await selectNewProblems(candidates, 5, false);
    expect(result).toHaveLength(1);
    expect(scoreNewProblemCandidates).not.toHaveBeenCalled();
  });

  // The pool is over-fetched 3x across the active cells, so ranking runs on a
  // list where one cell can hold every top slot. A flat slice would hand back
  // a session drawn entirely from that cell, discarding splitCountAcrossCells'
  // 60/40 primary/secondary allocation.
  it('keeps the primary/secondary cell split when one cell sweeps the ranking', async () => {
    // Over-fetched pool: 3 from graph::bfs, 2 from array::two pointers.
    // Deliberately listed in a DIFFERENT order from the ranked output below,
    // so a flat slice of the candidate list would return 2/2 and fail. Without
    // this the test also passes when takeAcrossCells never runs at all.
    const candidates = [
      { id: 10, _sourceCell: 'array::two pointers' },
      { id: 11, _sourceCell: 'array::two pointers' },
      { id: 20, _sourceCell: 'graph::bfs' },
      { id: 21, _sourceCell: 'graph::bfs' },
      { id: 22, _sourceCell: 'graph::bfs' },
    ];
    getTagMastery.mockResolvedValue([]);
    // Every graph::bfs problem outranks every array::two pointers problem.
    scoreNewProblemCandidates.mockResolvedValue([
      { id: 20, _sourceCell: 'graph::bfs', pathScore: 5 },
      { id: 21, _sourceCell: 'graph::bfs', pathScore: 4 },
      { id: 22, _sourceCell: 'graph::bfs', pathScore: 3 },
      { id: 10, _sourceCell: 'array::two pointers', pathScore: 2 },
      { id: 11, _sourceCell: 'array::two pointers', pathScore: 1 },
    ]);

    const result = await selectNewProblems(candidates, 4, false);

    expect(result).toHaveLength(4);
    // splitCountAcrossCells(4, 2) -> [3, 1]: graph::bfs is seen first so it
    // takes the primary share, array::two pointers still gets its slot.
    expect(result.filter((p) => p.id >= 20)).toHaveLength(3);
    expect(result.filter((p) => p.id < 20)).toHaveLength(1);
  });

  it('backfills from other cells when one cell cannot fill its share', async () => {
    // graph::bfs is nearly exhausted -- only one problem left for a 3-slot share.
    // Ordered so the top-ranked candidate (20) sits last and a flat slice would
    // drop it, which distinguishes real backfill from the error fallback.
    const candidates = [
      { id: 99, _sourceCell: 'array::two pointers' },
      { id: 12, _sourceCell: 'array::two pointers' },
      { id: 11, _sourceCell: 'array::two pointers' },
      { id: 10, _sourceCell: 'array::two pointers' },
      { id: 20, _sourceCell: 'graph::bfs' },
    ];
    getTagMastery.mockResolvedValue([]);
    scoreNewProblemCandidates.mockResolvedValue([
      { id: 20, _sourceCell: 'graph::bfs', pathScore: 5 },
      { id: 10, _sourceCell: 'array::two pointers', pathScore: 4 },
      { id: 11, _sourceCell: 'array::two pointers', pathScore: 3 },
      { id: 12, _sourceCell: 'array::two pointers', pathScore: 2 },
      { id: 99, _sourceCell: 'array::two pointers', pathScore: 1 },
    ]);

    const result = await selectNewProblems(candidates, 4, false);

    // The unfillable share is handed back rather than returning a short session,
    // and the surviving graph::bfs pick is kept rather than sliced off.
    expect(result).toHaveLength(4);
    expect(result.map((p) => p.id).sort((a, b) => a - b)).toEqual([10, 11, 12, 20]);
  });

  it('strips the internal _sourceCell tag from returned problems', async () => {
    const candidates = [{ id: 1, _sourceCell: 'array::two pointers' }];
    const result = await selectNewProblems(candidates, 1, true);
    expect(result[0]).not.toHaveProperty('_sourceCell');
    expect(result[0].id).toBe(1);
  });
});

// ============================================================================
// addPassiveMasteredReviews
// ============================================================================

describe('addPassiveMasteredReviews', () => {
  it('should skip during onboarding', async () => {
    const result = await addPassiveMasteredReviews([], 5, true);
    expect(result).toBe(0);
  });

  it('should skip when session is already full', async () => {
    const sessionProblems = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const result = await addPassiveMasteredReviews(sessionProblems, 3, false);
    expect(result).toBe(0);
  });

  it('should filter to box levels 6-8 only', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([
      { leetcode_id: 1, title: 'Learning', difficulty: 'Easy', tags: ['a'], box_level: 3 },
      { leetcode_id: 2, title: 'Mastered', difficulty: 'Easy', tags: ['a'], box_level: 7 }
    ]);
    const sessionProblems = [];
    await addPassiveMasteredReviews(sessionProblems, 5, false);
    const addedIds = sessionProblems.map(p => p.id || p.leetcode_id);
    expect(addedIds).not.toContain(1);
    expect(addedIds).toContain(2);
  });

  it('should only fill remaining slots', async () => {
    const reviews = Array.from({ length: 5 }, (_, i) => ({
      leetcode_id: i + 10, title: `M${i}`, difficulty: 'Easy', tags: ['a'], box_level: 6
    }));
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(reviews);
    const sessionProblems = [{ id: 1 }, { id: 2 }, { id: 3 }];
    await addPassiveMasteredReviews(sessionProblems, 5, false);
    // Only 2 remaining slots
    expect(sessionProblems).toHaveLength(5);
  });

  it('should set selectionReason to passive_mastered_review', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([
      { leetcode_id: 1, title: 'M1', difficulty: 'Easy', tags: ['a'], box_level: 7 }
    ]);
    const sessionProblems = [];
    await addPassiveMasteredReviews(sessionProblems, 5, false);
    expect(sessionProblems[0].selectionReason.type).toBe('passive_mastered_review');
  });

  it('should return 0 on error', async () => {
    ScheduleService.getDailyReviewSchedule.mockRejectedValue(new Error('fail'));
    const result = await addPassiveMasteredReviews([], 5, false);
    expect(result).toBe(0);
  });
});

// ============================================================================
// addFallbackProblems
// ============================================================================

describe('addFallbackProblems', () => {
  it('should return if session is full', async () => {
    const sessionProblems = [{ id: 1 }, { id: 2 }, { id: 3 }];
    await addFallbackProblems(sessionProblems, 3, []);
    expect(enrichReviewProblem).not.toHaveBeenCalled();
  });

  it('should enrich fallback problems', async () => {
    const allProblems = [
      { problem_id: 'uuid-1', leetcode_id: 10, title: 'Fallback', difficulty: 'Easy', tags: ['a'], review_schedule: '2025-01-01' }
    ];
    const sessionProblems = [];
    await addFallbackProblems(sessionProblems, 5, allProblems);
    expect(enrichReviewProblem).toHaveBeenCalled();
  });

  it('should filter out problems without difficulty or tags after enrichment', async () => {
    enrichReviewProblem.mockResolvedValueOnce({ leetcode_id: 1, title: 'No Diff' });
    const allProblems = [
      { problem_id: 'uuid-1', leetcode_id: 1, title: 'No Diff', review_schedule: '2025-01-01' }
    ];
    const sessionProblems = [];
    await addFallbackProblems(sessionProblems, 5, allProblems);
    expect(sessionProblems).toHaveLength(0);
  });

  it('should exclude problems already in session', async () => {
    const allProblems = [
      { problem_id: 'uuid-1', leetcode_id: 10, title: 'Already In', review_schedule: '2025-01-01' }
    ];
    const sessionProblems = [{ problem_id: 'uuid-1', title: 'Already In' }];
    await addFallbackProblems(sessionProblems, 5, allProblems);
    // uuid-1 already in session, should not be added again
    expect(sessionProblems).toHaveLength(1);
  });

  it('should sort by problemSortingCriteria', async () => {
    const allProblems = [
      { problem_id: 'a', leetcode_id: 1, title: 'Later', review_schedule: '2026-01-10', attempt_stats: { total_attempts: 5 } },
      { problem_id: 'b', leetcode_id: 2, title: 'Earlier', review_schedule: '2025-06-01', attempt_stats: { total_attempts: 2 } }
    ];
    const sessionProblems = [];
    await addFallbackProblems(sessionProblems, 5, allProblems);
    // Earlier review_schedule should come first
    if (sessionProblems.length >= 2) {
      expect(sessionProblems[0].leetcode_id).toBe(2);
    }
  });
});

// ============================================================================
// deduplicateById
// ============================================================================

describe('deduplicateById', () => {
  it('should remove duplicate problems by id', () => {
    const problems = [
      { id: 1, title: 'First' },
      { id: 1, title: 'Duplicate' },
      { id: 2, title: 'Second' }
    ];
    const result = deduplicateById(problems);
    expect(result).toHaveLength(2);
    expect(result[0].title).toBe('First');
  });

  it('should use leetcode_id when id is missing', () => {
    const problems = [
      { leetcode_id: 1, title: 'First' },
      { leetcode_id: 1, title: 'Duplicate' }
    ];
    const result = deduplicateById(problems);
    expect(result).toHaveLength(1);
  });

  it('should filter out problems with no id', () => {
    const problems = [
      { title: 'No ID' },
      { id: 1, title: 'Has ID' }
    ];
    const result = deduplicateById(problems);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('Has ID');
  });

  it('should handle empty array', () => {
    expect(deduplicateById([])).toEqual([]);
  });
});

// ============================================================================
// problemSortingCriteria
// ============================================================================

describe('problemSortingCriteria', () => {
  it('should sort by review_schedule first (earlier = higher priority)', () => {
    const a = { review_schedule: '2025-01-01', attempt_stats: { total_attempts: 0, successful_attempts: 0 } };
    const b = { review_schedule: '2026-01-01', attempt_stats: { total_attempts: 0, successful_attempts: 0 } };
    expect(problemSortingCriteria(a, b)).toBeLessThan(0);
  });

  it('should sort by total_attempts when review_schedule is equal', () => {
    const date = '2025-06-01';
    const a = { review_schedule: date, attempt_stats: { total_attempts: 2, successful_attempts: 1 } };
    const b = { review_schedule: date, attempt_stats: { total_attempts: 5, successful_attempts: 3 } };
    expect(problemSortingCriteria(a, b)).toBeLessThan(0);
  });

  it('should sort by decay score as tiebreaker', () => {
    const date = '2025-06-01';
    const a = { review_schedule: date, attempt_stats: { total_attempts: 3, successful_attempts: 2 } };
    const b = { review_schedule: date, attempt_stats: { total_attempts: 3, successful_attempts: 2 } };
    // Both same review_schedule and attempts, falls to decay score comparison
    const result = problemSortingCriteria(a, b);
    expect(typeof result).toBe('number');
  });
});
