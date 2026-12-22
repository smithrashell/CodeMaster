/**
 * InterviewService tests.
 *
 * External dependencies (StorageService, DB stores, dashboardService) are
 * mocked; the DS×Technique data (pattern_stats / node_mastery) is real, since
 * readiness and criteria are now defined in terms of real cells.
 *
 * Transfer-metric maths lives in interviewTransferMetrics.js and is covered by
 * its own suite — only the delegation is checked here.
 */

// ---------------------------------------------------------------------------
// 1. Mocks (hoisted before imports)
// ---------------------------------------------------------------------------
jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    log: jest.fn(),
  },
}));

jest.mock('../../storage/storageService.js', () => ({
  StorageService: {
    getSettings: jest.fn().mockResolvedValue({ sessionLength: 5 }),
    setSettings: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../../db/stores/tag_mastery.js', () => ({
  getTagMastery: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../db/stores/sessions.js', () => ({
  getSessionPerformance: jest.fn().mockResolvedValue({ accuracy: 0 }),
}));

// Only getAllCellProgress is stubbed — interviewCellHelpers imports
// availableDifficulties from this same module for its difficulty targeting,
// and that has to stay real.
jest.mock('../../../db/stores/cell_progress.js', () => ({
  ...jest.requireActual('../../../db/stores/cell_progress.js'),
  getAllCellProgress: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../../app/services/dashboard/dashboardService.js', () => ({
  getInterviewAnalyticsData: jest.fn().mockResolvedValue({
    metrics: null,
    analytics: [],
  }),
}));

// ---------------------------------------------------------------------------
// 2. Imports (run after mocks are applied)
// ---------------------------------------------------------------------------
import { InterviewService } from '../interviewService.js';
import { StorageService } from '../../storage/storageService.js';
import { getTagMastery } from '../../../db/stores/tag_mastery.js';
import { getAllCellProgress } from '../../../db/stores/cell_progress.js';
import { getSessionPerformance } from '../../../db/stores/sessions.js';
import { getInterviewAnalyticsData } from '../../../../app/services/dashboard/dashboardService.js';

/** A tag_mastery node record in the real (snake_case) store shape. */
const node = (tag, { mastered = false, attempts = 10, successes = 8, problems = null } = {}) => ({
  tag,
  mastered,
  total_attempts: attempts,
  successful_attempts: successes,
  attempted_problem_ids: problems ?? Array.from({ length: attempts }, (_, i) => `${tag}-${i}`),
});

describe('InterviewService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getAllCellProgress.mockResolvedValue([]);
  });

  // =========================================================================
  // INTERVIEW_CONFIGS
  // =========================================================================
  describe('INTERVIEW_CONFIGS', () => {
    it('should define standard, interview-like, and full-interview modes', () => {
      expect(InterviewService.INTERVIEW_CONFIGS).toHaveProperty('standard');
      expect(InterviewService.INTERVIEW_CONFIGS).toHaveProperty('interview-like');
      expect(InterviewService.INTERVIEW_CONFIGS).toHaveProperty('full-interview');
    });

    it('standard mode should have null session length and full support', () => {
      const config = InterviewService.INTERVIEW_CONFIGS.standard;
      expect(config.sessionLength).toBeNull();
      expect(config.uiMode).toBe('full-support');
    });

    it('interview-like mode should have pressure but no hard cutoff', () => {
      const config = InterviewService.INTERVIEW_CONFIGS['interview-like'];
      expect(config.timing.pressure).toBe(true);
      expect(config.timing.hardCutoff).toBe(false);
      expect(config.hints.max).toBe(2);
    });

    it('full-interview mode should have hard cutoff and no hints', () => {
      const config = InterviewService.INTERVIEW_CONFIGS['full-interview'];
      expect(config.timing.hardCutoff).toBe(true);
      expect(config.hints.max).toBe(0);
      expect(config.uiMode).toBe('minimal-clean');
    });
  });

  describe('getInterviewConfig', () => {
    it('should return config for valid mode', () => {
      expect(InterviewService.getInterviewConfig('full-interview').hints.max).toBe(0);
    });

    it('should return standard config for unknown mode', () => {
      expect(InterviewService.getInterviewConfig('nonsense')).toBe(
        InterviewService.INTERVIEW_CONFIGS.standard
      );
    });
  });

  // =========================================================================
  // assessInterviewReadiness — gated on CELLS, not on a count of tag records
  // =========================================================================
  describe('assessInterviewReadiness', () => {
    /** cell_progress records — the only real evidence a cell has been worked in. */
    const practiced = (...cells) => cells.map((cell) => ({ cell, total_attempts: 6 }));
    const threeCells = practiced('array::two pointers', 'array::sliding window', 'array::sorting');

    it('unlocks interview-like once accuracy and practiced cells both clear', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0.8 });
      getTagMastery.mockResolvedValue([node('array', { mastered: true, attempts: 30 })]);
      getAllCellProgress.mockResolvedValue(threeCells);

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.interviewLikeUnlocked).toBe(true);
      expect(result.metrics.accuracy).toBe(0.8);
      expect(result.metrics.practicedCellCount).toBe(3);
    });

    it('keeps interview-like locked when recent accuracy is under 70%', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0.5 });
      getTagMastery.mockResolvedValue([node('array', { mastered: true, attempts: 30 })]);
      getAllCellProgress.mockResolvedValue(threeCells);

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.interviewLikeUnlocked).toBe(false);
      expect(result.reasoning).toContain('70%+');
    });

    it('does NOT unlock off one mastered node, which marks 27 cells near-mastery', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0.85 });
      // Mastering "array" alone puts 27 cells in the near-mastery bucket, none
      // of them attempted. Readiness counts cell_progress instead, so this
      // stays locked.
      getTagMastery.mockResolvedValue([node('array', { mastered: true, attempts: 30 })]);
      getAllCellProgress.mockResolvedValue(practiced('array::two pointers'));

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.interviewLikeUnlocked).toBe(false);
      expect(result.metrics.practicedCellCount).toBe(1);
      expect(result.reasoning).toContain('cells');
    });

    it('ignores cell_progress records with no attempts', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0.85 });
      getTagMastery.mockResolvedValue([node('array', { mastered: true, attempts: 30 })]);
      getAllCellProgress.mockResolvedValue([
        ...practiced('array::two pointers'),
        { cell: 'array::sorting', total_attempts: 0 },
        { cell: 'array::greedy', total_attempts: 0 },
      ]);

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.metrics.practicedCellCount).toBe(1);
      expect(result.interviewLikeUnlocked).toBe(false);
    });

    it('unlocks full-interview when accuracy, mastered cells and transfer all clear', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0.9 });
      getTagMastery.mockResolvedValue([
        node('array', { mastered: true, attempts: 40 }),
        node('two pointers', { mastered: true, attempts: 30 }),
        node('sliding window', { mastered: true, attempts: 30 }),
      ]);
      getAllCellProgress.mockResolvedValue(threeCells);

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.interviewLikeUnlocked).toBe(true);
      expect(result.metrics.masteredCellCount).toBeGreaterThanOrEqual(2);
      expect(result.fullInterviewUnlocked).toBe(true);
    });

    it('holds full-interview back on accuracy alone, naming the real number', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0.75 });
      getTagMastery.mockResolvedValue([
        node('array', { mastered: true, attempts: 40 }),
        node('two pointers', { mastered: true, attempts: 30 }),
        node('sliding window', { mastered: true, attempts: 30 }),
      ]);
      getAllCellProgress.mockResolvedValue(threeCells);

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.interviewLikeUnlocked).toBe(true);
      expect(result.fullInterviewUnlocked).toBe(false);
      expect(result.reasoning).toContain('75.0%');
    });

    // The Readiness Threshold setting was written by both settings pages and
    // read by nothing — full-interview was gated on a hardcoded 0.8/0.7.
    describe('interviewReadinessThreshold', () => {
      const readyNodes = [
        node('array', { mastered: true, attempts: 40 }),
        node('two pointers', { mastered: true, attempts: 30 }),
        node('sliding window', { mastered: true, attempts: 30 }),
      ];

      const assessWith = async ({ accuracy, threshold }) => {
        StorageService.getSettings.mockResolvedValue(
          threshold === undefined ? {} : { interviewReadinessThreshold: threshold }
        );
        getSessionPerformance.mockResolvedValue({ accuracy });
        getTagMastery.mockResolvedValue(readyNodes);
        getAllCellProgress.mockResolvedValue(threeCells);
        return InterviewService.assessInterviewReadiness();
      };

      it('keeps full-interview locked when the configured bar is above current accuracy', async () => {
        const result = await assessWith({ accuracy: 0.9, threshold: 0.95 });

        expect(result.fullInterviewUnlocked).toBe(false);
        expect(result.reasoning).toContain('95%+');
        expect(result.reasoning).toContain('90.0%');
      });

      it('unlocks full-interview at an accuracy the default bar would have refused', async () => {
        expect((await assessWith({ accuracy: 0.75 })).fullInterviewUnlocked).toBe(false);
        expect((await assessWith({ accuracy: 0.75, threshold: 0.7 })).fullInterviewUnlocked).toBe(true);
      });

      it('clamps a bar below interview-like\'s own, so full can never be the easier unlock', async () => {
        const result = await assessWith({ accuracy: 0.9, threshold: 0.4 });

        expect(result.metrics.readinessThreshold).toBe(0.7);
      });

      it('defaults to 0.8 when settings carry no threshold', async () => {
        const result = await assessWith({ accuracy: 0.9 });

        expect(result.metrics.readinessThreshold).toBe(0.8);
      });

      it('reports the requirement counts the UI pairs its numbers against', async () => {
        const result = await assessWith({ accuracy: 0.9, threshold: 0.85 });

        expect(result.metrics.readinessThreshold).toBe(0.85);
        expect(result.metrics.masteredCellsRequired).toBe(2);
        expect(result.metrics.practicedCellsRequired).toBe(3);
      });
    });

    it('holds full-interview back when only one cell is fully mastered', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0.95 });
      getTagMastery.mockResolvedValue([
        node('array', { mastered: true, attempts: 40 }),
        node('two pointers', { mastered: true, attempts: 30 }),
      ]);
      getAllCellProgress.mockResolvedValue(threeCells);

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.metrics.masteredCellCount).toBe(1);
      expect(result.fullInterviewUnlocked).toBe(false);
      expect(result.reasoning).toContain('mastered cells');
    });

    it('fails closed on error: nothing unlocks when readiness cannot be assessed', async () => {
      getSessionPerformance.mockRejectedValue(new Error('DB error'));

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.interviewLikeUnlocked).toBe(false);
      expect(result.fullInterviewUnlocked).toBe(false);
      expect(result.reasoning).toContain('Could not check');
    });

    it('should handle null tagMastery', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0.8 });
      getTagMastery.mockResolvedValue(null);

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.metrics.practicedCellCount).toBe(0);
      expect(result.metrics.masteredCellCount).toBe(0);
    });

    it('should handle missing accuracy in performance data', async () => {
      getSessionPerformance.mockResolvedValue({});
      getTagMastery.mockResolvedValue([]);

      const result = await InterviewService.assessInterviewReadiness();

      expect(result.metrics.accuracy).toBe(0);
    });
  });

  // =========================================================================
  // calculateCurrentTransferReadiness
  // =========================================================================
  describe('calculateCurrentTransferReadiness', () => {
    it('should return 0 when no problems have been attempted', () => {
      expect(
        InterviewService.calculateCurrentTransferReadiness([
          { tag: 'array', mastered: true, total_attempts: 0, attempted_problem_ids: [] },
        ])
      ).toBe(0);
    });

    it('should return 0 with empty array', () => {
      expect(InterviewService.calculateCurrentTransferReadiness([])).toBe(0);
    });

    it('should return 0 with undefined input', () => {
      expect(InterviewService.calculateCurrentTransferReadiness()).toBe(0);
    });

    it('reads snake_case attempted_problem_ids, not the camelCase fields the store never wrote', () => {
      // The old implementation summed `tm.totalAttempts`, which tag_mastery has
      // never written — it returned 0 here, and so could never unlock full
      // interview mode.
      const records = [
        node('array', { mastered: true, attempts: 30 }),
        node('two pointers', { mastered: true, attempts: 30 }),
      ];

      expect(InterviewService.calculateCurrentTransferReadiness(records)).toBeGreaterThan(0);
    });

    it('scores mastered nodes over ENGAGED nodes, not over every registered node', () => {
      const allMastered = [
        node('array', { mastered: true, attempts: 60 }),
        node('two pointers', { mastered: true, attempts: 60 }),
      ];
      const partiallyMastered = [
        node('array', { mastered: true, attempts: 60 }),
        node('two pointers', { mastered: false, attempts: 60 }),
      ];

      expect(InterviewService.calculateCurrentTransferReadiness(allMastered)).toBeGreaterThan(
        InterviewService.calculateCurrentTransferReadiness(partiallyMastered)
      );
    });

    it('ignores zero-attempt node records, which the recompute writes for every unpractised node', () => {
      const engagedOnly = [node('array', { mastered: true, attempts: 60 })];
      const withZeroFilled = [
        ...engagedOnly,
        { tag: 'monotonic queue', mastered: false, total_attempts: 0, attempted_problem_ids: [] },
        { tag: 'bitmask', mastered: false, total_attempts: 0, attempted_problem_ids: [] },
      ];

      expect(InterviewService.calculateCurrentTransferReadiness(withZeroFilled)).toBe(
        InterviewService.calculateCurrentTransferReadiness(engagedOnly)
      );
    });

    it('rises monotonically as more nodes are mastered', () => {
      const scores = [0, 1, 2].map((masteredCount) =>
        InterviewService.calculateCurrentTransferReadiness([
          node('array', { mastered: masteredCount > 0, attempts: 60 }),
          node('two pointers', { mastered: masteredCount > 1, attempts: 60 }),
        ])
      );

      expect(scores[1]).toBeGreaterThan(scores[0]);
      expect(scores[2]).toBeGreaterThan(scores[1]);
    });

    it('caps the experience term at the 50-distinct-problem target', () => {
      const fifty = node('array', { mastered: true, attempts: 50 });
      const twoHundred = node('array', { mastered: true, attempts: 200 });

      expect(InterviewService.calculateCurrentTransferReadiness([fifty])).toBeCloseTo(
        InterviewService.calculateCurrentTransferReadiness([twoHundred])
      );
    });

    it('counts DISTINCT problems, so chain fan-out cannot inflate experience', () => {
      // One problem, credited to two nodes — this is exactly what summing
      // total_attempts across node records would have double counted.
      const sharedProblem = [
        { tag: 'array', mastered: true, total_attempts: 1, attempted_problem_ids: [1] },
        { tag: 'two pointers', mastered: true, total_attempts: 1, attempted_problem_ids: [1] },
      ];

      const score = InterviewService.calculateCurrentTransferReadiness(sharedProblem);
      // Both nodes engaged and mastered -> ratio 1.0 * 0.7, plus experience of
      // exactly ONE distinct problem, not the two a total_attempts sum would see.
      expect(score).toBeCloseTo(0.7 + (1 / 50) * 0.3, 5);
    });
  });

  // =========================================================================
  // createInterviewSession
  // =========================================================================
  describe('createInterviewSession', () => {
    it('should create standard session using adaptive length', async () => {
      StorageService.getSettings.mockResolvedValue({ sessionLength: 7 });
      getTagMastery.mockResolvedValue([node('array', { mastered: true })]);

      const result = await InterviewService.createInterviewSession('standard');

      expect(result.sessionType).toBe('standard');
      expect(result.sessionLength).toBe(7);
      expect(result.selectionCriteria).toBeDefined();
      expect(result.interviewMetrics).toBeDefined();
      expect(result.createdAt).toBeDefined();
    });

    it('should create interview-like session with random length in range', async () => {
      StorageService.getSettings.mockResolvedValue({});
      getTagMastery.mockResolvedValue([]);

      const result = await InterviewService.createInterviewSession('interview-like');

      expect(result.sessionType).toBe('interview-like');
      expect(result.sessionLength).toBeGreaterThanOrEqual(3);
      expect(result.sessionLength).toBeLessThanOrEqual(5);
    });

    it('should create full-interview session', async () => {
      StorageService.getSettings.mockResolvedValue({});
      getTagMastery.mockResolvedValue([]);

      const result = await InterviewService.createInterviewSession('full-interview');

      expect(result.sessionType).toBe('full-interview');
      expect(result.sessionLength).toBeGreaterThanOrEqual(3);
      expect(result.sessionLength).toBeLessThanOrEqual(4);
    });

    it('reads cell_progress so criteria can target each cell at its own tier', async () => {
      StorageService.getSettings.mockResolvedValue({});
      getTagMastery.mockResolvedValue([node('array', { mastered: true })]);
      getAllCellProgress.mockResolvedValue([
        { cell: 'array::two pointers', current_difficulty: 'hard' },
      ]);

      const result = await InterviewService.createInterviewSession('interview-like');

      expect(getAllCellProgress).toHaveBeenCalled();
      expect(result.selectionCriteria.difficultyTargets.get('array::two pointers')).toBe('hard');
    });

    it('should throw on timeout error from getTagMastery', async () => {
      StorageService.getSettings.mockResolvedValue({ sessionLength: 5 });
      getTagMastery.mockRejectedValue(new Error('InterviewService.createInterviewSession timed out after 8000ms'));

      await expect(
        InterviewService.createInterviewSession('interview-like')
      ).rejects.toThrow('Interview session creation timed out');
    });

    it('should return fallback session on generic error', async () => {
      StorageService.getSettings.mockResolvedValue({ sessionLength: 5 });
      getTagMastery.mockRejectedValue(new Error('DB connection failed'));

      const result = await InterviewService.createInterviewSession('standard');

      expect(result.fallbackMode).toBe(true);
      expect(result.selectionCriteria.difficulty).toBe('adaptive');
    });

    it('should use default sessionLength when settings lack it', async () => {
      StorageService.getSettings.mockResolvedValue({});
      getTagMastery.mockResolvedValue([]);

      const result = await InterviewService.createInterviewSession('standard');

      expect(result.sessionLength).toBe(5);
    });
  });

  // =========================================================================
  // buildInterviewProblemCriteria
  // =========================================================================
  describe('buildInterviewProblemCriteria', () => {
    const masteredPair = [
      node('array', { mastered: true, attempts: 20 }),
      node('backtracking', { mastered: true, attempts: 15 }),
      node('greedy', { mastered: false, attempts: 5, successes: 3 }),
    ];

    it('should return adaptive criteria for standard mode', () => {
      const config = InterviewService.getInterviewConfig('standard');
      const result = InterviewService.buildInterviewProblemCriteria('standard', config, masteredPair);

      expect(result.difficulty).toBe('adaptive');
      expect(result.reviewRatio).toBe(0.4);
      expect(result.allowedCells).toContain('array::backtracking');
      expect(result.allowedCells).toContain('array::greedy');
      expect(result.allowedCells).not.toContain('binary tree::depth-first search');
    });

    it('should return balanced criteria for interview-like mode', () => {
      const config = InterviewService.getInterviewConfig('interview-like');
      const result = InterviewService.buildInterviewProblemCriteria('interview-like', config, masteredPair);

      expect(result.difficulty).toBe('balanced');
      expect(result.reviewRatio).toBe(0);
      expect(result.problemMix).toBeDefined();
      expect(result.masteredCells).toContain('array::backtracking');
      expect(result.nearMasteryCells).toContain('array::greedy');
    });

    it('sources the stretch bucket from adjacency, not from leftovers', () => {
      const config = InterviewService.getInterviewConfig('interview-like');
      const result = InterviewService.buildInterviewProblemCriteria('interview-like', config, masteredPair);

      expect(result.stretchCells.length).toBeGreaterThan(0);
      // A stretch cell is a real neighbour of a known cell, and is never
      // double-counted in the buckets it stretches away from.
      const known = new Set([...result.masteredCells, ...result.nearMasteryCells]);
      result.stretchCells.forEach((cell) => expect(known.has(cell)).toBe(false));
      expect(result.allowedCells).toEqual(
        expect.arrayContaining([...result.stretchCells])
      );
    });

    it('targets each allowed cell at its cell_progress difficulty', () => {
      const config = InterviewService.getInterviewConfig('interview-like');
      const result = InterviewService.buildInterviewProblemCriteria(
        'interview-like', config, masteredPair,
        [{ cell: 'array::backtracking', current_difficulty: 'hard' }]
      );

      expect(result.difficultyTargets.get('array::backtracking')).toBe('hard');
      // A cell with no progress record falls back to its lowest populated tier.
      expect(result.difficultyTargets.get('array::greedy')).toBe('easy');
    });

    it('should handle empty tagMastery', () => {
      const config = InterviewService.getInterviewConfig('interview-like');
      const result = InterviewService.buildInterviewProblemCriteria('interview-like', config, []);

      expect(result.masteredCells).toEqual([]);
      expect(result.nearMasteryCells).toEqual([]);
      expect(result.stretchCells).toEqual([]);
      expect(result.allowedCells).toEqual([]);
    });

    it('should handle undefined tagMastery', () => {
      const config = InterviewService.getInterviewConfig('standard');
      const result = InterviewService.buildInterviewProblemCriteria('standard', config);

      expect(result.allowedCells).toEqual([]);
    });
  });

  // =========================================================================
  // Metrics delegation
  // =========================================================================
  describe('initializeInterviewMetrics', () => {
    it('returns the persistable empty shape', () => {
      const metrics = InterviewService.initializeInterviewMetrics();

      expect(metrics.transferReadinessScore).toBeNull();
      expect(metrics.nodePerformance).toEqual([]);
      expect(metrics.cellPerformance).toEqual([]);
      expect(metrics.feedbackGenerated).toEqual({ strengths: [], improvements: [], nextActions: [] });
    });

    it('uses plain arrays, so the shape survives an IndexedDB round trip as JSON', () => {
      const metrics = InterviewService.initializeInterviewMetrics();
      expect(JSON.parse(JSON.stringify(metrics))).toEqual(metrics);
    });
  });

  describe('calculateTransferMetrics', () => {
    it('returns the empty shape for no attempts', () => {
      expect(InterviewService.calculateTransferMetrics([]).transferReadinessScore).toBeNull();
    });

    it('scores real attempts', () => {
      const result = InterviewService.calculateTransferMetrics([
        { leetcode_id: 1, success: true, time_spent: 300, interviewSignals: { hintsUsed: 0 } },
      ]);

      expect(result.transferReadinessScore).toBeGreaterThan(0);
      expect(result.overallMetrics.transferAccuracy).toBe(1);
    });
  });

  // =========================================================================
  // isModeAllowed (Full Interview lock)
  // =========================================================================
  describe('isModeAllowed', () => {
    beforeEach(() => {
      StorageService.getSettings.mockResolvedValue({});
      getTagMastery.mockResolvedValue([]);
      getAllCellProgress.mockResolvedValue([]);
    });

    it('never locks standard or interview-like', async () => {
      getSessionPerformance.mockResolvedValue({ accuracy: 0 });

      expect(await InterviewService.isModeAllowed('standard')).toEqual({ allowed: true, reasoning: null });
      expect(await InterviewService.isModeAllowed('interview-like')).toEqual({ allowed: true, reasoning: null });
    });

    it('locks full-interview for a learner with no attempts, and says why', async () => {
      getSessionPerformance.mockResolvedValue(null);

      const result = await InterviewService.isModeAllowed('full-interview');

      expect(result.allowed).toBe(false);
      expect(result.reasoning).toMatch(/accuracy/i);
    });

    it('locks full-interview when readiness cannot be assessed', async () => {
      getSessionPerformance.mockRejectedValue(new Error('DB error'));

      const result = await InterviewService.isModeAllowed('full-interview');

      expect(result.allowed).toBe(false);
    });
  });

  // =========================================================================
  // getInterviewInsightsForAdaptiveLearning
  // =========================================================================
  describe('getInterviewInsightsForAdaptiveLearning', () => {
    it('reads interviewMode as a string, so a real setting produces insights (it used to read `.enabled`)', async () => {
      getInterviewAnalyticsData.mockResolvedValue({
        metrics: { transferAccuracy: 0.4, avgSpeedDelta: 0, avgHintPressure: 0, nodePerformance: [] },
        analytics: [{ id: 1 }],
      });

      for (const mode of ['interview-like', 'full-interview']) {
        StorageService.getSettings.mockResolvedValue({ interviewMode: mode });
        const result = await InterviewService.getInterviewInsightsForAdaptiveLearning();
        expect(result.hasInterviewData).toBe(true);
        expect(result.recommendations.newProblemsAdjustment).toBe(-1);
      }
    });

    it('asks only for the last 30 days of interview analytics', async () => {
      StorageService.getSettings.mockResolvedValue({ interviewMode: 'interview-like' });
      getInterviewAnalyticsData.mockResolvedValue({ metrics: null, analytics: [] });

      await InterviewService.getInterviewInsightsForAdaptiveLearning();

      const { dateRange } = getInterviewAnalyticsData.mock.calls[0][0];
      const days = (Date.now() - new Date(dateRange.start).getTime()) / 86400000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThan(30.1);
    });

    it('should return no data when interview mode is disabled', async () => {
      StorageService.getSettings.mockResolvedValue({ interviewMode: 'disabled' });

      const result = await InterviewService.getInterviewInsightsForAdaptiveLearning();

      expect(result.hasInterviewData).toBe(false);
      expect(result.recommendations.sessionLengthAdjustment).toBe(0);
      expect(result.recommendations.focusNodesWeight).toBe(1.0);
    });

    it('should return no data when interview mode is not set', async () => {
      StorageService.getSettings.mockResolvedValue({});

      expect((await InterviewService.getInterviewInsightsForAdaptiveLearning()).hasInterviewData).toBe(false);
    });

    it('returns weak NODE ids, the vocabulary focus areas are selected in', async () => {
      StorageService.getSettings.mockResolvedValue({ interviewMode: 'full-interview' });
      getInterviewAnalyticsData.mockResolvedValue({
        metrics: {
          transferAccuracy: 0.7,
          avgSpeedDelta: 0.2,
          avgHintPressure: 0.5,
          nodePerformance: [
            { node: 'array', attempts: 5, transferAccuracy: 0.8 },
            { node: 'dynamic programming', attempts: 4, transferAccuracy: 0.4 },
          ],
        },
        analytics: [{ id: 1 }, { id: 2 }],
      });

      const result = await InterviewService.getInterviewInsightsForAdaptiveLearning();

      expect(result.hasInterviewData).toBe(true);
      expect(result.recentSessionCount).toBe(2);
      expect(result.transferAccuracy).toBe(0.7);
      expect(result.speedDelta).toBe(0.2);
      expect(result.recommendations.weakNodes).toContain('dynamic programming');
      expect(result.recommendations.weakNodes).not.toContain('array');
    });

    it('should return no data when no analytics sessions exist', async () => {
      StorageService.getSettings.mockResolvedValue({ interviewMode: 'full-interview' });
      getInterviewAnalyticsData.mockResolvedValue({ metrics: null, analytics: [] });

      expect((await InterviewService.getInterviewInsightsForAdaptiveLearning()).hasInterviewData).toBe(false);
    });

    it('should handle errors gracefully', async () => {
      StorageService.getSettings.mockRejectedValue(new Error('Settings error'));

      const result = await InterviewService.getInterviewInsightsForAdaptiveLearning();

      expect(result.hasInterviewData).toBe(false);
      expect(result.error).toBeDefined();
      expect(result.recommendations).toBeDefined();
    });
  });

  // =========================================================================
  // Adjustment calculation methods
  // =========================================================================
  describe('calculateSessionLengthAdjustment', () => {
    it('should return +1 for poor transfer accuracy', () => {
      expect(InterviewService.calculateSessionLengthAdjustment(0.5, 0.1)).toBe(1);
    });

    it('should return -1 for slow speed', () => {
      expect(InterviewService.calculateSessionLengthAdjustment(0.7, 0.5)).toBe(-1);
    });

    it('should return +1 for excellent performance', () => {
      expect(InterviewService.calculateSessionLengthAdjustment(0.9, 0.1)).toBe(1);
    });

    it('should return 0 for average performance', () => {
      expect(InterviewService.calculateSessionLengthAdjustment(0.7, 0.3)).toBe(0);
    });
  });

  describe('calculateDifficultyAdjustment', () => {
    it('should return -1 for poor accuracy', () => {
      expect(InterviewService.calculateDifficultyAdjustment(0.4)).toBe(-1);
    });

    it('should return +1 for excellent accuracy', () => {
      expect(InterviewService.calculateDifficultyAdjustment(0.95)).toBe(1);
    });

    it('should return 0 for average accuracy', () => {
      expect(InterviewService.calculateDifficultyAdjustment(0.7)).toBe(0);
    });
  });

  describe('calculateNewProblemsAdjustment', () => {
    it('should return -1 for poor transfer accuracy', () => {
      expect(InterviewService.calculateNewProblemsAdjustment(0.5, 0.1)).toBe(-1);
    });

    it('should return -1 for slow speed delta', () => {
      expect(InterviewService.calculateNewProblemsAdjustment(0.7, 0.5)).toBe(-1);
    });

    it('should return 0 for good performance', () => {
      expect(InterviewService.calculateNewProblemsAdjustment(0.8, 0.2)).toBe(0);
    });
  });

  describe('calculateFocusNodesWeight', () => {
    it('should return 1.0 for empty array', () => {
      expect(InterviewService.calculateFocusNodesWeight([])).toBe(1.0);
    });

    it('narrows focus when node transfer is poor', () => {
      expect(InterviewService.calculateFocusNodesWeight([
        { transferAccuracy: 0.4 }, { transferAccuracy: 0.3 },
      ])).toBe(0.7);
    });

    it('broadens focus when node transfer is strong', () => {
      expect(InterviewService.calculateFocusNodesWeight([
        { transferAccuracy: 0.9 }, { transferAccuracy: 0.85 },
      ])).toBe(1.3);
    });

    it('should return 1.0 for average transfer', () => {
      expect(InterviewService.calculateFocusNodesWeight([
        { transferAccuracy: 0.7 }, { transferAccuracy: 0.7 },
      ])).toBe(1.0);
    });
  });
});
