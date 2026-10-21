/**
 * calculateLeitnerBox now schedules with FSRS. These tests pin the behaviors
 * that motivated the change (a failed review comes back soon) and that the
 * problem object carries no duplicated or obsolete state.
 */

jest.mock('../../logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../../../db/index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

import { calculateLeitnerBox } from '../leitnerSystem.js';
import { OBSOLETE_PROBLEM_FIELDS } from '../leitnerHelpers.js';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-03-01T12:00:00.000Z');
const at = (days) => new Date(START + days * DAY).toISOString();

const legacyProblem = () => ({
  problem_id: 'p1',
  leetcode_id: 1,
  title: 'two sum',
  box_level: 1,
  stability: 1.0,
  review_schedule: undefined,
  perceived_difficulty: 6,
  consecutive_failures: 2,
  cooldown_status: true,
  attempt_stats: { total_attempts: 0, successful_attempts: 0, unsuccessful_attempts: 0 },
});

const solved = (days) => ({ success: true, attempt_date: at(days), time_spent: 600, difficulty: 2 });
const failed = (days) => ({ success: false, attempt_date: at(days), time_spent: 1800, difficulty: 2 });
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

describe('calculateLeitnerBox (FSRS)', () => {
  it('counts the attempt and writes the schedule fields', () => {
    const problem = calculateLeitnerBox(legacyProblem(), solved(0));

    expect(problem.attempt_stats).toEqual({ total_attempts: 1, successful_attempts: 1, unsuccessful_attempts: 0 });
    expect(problem.last_attempt_date).toBe(at(0));
    expect(Date.parse(problem.review_schedule)).toBeGreaterThan(Date.parse(at(0)));
    expect(problem.stability).toBeGreaterThan(1);
    expect(problem.fsrs_difficulty).toBeGreaterThan(0);
    expect(problem.box_level).toBeGreaterThanOrEqual(1);
  });

  it('strips obsolete fields so the problem holds no duplicated state', () => {
    const problem = calculateLeitnerBox(legacyProblem(), solved(0));

    OBSOLETE_PROBLEM_FIELDS.forEach((field) => expect(problem).not.toHaveProperty(field));
  });

  it('reschedules a failed review within days rather than at the old interval', () => {
    let problem = calculateLeitnerBox(legacyProblem(), solved(0));
    const firstDue = problem.review_schedule;
    problem = calculateLeitnerBox(problem, solved(daysBetween(at(0), firstDue)));
    const lastSeen = problem.last_attempt_date;
    const plannedGap = daysBetween(lastSeen, problem.review_schedule);

    problem = calculateLeitnerBox(problem, failed(daysBetween(at(0), problem.review_schedule)));

    expect(daysBetween(problem.last_attempt_date, problem.review_schedule)).toBeLessThan(plannedGap / 2);
    expect(problem.attempt_stats.unsuccessful_attempts).toBe(1);
  });

  it('a single failure already lowers stability (no three-failure threshold)', () => {
    let problem = calculateLeitnerBox(legacyProblem(), solved(0));
    problem = calculateLeitnerBox(problem, solved(daysBetween(at(0), problem.review_schedule)));
    const stabilityBefore = problem.stability;

    problem = calculateLeitnerBox(problem, failed(daysBetween(at(0), problem.review_schedule)));

    expect(problem.stability).toBeLessThan(stabilityBefore);
  });
});
