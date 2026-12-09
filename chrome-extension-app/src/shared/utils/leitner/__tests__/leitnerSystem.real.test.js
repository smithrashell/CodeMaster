/**
 * Real IndexedDB tests for leitnerSystem.js's recompute path.
 *
 * The app has TWO code paths that write the schedule -- calculateLeitnerBox
 * (per attempt) and evaluateAttempts (full replay, reached from the FSRS
 * migration in backgroundHelpers.js). Both go through the FSRS adapter, so
 * replaying a history must land on exactly the state that applying those same
 * attempts one by one produces. These tests fail if the two ever split.
 */

jest.mock('../../logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../../db/index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

import { dbHelper } from '../../../db/index.js';
import { evaluateAttempts, calculateLeitnerBox } from '../leitnerSystem.js';
import { OBSOLETE_PROBLEM_FIELDS } from '../leitnerHelpers.js';
import { createTestDb, closeTestDb, seedStore } from '../../../../../test/testDbHelper.js';

let testDb;

beforeEach(async () => {
  testDb = await createTestDb();
  dbHelper.openDB.mockImplementation(() => Promise.resolve(testDb.db));
});

afterEach(() => {
  closeTestDb(testDb);
});

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-02-01T12:00:00.000Z');

function makeAttempt(overrides = {}) {
  return {
    id: `att-${Math.random().toString(36).slice(2)}`,
    problem_id: 'p1',
    session_id: 's1',
    success: true,
    attempt_date: new Date(START).toISOString(),
    time_spent: 600,
    difficulty: 2,
    comments: '',
    ...overrides,
  };
}

const atDay = (n) => new Date(START + n * DAY).toISOString();
const freshProblem = () => ({
  problem_id: 'p1',
  box_level: 1,
  stability: 1.0,
  attempt_stats: { total_attempts: 0, successful_attempts: 0, unsuccessful_attempts: 0 },
});

const SCHEDULE_FIELDS = ['stability', 'fsrs_difficulty', 'review_schedule', 'last_attempt_date', 'box_level'];
const pick = (problem) => Object.fromEntries(SCHEDULE_FIELDS.map((key) => [key, problem[key]]));

describe('evaluateAttempts — replay agrees with the per-attempt path', () => {
  it('lands on the same schedule as applying the attempts one at a time', async () => {
    const attempts = [
      makeAttempt({ success: true, attempt_date: atDay(0) }),
      makeAttempt({ success: true, attempt_date: atDay(3) }),
      makeAttempt({ success: false, attempt_date: atDay(12) }),
      makeAttempt({ success: true, attempt_date: atDay(14), time_spent: 300, perceived_difficulty: 1 }),
    ];
    await seedStore(testDb.db, 'attempts', attempts);

    let incremental = freshProblem();
    attempts.forEach((attempt) => { incremental = calculateLeitnerBox(incremental, attempt); });
    const replayed = await evaluateAttempts({ ...freshProblem(), box_level: 5, stability: 3.5 });

    expect(pick(replayed)).toEqual(pick(incremental));
    expect(replayed.attempt_stats).toEqual(incremental.attempt_stats);
  });

  it('is independent of the order attempts come back from the store', async () => {
    const attempts = [
      makeAttempt({ success: true, attempt_date: atDay(10) }),
      makeAttempt({ success: false, attempt_date: atDay(0) }),
      makeAttempt({ success: true, attempt_date: atDay(4) }),
    ];
    await seedStore(testDb.db, 'attempts', attempts);

    const replayed = await evaluateAttempts(freshProblem());

    expect(replayed.last_attempt_date).toBe(atDay(10));
    expect(replayed.attempt_stats.unsuccessful_attempts).toBe(1);
  });

  it('anchors the schedule on the last real attempt, leaving a long-idle problem overdue', async () => {
    // 200 days since the last attempt. Anchoring on "now" would push this into
    // the future and wipe the overdue backlog on every full recompute.
    const longAgo = Date.now() - 200 * DAY;
    await seedStore(testDb.db, 'attempts', [
      makeAttempt({ attempt_date: new Date(longAgo - 60 * DAY).toISOString() }),
      makeAttempt({ attempt_date: new Date(longAgo).toISOString() }),
    ]);

    const result = await evaluateAttempts(freshProblem());

    expect(new Date(result.review_schedule).getTime()).toBeLessThan(Date.now());
    expect(result.last_attempt_date).toBe(new Date(longAgo).toISOString());
  });

  it('reads Date objects and ISO strings from the same history', async () => {
    await seedStore(testDb.db, 'attempts', [
      makeAttempt({ attempt_date: new Date(START) }),
      makeAttempt({ attempt_date: atDay(3) }),
    ]);

    const result = await evaluateAttempts(freshProblem());

    expect(result.attempt_stats.total_attempts).toBe(2);
    expect(result.last_attempt_date).toBe(atDay(3));
  });

  it('keeps a long success streak within the maximum interval', async () => {
    let day = 0;
    const attempts = Array.from({ length: 30 }, () => {
      day += 60;
      return makeAttempt({ attempt_date: atDay(day), time_spent: 200, perceived_difficulty: 1 });
    });
    await seedStore(testDb.db, 'attempts', attempts);

    const result = await evaluateAttempts(freshProblem());
    const intervalDays = Math.round((Date.parse(result.review_schedule) - Date.parse(result.last_attempt_date)) / DAY);

    expect(intervalDays).toBeLessThanOrEqual(120);
    expect(result.box_level).toBeGreaterThanOrEqual(7);
  });

  it('strips obsolete fields from the rebuilt problem', async () => {
    await seedStore(testDb.db, 'attempts', [makeAttempt()]);
    const legacy = freshProblem();
    OBSOLETE_PROBLEM_FIELDS.forEach((field) => { legacy[field] = 1; });

    const result = await evaluateAttempts(legacy);

    OBSOLETE_PROBLEM_FIELDS.forEach((field) => expect(result).not.toHaveProperty(field));
  });
});
