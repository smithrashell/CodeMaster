/**
 * Unit tests for recalibrationHelpers.js
 * Tests pure helper functions for decay processing, topic classification,
 * and diagnostic summary generation.
 */

// Mock logger first, before all other imports
jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

import {
  classifyTopics,
  createDiagnosticSummary,
} from '../recalibrationHelpers.js';

describe('recalibrationHelpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // -----------------------------------------------------------------------
  // classifyTopics
  // -----------------------------------------------------------------------
  describe('classifyTopics', () => {
    it('classifies topics above threshold as retained', () => {
      const topicPerformance = new Map([['arrays', { correct: 8, total: 10 }]]);

      const { topicsRetained, topicsForgotten } = classifyTopics(topicPerformance);

      expect(topicsRetained).toHaveLength(1);
      expect(topicsRetained[0]).toMatchObject({ tag: 'arrays', accuracy: 80 });
      expect(topicsForgotten).toHaveLength(0);
    });

    it('classifies topics below threshold as forgotten', () => {
      const topicPerformance = new Map([['trees', { correct: 3, total: 10 }]]);

      const { topicsRetained, topicsForgotten } = classifyTopics(topicPerformance);

      expect(topicsForgotten).toHaveLength(1);
      expect(topicsForgotten[0]).toMatchObject({ tag: 'trees', accuracy: 30 });
      expect(topicsRetained).toHaveLength(0);
    });

    it('uses custom threshold', () => {
      const topicPerformance = new Map([
        ['graphs', { correct: 6, total: 10 }], // 60% - above 0.5
        ['dp', { correct: 4, total: 10 }],     // 40% - below 0.5
      ]);

      const { topicsRetained, topicsForgotten } = classifyTopics(topicPerformance, 0.5);

      expect(topicsRetained).toHaveLength(1);
      expect(topicsRetained[0].tag).toBe('graphs');
      expect(topicsForgotten).toHaveLength(1);
      expect(topicsForgotten[0].tag).toBe('dp');
    });

    it('returns empty arrays for empty input', () => {
      const { topicsRetained, topicsForgotten } = classifyTopics(new Map());

      expect(topicsRetained).toHaveLength(0);
      expect(topicsForgotten).toHaveLength(0);
    });

    it('rounds accuracy percentages correctly', () => {
      const topicPerformance = new Map([['sorting', { correct: 1, total: 3 }]]); // 33.33...%

      const { topicsForgotten } = classifyTopics(topicPerformance);

      expect(topicsForgotten[0].accuracy).toBe(33);
    });
  });

  // -----------------------------------------------------------------------
  // createDiagnosticSummary
  // -----------------------------------------------------------------------
  describe('createDiagnosticSummary', () => {
    it('returns correct shape', () => {
      const result = createDiagnosticSummary(0.8, 10, ['arrays'], ['trees'], 3);

      expect(result).toMatchObject({
        totalProblems: 10,
        accuracy: 80,
        topicsRetained: ['arrays'],
        topicsForgotten: ['trees'],
        problemsRecalibrated: 3,
        message: expect.any(String),
      });
    });

    it('returns positive message for high accuracy (>= 0.7)', () => {
      const { message } = createDiagnosticSummary(0.75, 5, [], [], 0);

      expect(message).toContain('Great retention');
    });

    it('returns moderate message for mid accuracy (0.4 - 0.7)', () => {
      const { message } = createDiagnosticSummary(0.5, 5, [], [], 0);

      expect(message).toContain('Some topics need refreshing');
    });

    it('returns decay message for low accuracy (< 0.4)', () => {
      const { message } = createDiagnosticSummary(0.2, 5, [], [], 0);

      expect(message).toContain('Significant decay detected');
    });

    it('rounds accuracy to nearest percent', () => {
      const { accuracy } = createDiagnosticSummary(0.666, 10, [], [], 0);

      expect(accuracy).toBe(67);
    });
  });

  // -----------------------------------------------------------------------
  // applyBatchUpdates
  // -----------------------------------------------------------------------
  // -----------------------------------------------------------------------
  // prepareProblemsForRecalibration
  // -----------------------------------------------------------------------
});
