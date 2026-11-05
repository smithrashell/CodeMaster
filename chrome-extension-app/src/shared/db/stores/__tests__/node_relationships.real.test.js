/**
 * Real IndexedDB tests for node_relationships.js
 *
 * Covers the two things that kept this store permanently empty: the per-attempt
 * writer resolving its problem id in the wrong id space, and the strengthen and
 * weaken paths writing the same conceptual edge to two different records.
 */

// --- Mocks (must be declared before any imports) ---

jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

// --- Imports ---

import { dbHelper } from '../../index.js';
import {
  updateNodeRelationships,
  updateNodeRelationshipStrength,
  getNodeRelationshipStrength,
  getAllNodeRelationshipStrengths,
  getPreviousAttempt,
  getUserRecentAttempts,
} from '../node_relationships.js';
import { getChainNodeSet } from '../../../constants/problemRelatedness.js';
import { createTestDb, closeTestDb, seedStore, readAll } from '../../../../../test/testDbHelper.js';

// Real bundled classifications, so the expected pair count is derived rather
// than hardcoded against data a reclassification pass could move.
const RECENT_SUCCESS_ID = 1;  // Two Sum  -> {hash table}
const COMPLETED_ID = 15;      // 3Sum     -> {array, sorting, two pointers}

/**
 * An attempts-store record shaped the way attemptsService actually writes one:
 * problem_id is the database UUID, leetcode_id is the LeetCode number.
 */
function attemptRecord(leetcodeId, { success = true, daysAgo = 1 } = {}) {
  return {
    id: `attempt-${leetcodeId}`,
    session_id: 'test-session',
    problem_id: `db-uuid-${leetcodeId}`,
    leetcode_id: leetcodeId,
    success,
    time_spent: 60000,
    attempt_date: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000),
  };
}

/**
 * The attempt being scored, shaped like the stored record attemptsService hands
 * to updateNodeRelationships: dated now, so everything seeded with daysAgo >= 1
 * is an earlier attempt.
 */
