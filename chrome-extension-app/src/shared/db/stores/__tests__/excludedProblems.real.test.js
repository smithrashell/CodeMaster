/**
 * Real IndexedDB tests for excludedProblems.js
 *
 * Uses fake-indexeddb via testDbHelper to exercise the exported functions
 * against a genuine (in-memory) IndexedDB with the excluded_problems store.
 */

// --- Mocks (must be declared before any imports) ---

jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

// The ground-truth reclassification pass resolved every real problem to a
// real cell (0 fallback remain today), so seedUnclassifiedExclusions' actual
// exclude/skip/preserve logic is only exercisable against a synthetic
// unclassified list -- mocked at the module boundary rather than relied on
// via incidental real-data counts (see docs/traversal-algorithm-spec.md §6).
const MOCK_UNCLASSIFIED_IDS = [90001, 90002, 90003];
jest.mock('../../../constants/masteryNodes.js', () => ({
  getUnclassifiedProblemIds: jest.fn(() => [90001, 90002, 90003]),
}));

// --- Imports ---

import { dbHelper } from '../../index.js';
import { excludeProblem, isExcluded, getExcludedIds, seedUnclassifiedExclusions, SKIP_BACKOFF_DAYS } from '../excludedProblems.js';
import { createTestDb, closeTestDb, readAll, seedStore } from '../../../../../test/testDbHelper.js';

// --- Test setup ---

let testDb;

beforeEach(async () => {
  testDb = await createTestDb();
  dbHelper.openDB.mockImplementation(() => Promise.resolve(testDb.db));
});

afterEach(() => {
  closeTestDb(testDb);
  jest.clearAllMocks();
});

