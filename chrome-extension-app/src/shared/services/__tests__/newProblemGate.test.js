jest.mock('../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));
jest.mock('../schedule/scheduleService.js', () => ({
  ScheduleService: { getDailyReviewSchedule: jest.fn() }
}));
jest.mock('../../db/stores/attempts.js', () => ({
  getAllAttempts: jest.fn()
}));

import {
  MAX_WEEKS_TO_CLEAR,
  estimateSessionsPerWeek,
  computeWeeksToClear,
  shouldPauseNewProblems,
  evaluateNewProblemGate,
  daysSinceLastAttempt,
  RETURN_GAP_DAYS
} from '../problem/newProblemGate.js';
import { ScheduleService } from '../schedule/scheduleService.js';
import { getAllAttempts } from '../../db/stores/attempts.js';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n) => Date.now() - n * DAY;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('estimateSessionsPerWeek', () => {
  it('defaults to once a week with no history', () => {
    expect(estimateSessionsPerWeek([])).toBe(1);
    expect(estimateSessionsPerWeek(null)).toBe(1);
  });

  it('counts distinct practice days over the window, not attempts', () => {
    // 4 attempts on one day, 2 weeks of history ending that day => 2 active days / 2 weeks
    const day = daysAgo(1);
    const times = [daysAgo(15), day, day + 1000, day + 2000, day + 3000];
    expect(estimateSessionsPerWeek(times)).toBeCloseTo(2 / (14 / 7), 1);
  });

  it('measures pace up to the last attempt, so a long break does not read as zero', () => {
    const lastAt = daysAgo(40);
    const times = [lastAt, lastAt - 3 * DAY, lastAt - 7 * DAY, lastAt - 10 * DAY, lastAt - 14 * DAY];
    expect(estimateSessionsPerWeek(times)).toBeGreaterThan(1.5);
  });

  it('clamps to a sane range', () => {
    const lastAt = Date.now();
    const sameDayBurst = Array.from({ length: 50 }, (_, i) => lastAt - i * 1000);
    expect(estimateSessionsPerWeek(sameDayBurst)).toBe(1);
    const everyDay = Array.from({ length: 56 }, (_, i) => lastAt - i * DAY);
    expect(estimateSessionsPerWeek(everyDay)).toBeLessThanOrEqual(7);
  });
});

describe('computeWeeksToClear / shouldPauseNewProblems', () => {
  it('reserves the new-problem slot when counting review capacity', () => {
    // length 5 => 4 reviews/session; 2 sessions/week => 8/week; 32 due => 4 weeks
    expect(computeWeeksToClear(32, 5, 2)).toBe(4);
  });

  it('does not pause at exactly the limit, pauses just above it', () => {
    expect(shouldPauseNewProblems(32, 5, 2)).toBe(false);
    expect(shouldPauseNewProblems(33, 5, 2)).toBe(true);
    expect(MAX_WEEKS_TO_CLEAR).toBe(4);
  });

  it('a longer session clears the same backlog faster', () => {
    expect(shouldPauseNewProblems(39, 5, 1.4)).toBe(true);
    expect(shouldPauseNewProblems(39, 8, 1.4)).toBe(false);
  });

  it('never pauses an empty backlog', () => {
    expect(shouldPauseNewProblems(0, 3, 0.5)).toBe(false);
  });
});

describe('evaluateNewProblemGate', () => {
  const dueProblems = (n, box = 2) => Array.from({ length: n }, (_, i) => ({ leetcode_id: i + 1, box_level: box }));
  // ~1.4 practice days a week, last attempt 5 days ago (inside the return-gap window)
  const cadence = () => [0, 3, 7, 10, 14, 17, 21].map((d) => ({ attempt_date: new Date(daysAgo(5 + d)).toISOString() }));

  it('pauses new problems for a large learning backlog at the user\'s pace', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(dueProblems(39));
    getAllAttempts.mockResolvedValue(cadence());

    const result = await evaluateNewProblemGate(5);

    expect(result.pause).toBe(true);
    expect(result.dueLearningCount).toBe(39);
  });

  it('does not count mastered (box 6+) reviews toward the backlog', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([...dueProblems(3), ...dueProblems(40, 7)]);
    getAllAttempts.mockResolvedValue(cadence());

    const result = await evaluateNewProblemGate(5);

    expect(result.dueLearningCount).toBe(3);
    expect(result.pause).toBe(false);
  });

  it('releases once the backlog is small enough', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(dueProblems(8));
    getAllAttempts.mockResolvedValue(cadence());

    expect((await evaluateNewProblemGate(5)).pause).toBe(false);
  });

  it('reads both attempt date formats without throwing', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(dueProblems(2));
    getAllAttempts.mockResolvedValue([
      { attempt_date: '2026-06-01T10:00:00.000Z' },
      { attempt_date: 'Wed Aug 05 2026 09:30:00 GMT+0000 (Coordinated Universal Time)' },
      { attempt_date: 'not a date' }
    ]);

    const result = await evaluateNewProblemGate(5);

    expect(Number.isFinite(result.sessionsPerWeek)).toBe(true);
  });

  it('fails open when the data cannot be read', async () => {
    ScheduleService.getDailyReviewSchedule.mockRejectedValue(new Error('db down'));
    getAllAttempts.mockResolvedValue([]);

    const result = await evaluateNewProblemGate(5);

    expect(result.pause).toBe(false);
  });
});

describe('return-after-gap review-only session', () => {
  const due = (n, box = 2) => Array.from({ length: n }, (_, i) => ({ leetcode_id: i + 1, box_level: box }));
  const attemptsEndingDaysAgo = (d) => [0, 2, 4].map((x) => ({ attempt_date: new Date(daysAgo(d + x)).toISOString() }));

  it('measures whole days since the latest attempt', () => {
    expect(daysSinceLastAttempt([daysAgo(10), daysAgo(3)])).toBe(3);
    expect(daysSinceLastAttempt([])).toBe(0);
  });

  it('pauses new problems after a gap of RETURN_GAP_DAYS even with a small backlog', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(due(3));
    getAllAttempts.mockResolvedValue(attemptsEndingDaysAgo(RETURN_GAP_DAYS + 1));

    const result = await evaluateNewProblemGate(5);

    expect(result.pause).toBe(true);
    expect(result.reason).toBe('return_gap');
  });

  it('counts mastered reviews too, since long-unseen material has faded', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(due(2, 7));
    getAllAttempts.mockResolvedValue(attemptsEndingDaysAgo(RETURN_GAP_DAYS + 5));

    expect((await evaluateNewProblemGate(5)).reason).toBe('return_gap');
  });

  it('does not pause after a gap when nothing is due to review', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue([]);
    getAllAttempts.mockResolvedValue(attemptsEndingDaysAgo(RETURN_GAP_DAYS + 10));

    expect((await evaluateNewProblemGate(5)).pause).toBe(false);
  });

  it('does not pause for a shorter break', async () => {
    ScheduleService.getDailyReviewSchedule.mockResolvedValue(due(3));
    getAllAttempts.mockResolvedValue(attemptsEndingDaysAgo(RETURN_GAP_DAYS - 5));

    expect((await evaluateNewProblemGate(5)).pause).toBe(false);
  });
});
