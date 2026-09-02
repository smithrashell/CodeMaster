/**
 * Real IndexedDB tests for leitnerSystem.js's recompute path.
 *
 * Exists to guard one specific class of bug: the app has TWO code paths that
 * write `review_schedule` -- calculateLeitnerBox (per attempt) and
 * evaluateAttempts -> reassessBoxLevel (full replay, reached from the
 * stability_recalculation_v2 migration in backgroundHelpers.js). Until
 * 2026-08-14 they used different interval tables, indexed them differently,
 * and only one applied the stability multiplier, so the same problem got a
 * different schedule depending on which path last touched it. Both now go
 * through calculateNextReviewDate; these tests fail if that ever splits again.
 */

jest.mock('../../logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../../db/index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

import { dbHelper } from '../../../db/index.js';
import { evaluateAttempts } from '../leitnerSystem.js';
import { calculateNextReviewDate, BOX_INTERVALS, MAX_STABILITY } from '../leitnerHelpers.js';
import { createTestDb, closeTestDb, seedStore } from '../../../../../test/testDbHelper.js';

let testDb;

beforeEach(async () => {
  testDb = await createTestDb();
  dbHelper.openDB.mockImplementation(() => Promise.resolve(testDb.db));
});

afterEach(() => {
  closeTestDb(testDb);
});

// Attempts default to "just now" because reassessBoxLevel anchors the next
// review on the most recent attempt -- a fixed past date would make every
// schedule land in the past and the interval assertions meaningless.
function makeAttempt(overrides = {}) {
  return {
    id: `att-${Math.random().toString(36).slice(2)}`,
    problem_id: 'p1',
    session_id: 's1',
    success: true,
    attempt_date: new Date(),
    time_spent: 300,
    comments: '',
    ...overrides,
  };
}

const dayOf = (iso) => String(iso).slice(0, 10);

/** Days between the attempt the schedule was anchored on and the scheduled date. */
const scheduledIntervalOf = (problem) =>
  Math.round(
    (new Date(problem.review_schedule) - new Date(problem.last_attempt_date)) / (24 * 60 * 60 * 1000)
  );

describe('evaluateAttempts — schedule agrees with the shared scheduler', () => {
  it('schedules through calculateNextReviewDate, using the stability it just replayed', async () => {
    await seedStore(testDb.db, 'attempts', [
      makeAttempt({ success: true }),
      makeAttempt({ success: true }),
      makeAttempt({ success: false }),
      makeAttempt({ success: true }),
    ]);

    const result = await evaluateAttempts({ id: 'p1', box_level: 3, stability: 1.0 });

    // Recomputing the date from the state this path produced must reproduce
    // the date it wrote. This is what fails if the multiplier is dropped or a
    // second interval table reappears.
    const expected = calculateNextReviewDate(
      { box_level: result.box_level, stability: result.stability, cooldown_status: result.cooldown_status },
      { attempt_date: result.last_attempt_date }
    );

    expect(dayOf(result.review_schedule)).toBe(dayOf(expected.nextReviewDate));
  });

  it('applies the stability multiplier rather than the raw box interval', async () => {
    // Four straight successes push box level up and stability well above the
    // 2.0 neutral point, so the interval must exceed its base.
    await seedStore(testDb.db, 'attempts', [
      makeAttempt({ success: true }),
      makeAttempt({ success: true }),
      makeAttempt({ success: true }),
      makeAttempt({ success: true }),
    ]);

    const result = await evaluateAttempts({ id: 'p1', box_level: 1, stability: 1.0 });
    const baseDays = BOX_INTERVALS[result.box_level - 1];

    expect(result.stability).toBeGreaterThan(2.0);
    expect(scheduledIntervalOf(result)).toBeGreaterThan(baseDays);
  });

  it('anchors the schedule on the last real attempt, leaving a long-idle problem overdue', async () => {
    // 200 days since the last attempt. Anchoring on "now" (what the old
    // camelCase `lastAttemptDate` read silently did) would push this into the
    // future and wipe the overdue backlog on every full recompute.
    const longAgo = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000);
    await seedStore(testDb.db, 'attempts', [
      makeAttempt({ success: true, attempt_date: new Date(Date.now() - 260 * 24 * 60 * 60 * 1000) }),
      makeAttempt({ success: true, attempt_date: longAgo }),
    ]);

    const result = await evaluateAttempts({ id: 'p1', box_level: 3, stability: 1.0 });

    expect(new Date(result.review_schedule).getTime()).toBeLessThan(Date.now());
    expect(dayOf(result.last_attempt_date)).toBe(dayOf(longAgo.toISOString()));
  });

  it('keeps replayed stability within bounds over a long history', async () => {
    const attempts = Array.from({ length: 40 }, () => makeAttempt({ success: true }));
    await seedStore(testDb.db, 'attempts', attempts);

    const result = await evaluateAttempts({ id: 'p1', box_level: 1, stability: 1.0 });

    expect(result.stability).toBe(MAX_STABILITY);
    expect(result.box_level).toBe(BOX_INTERVALS.length);
    // 120d base x 2.0 max multiplier -- the old uncapped path reached ~1150d.
    expect(scheduledIntervalOf(result)).toBe(240);
  });
});