// ---------------------------------------------------------------------------
// excludeProblem
// ---------------------------------------------------------------------------
describe('excludeProblem', () => {
  it('stores a record with leetcode_id, excluded_at, and reason', async () => {
    await excludeProblem(42, 'not_relevant');

    const all = await readAll(testDb.db, 'excluded_problems');
    expect(all).toHaveLength(1);
    expect(all[0].leetcode_id).toBe(42);
    expect(all[0].reason).toBe('not_relevant');
    expect(typeof all[0].excluded_at).toBe('string');
  });

  it('is permanent by default', async () => {
    await excludeProblem(42, 'not_relevant');

    const [row] = await readAll(testDb.db, 'excluded_problems');
    expect(row.expires_at).toBeNull();
    expect(await isExcluded(42)).toBe(true);
  });

  it('writes an expiry when backoff is requested', async () => {
    const before = Date.now();
    const { expires_at, skip_count } = await excludeProblem(42, 'too_difficult', { backoff: true });

    expect(skip_count).toBe(1);
    const days = (new Date(expires_at).getTime() - before) / (24 * 60 * 60 * 1000);
    expect(days).toBeCloseTo(SKIP_BACKOFF_DAYS[0], 1);
    expect(await isExcluded(42)).toBe(true);
  });

  it('escalates the backoff on each repeat skip, then makes it permanent', async () => {
    // Walks the whole ladder rather than hardcoding its length, so retuning
    // SKIP_BACKOFF_DAYS doesn't silently invalidate this test.
    const results = [];
    for (let i = 0; i < SKIP_BACKOFF_DAYS.length; i++) {
      results.push(await excludeProblem(42, 'too_difficult', { backoff: true }));
    }

    expect(results.map((r) => r.skip_count)).toEqual(
      SKIP_BACKOFF_DAYS.map((_, i) => i + 1)
    );

    // Every finite rung is longer than the one before it.
    const finite = results.filter((r) => r.expires_at !== null);
    for (let i = 1; i < finite.length; i++) {
      expect(new Date(finite[i].expires_at).getTime())
        .toBeGreaterThan(new Date(finite[i - 1].expires_at).getTime());
    }

    // The last rung is permanent -- stop offering it.
    expect(results[results.length - 1].expires_at).toBeNull();

    // One row per problem, however many times it was skipped.
    expect(await readAll(testDb.db, 'excluded_problems')).toHaveLength(1);
  });

  it('stays permanent once the ladder is exhausted', async () => {
    for (let i = 0; i < SKIP_BACKOFF_DAYS.length; i++) {
      await excludeProblem(42, 'too_difficult', { backoff: true });
    }
    const beyond = await excludeProblem(42, 'too_difficult', { backoff: true });

    expect(beyond.expires_at).toBeNull();
    expect(await isExcluded(42)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// expiry
// ---------------------------------------------------------------------------
describe('expired backoffs', () => {
  const expiredRow = (leetcodeId) => ({
    leetcode_id: leetcodeId,
    excluded_at: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    expires_at: new Date(Date.now() - 60 * 1000).toISOString(), // a minute ago
    skip_count: 1,
    reason: 'too_difficult',
  });

  it('stop counting as excluded', async () => {
    await seedStore(testDb.db, 'excluded_problems', [expiredRow(42)]);

    expect(await isExcluded(42)).toBe(false);
    expect(await getExcludedIds()).not.toContain(42);
  });

  it('leave rows written before expires_at existed permanent', async () => {
    // Rows from before this field shipped have no expires_at at all.
    await seedStore(testDb.db, 'excluded_problems', [
      { leetcode_id: 77, excluded_at: '2026-01-01T00:00:00.000Z', reason: 'not_relevant' },
    ]);

    expect(await isExcluded(77)).toBe(true);
    expect([...(await getExcludedIds())]).toContain(77);
  });

  it('are re-armed with an escalated backoff when the problem is skipped again', async () => {
    await seedStore(testDb.db, 'excluded_problems', [expiredRow(42)]);

    const again = await excludeProblem(42, 'too_difficult', { backoff: true });

    expect(again.skip_count).toBe(2); // remembers the expired one
    expect(new Date(again.expires_at).getTime()).toBeGreaterThan(Date.now());
    expect(await isExcluded(42)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// isExcluded
// ---------------------------------------------------------------------------
describe('isExcluded', () => {
  it('returns true for an excluded problem ID', async () => {
    await excludeProblem(100, 'not_relevant');

    const result = await isExcluded(100);
    expect(result).toBe(true);
  });

  it('returns false for a non-excluded problem ID', async () => {
    const result = await isExcluded(999);
    expect(result).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getExcludedIds
// ---------------------------------------------------------------------------
describe('getExcludedIds', () => {
  it('returns a Set containing all excluded IDs', async () => {
    await excludeProblem(1, 'not_relevant');
    await excludeProblem(2, 'not_relevant');
    await excludeProblem(3, 'not_relevant');

    const ids = await getExcludedIds();
    expect(ids).toBeInstanceOf(Set);
    expect(ids.size).toBe(3);
    expect(ids.has(1)).toBe(true);
    expect(ids.has(2)).toBe(true);
    expect(ids.has(3)).toBe(true);
  });

  it('returns an empty Set when no problems are excluded', async () => {
    const ids = await getExcludedIds();
    expect(ids).toBeInstanceOf(Set);
    expect(ids.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// upsert behavior
// ---------------------------------------------------------------------------
describe('excludeProblem upsert', () => {
  it('calling twice with the same ID does not create duplicates', async () => {
    await excludeProblem(55, 'not_relevant');
    await excludeProblem(55, 'not_relevant');

    const ids = await getExcludedIds();
    expect(ids.size).toBe(1);
    expect(ids.has(55)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// seedUnclassifiedExclusions
// ---------------------------------------------------------------------------
describe('seedUnclassifiedExclusions', () => {
  it('excludes all fallback-classified problems with reason unclassified', async () => {
    const count = await seedUnclassifiedExclusions();

    expect(count).toBe(MOCK_UNCLASSIFIED_IDS.length);
    const all = await readAll(testDb.db, 'excluded_problems');
    expect(all).toHaveLength(MOCK_UNCLASSIFIED_IDS.length);
    all.forEach((record) => {
      expect(record.reason).toBe('unclassified');
      expect(typeof record.excluded_at).toBe('string');
    });
  });

  it('is idempotent — second call excludes nothing new', async () => {
    await seedUnclassifiedExclusions();
    const secondCount = await seedUnclassifiedExclusions();

    expect(secondCount).toBe(0);
    const ids = await getExcludedIds();
    expect(ids.size).toBe(MOCK_UNCLASSIFIED_IDS.length);
  });

  it('preserves a pre-existing exclusion record for the same problem', async () => {
    const [firstUnclassifiedId] = MOCK_UNCLASSIFIED_IDS;
    await excludeProblem(firstUnclassifiedId, 'not_relevant');

    const count = await seedUnclassifiedExclusions();

    expect(count).toBe(MOCK_UNCLASSIFIED_IDS.length - 1); // one already excluded, skipped
    const all = await readAll(testDb.db, 'excluded_problems');
    const preserved = all.find((r) => r.leetcode_id === firstUnclassifiedId);
    expect(preserved.reason).toBe('not_relevant');
  });
});