function currentAttempt(leetcodeId, { success = true } = {}) {
  return { leetcode_id: leetcodeId, success, time_spent: 60000, attempt_date: new Date() };
}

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
// updateNodeRelationships -- the per-attempt writer
// ---------------------------------------------------------------------------
describe('updateNodeRelationships', () => {
  it('writes a row for every cross pair of chain nodes', async () => {
    await seedStore(testDb.db, 'attempts', [attemptRecord(RECENT_SUCCESS_ID)]);

    await updateNodeRelationships({
      ...currentAttempt(COMPLETED_ID),
      problem_id: 'db-uuid-15',   // present, and deliberately unusable
    });

    const expectedPairs =
      getChainNodeSet({ id: COMPLETED_ID }).size *
      getChainNodeSet({ id: RECENT_SUCCESS_ID }).size;

    const rows = await readAll(testDb.db, 'node_relationships');
    expect(expectedPairs).toBeGreaterThan(0);
    expect(rows).toHaveLength(expectedPairs);
    rows.forEach((row) => {
      expect(typeof row.strength).toBe('number');
      expect(row.node_id1).not.toBe(row.node_id2);
    });
  });

  it('does not fall back to problem_id when leetcode_id is absent', async () => {
    await seedStore(testDb.db, 'attempts', [attemptRecord(RECENT_SUCCESS_ID)]);

    // problem_id is the database UUID; resolving a chain from it is what
    // silently skipped every attempt before. Writing nothing is correct --
    // writing against an unresolvable id is not.
    await updateNodeRelationships({
      problem_id: 'db-uuid-15', success: true, time_spent: 60000, attempt_date: new Date(),
    });

    expect(await readAll(testDb.db, 'node_relationships')).toHaveLength(0);
  });

  it('writes nothing until there is an earlier attempt to relate against', async () => {
    await updateNodeRelationships(currentAttempt(COMPLETED_ID));

    expect(await readAll(testDb.db, 'node_relationships')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// the transition: this attempt against the one it followed
// ---------------------------------------------------------------------------
describe('previous-attempt comparison', () => {
  const OLDER_ID = 26;   // array + two pointers

  it('relates the attempt only to the one immediately before it', async () => {
    await seedStore(testDb.db, 'attempts', [
      attemptRecord(OLDER_ID, { daysAgo: 5 }),
      attemptRecord(RECENT_SUCCESS_ID, { daysAgo: 1 }),
    ]);

    await updateNodeRelationships(currentAttempt(COMPLETED_ID));

    const rows = await readAll(testDb.db, 'node_relationships');
    const expected = getChainNodeSet({ id: COMPLETED_ID }).size * getChainNodeSet({ id: RECENT_SUCCESS_ID }).size;
    expect(rows).toHaveLength(expected);
    // Every pair runs through the previous attempt's node; the older attempt's
    // array/two-pointers pair would not.
    rows.forEach((row) => {
      expect([row.node_id1, row.node_id2]).toContain('hash table');
    });
  });

  it('skips a retry of the same problem when finding the previous attempt', async () => {
    await seedStore(testDb.db, 'attempts', [
      attemptRecord(RECENT_SUCCESS_ID, { daysAgo: 2 }),
      { ...attemptRecord(COMPLETED_ID, { daysAgo: 1 }), id: 'attempt-15-retry' },
    ]);

    await updateNodeRelationships(currentAttempt(COMPLETED_ID));

    const rows = await readAll(testDb.db, 'node_relationships');
    expect(rows.length).toBeGreaterThan(0);
    rows.forEach((row) => {
      expect([row.node_id1, row.node_id2]).toContain('hash table');
    });
  });

  it('has no recency window: a long break still leaves a previous attempt', async () => {
    await seedStore(testDb.db, 'attempts', [attemptRecord(RECENT_SUCCESS_ID, { daysAgo: 60 })]);

    await updateNodeRelationships(currentAttempt(COMPLETED_ID));

    expect(await readAll(testDb.db, 'node_relationships')).not.toHaveLength(0);
  });

  it('counts a failed previous attempt as the transition source', async () => {
    await seedStore(testDb.db, 'attempts', [attemptRecord(RECENT_SUCCESS_ID, { success: false, daysAgo: 1 })]);

    await updateNodeRelationships(currentAttempt(COMPLETED_ID));

    expect(await readAll(testDb.db, 'node_relationships')).not.toHaveLength(0);
  });

  it('never finds the attempt being scored as its own predecessor', async () => {
    const now = new Date();
    await seedStore(testDb.db, 'attempts', [
      { ...attemptRecord(COMPLETED_ID), id: 'attempt-now', attempt_date: now },
    ]);

    expect(await getPreviousAttempt({ leetcode_id: COMPLETED_ID, attempt_date: now })).toBeNull();
  });

  it('does not replay a session full of attempts', async () => {
    // The writer takes the one attempt just recorded. It used to take the
    // session and re-apply every earlier attempt on each call, so a
    // session-shaped argument must now write nothing.
    await seedStore(testDb.db, 'attempts', [attemptRecord(RECENT_SUCCESS_ID, { daysAgo: 1 })]);

    await updateNodeRelationships({ attempts: [currentAttempt(COMPLETED_ID), currentAttempt(COMPLETED_ID)] });

    expect(await readAll(testDb.db, 'node_relationships')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// recency ordering
// ---------------------------------------------------------------------------
describe('getUserRecentAttempts ordering', () => {
  it('returns the newest successes, not the highest primary keys', async () => {
    // The attempts keyPath is a random UUID. 'z-old' sorts last, so a
    // primary-key cursor would hand back the five-day-old attempt first.
    await seedStore(testDb.db, 'attempts', [
      { ...attemptRecord(RECENT_SUCCESS_ID, { daysAgo: 5 }), id: 'z-old' },
      { ...attemptRecord(COMPLETED_ID, { daysAgo: 1 }), id: 'a-new' },
    ]);

    const [newest] = await getUserRecentAttempts(1);

    expect(newest.leetcode_id).toBe(COMPLETED_ID);
  });

  it('stops at the 7-day window', async () => {
    await seedStore(testDb.db, 'attempts', [attemptRecord(RECENT_SUCCESS_ID, { daysAgo: 9 })]);

    expect(await getUserRecentAttempts(5)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// consolidation vs friction
// ---------------------------------------------------------------------------
describe('struggle gate on the failure penalty', () => {
  // Enough attempted problems for personalConsolidationFloor to have an
  // opinion, all sitting at box 5, so the floor lands at 5.
  const settledProblems = (extra = []) => [
    ...[901, 902, 903, 904, 905].map((id) => ({
      problem_id: `p-${id}`,
      leetcode_id: id,
      box_level: 5,
      attempt_stats: { total_attempts: 5, successful_attempts: 5, unsuccessful_attempts: 0 },
    })),
    ...extra,
  ];

  const failedAttemptOn = (leetcodeId) => currentAttempt(leetcodeId, { success: false });

  const edgeStrength = async () => {
    const rows = await readAll(testDb.db, 'node_relationships');
    return rows.length ? rows[0].strength : null;
  };

  beforeEach(async () => {
    // The attempt the failure follows; every pair below runs through it, so
    // every written row carries the same strength.
    await seedStore(testDb.db, 'attempts', [attemptRecord(RECENT_SUCCESS_ID, { daysAgo: 1 })]);
  });

  it('applies only the mild penalty on a first failure', async () => {
    await seedStore(testDb.db, 'problems', settledProblems([{
      problem_id: 'p-15', leetcode_id: 15, box_level: 1,
      attempt_stats: { total_attempts: 1, successful_attempts: 0, unsuccessful_attempts: 1 },
    }]));

    await updateNodeRelationships(failedAttemptOn(15));

    // One exposure is not evidence: -0.1, not -0.4.
    expect(await edgeStrength()).toBeCloseTo(1.9, 5);
  });

  it('applies only the mild penalty when passes still outnumber failures', async () => {
    // The long-consolidated problem that lapses once: 7 passes, 1 fail.
    await seedStore(testDb.db, 'problems', settledProblems([{
      problem_id: 'p-15', leetcode_id: 15, box_level: 1,
      attempt_stats: { total_attempts: 8, successful_attempts: 7, unsuccessful_attempts: 1 },
    }]));

    await updateNodeRelationships(failedAttemptOn(15));

    expect(await edgeStrength()).toBeCloseTo(1.9, 5);
  });

  it('applies the full penalty on repeat failure below the personal floor', async () => {
    await seedStore(testDb.db, 'problems', settledProblems([{
      problem_id: 'p-15', leetcode_id: 15, box_level: 1,
      attempt_stats: { total_attempts: 4, successful_attempts: 1, unsuccessful_attempts: 3 },
    }]));

    await updateNodeRelationships(failedAttemptOn(15));

    expect(await edgeStrength()).toBeCloseTo(1.6, 5);
  });

  it('spares a struggling problem that has still climbed past the personal floor', async () => {
    await seedStore(testDb.db, 'problems', settledProblems([{
      problem_id: 'p-15', leetcode_id: 15, box_level: 6,   // above the floor of 5
      attempt_stats: { total_attempts: 4, successful_attempts: 1, unsuccessful_attempts: 3 },
    }]));

    await updateNodeRelationships(failedAttemptOn(15));

    expect(await edgeStrength()).toBeCloseTo(1.9, 5);
  });

  it('treats every failure as consolidation when there is too little history to judge', async () => {
    // Two attempted problems -- below MIN_PROBLEMS_FOR_FLOOR, so no floor.
    await seedStore(testDb.db, 'problems', [
      { problem_id: 'p-901', leetcode_id: 901, box_level: 5, attempt_stats: { total_attempts: 5, successful_attempts: 5, unsuccessful_attempts: 0 } },
      { problem_id: 'p-15', leetcode_id: 15, box_level: 1, attempt_stats: { total_attempts: 4, successful_attempts: 1, unsuccessful_attempts: 3 } },
    ]);

    await updateNodeRelationships(failedAttemptOn(15));

    expect(await edgeStrength()).toBeCloseTo(1.9, 5);
  });
});

// ---------------------------------------------------------------------------
// distinct-edge fan-out
// ---------------------------------------------------------------------------
describe('per-distinct-edge deltas', () => {
  // 3Sum shares array and two pointers with the problem before it (26), so the
  // array<->two pointers pair comes up from both sides of the cross product;
  // each occurrence used to read back the previous write and compound, driving
  // a +0.3 increment to roughly +1.59 in one attempt.
  const OVERLAPPING_FOOTHOLDS = [26, 283, 167];   // all array + two pointers

  it('applies the delta once per edge no matter how often the pair recurs', async () => {
    await seedStore(
      testDb.db,
      'attempts',
      OVERLAPPING_FOOTHOLDS.map((id, i) => attemptRecord(id, { daysAgo: i + 1 }))
    );

    await updateNodeRelationships(currentAttempt(15));  // 3Sum, Medium

    const rows = await readAll(testDb.db, 'node_relationships');
    const edge = rows.find(
      (r) => [r.node_id1, r.node_id2].sort().join('|') === ['array', 'two pointers'].sort().join('|')
    );

    expect(edge).toBeDefined();
    // 2.0 baseline + one +0.3, not two.
    expect(edge.strength).toBeCloseTo(2.3, 5);
  });

  it('writes each edge exactly once per attempt', async () => {
    await seedStore(
      testDb.db,
      'attempts',
      OVERLAPPING_FOOTHOLDS.map((id, i) => attemptRecord(id, { daysAgo: i + 1 }))
    );

    await updateNodeRelationships(currentAttempt(15));

    const rows = await readAll(testDb.db, 'node_relationships');
    const keys = rows.map((r) => [r.node_id1, r.node_id2].sort().join('|'));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

// ---------------------------------------------------------------------------
// pair canonicalization
// ---------------------------------------------------------------------------
describe('node pair canonicalization', () => {
  it('collapses both argument orders onto one record', async () => {
    await updateNodeRelationshipStrength('hash table', 'array', 3.0);
    await updateNodeRelationshipStrength('array', 'hash table', 1.5);

    const rows = await readAll(testDb.db, 'node_relationships');
    expect(rows).toHaveLength(1);
    expect(rows[0].strength).toBe(1.5);
  });

  it('reads back the same strength in either order', async () => {
    await updateNodeRelationshipStrength('two pointers', 'array', 2.75);

    expect(await getNodeRelationshipStrength('two pointers', 'array')).toBe(2.75);
    expect(await getNodeRelationshipStrength('array', 'two pointers')).toBe(2.75);
  });

  it('keeps one key per pair in the batch-loaded strength map', async () => {
    await updateNodeRelationshipStrength('sorting', 'array', 2.2);
    await updateNodeRelationshipStrength('array', 'sorting', 2.4);

    const map = await getAllNodeRelationshipStrengths();
    expect(map.size).toBe(1);
    expect([...map.values()][0]).toBe(2.4);
  });
});
