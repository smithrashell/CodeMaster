/**
 * Tests for tag_mastery.js
 *
 * DB functions (getTagMastery, upsertTagMastery) tested with mocked openDB.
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

// Mock the DB index
jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

import {
  getTagMastery,
  upsertTagMastery,
  getMasteryRequirements,
  calculateMasteryRatio,
  calculateNodeMinimumAttempts,
  extractNodeMasteryInputs,
} from '../tag_mastery.js';
import { dbHelper } from '../../index.js';

// ---------------------------------------------------------------------------
// Helper: create a fake IDB store + transaction that auto-fires onsuccess
// ---------------------------------------------------------------------------
function createMockRequest(result) {
  const req = { result, onsuccess: null, onerror: null };
  Promise.resolve().then(() => {
    if (req.onsuccess) req.onsuccess({ target: req });
  });
  return req;
}

function createMockDB({ getAllResult = [] } = {}) {
  const mockStore = {
    getAll: jest.fn(() => createMockRequest(getAllResult)),
    get: jest.fn((key) => createMockRequest(key)),
    put: jest.fn(() => createMockRequest(undefined)),
  };
  const mockTx = {
    objectStore: jest.fn(() => mockStore),
    oncomplete: null,
    onerror: null,
    complete: Promise.resolve(),
  };
  return {
    db: { transaction: jest.fn(() => mockTx) },
    store: mockStore,
    tx: mockTx,
  };
}

// ---------------------------------------------------------------------------
// extractNodeMasteryInputs — pure function tests
// ---------------------------------------------------------------------------

describe('extractNodeMasteryInputs', () => {
  it('returns the node\'s real requirements plus zeroed inputs when there is no mastery record yet', () => {
    const result = extractNodeMasteryInputs('array', null);
    expect(result.requirements).toEqual(getMasteryRequirements('array'));
    expect(result.totalAttempts).toBe(0);
    expect(result.uniqueProblems).toBe(0);
    expect(result.masteryRatio).toBe(0);
    expect(result.breadthCount).toBe(0);
  });

  it('derives attempts/unique/ratio/breadth from a real mastery record', () => {
    const masteryRecord = {
      total_attempts: 8,
      attempted_problem_ids: [1, 2, 3, 2], // 3 unique
      recent_results: [true, true, false, true],
      techniques_touched: ['two pointers', 'sliding window'],
    };
    const result = extractNodeMasteryInputs('array', masteryRecord);
    expect(result.uniqueProblems).toBe(3);
    expect(result.totalAttempts).toBe(8);
    expect(result.masteryRatio).toBe(calculateMasteryRatio(masteryRecord));
    expect(result.breadthCount).toBe(2); // techniques_touched, since "array" is a ds node
  });

  it('reads ds_touched (not techniques_touched) for a technique node', () => {
    const masteryRecord = {
      total_attempts: 5,
      attempted_problem_ids: [1],
      recent_results: [true],
      ds_touched: ['array', 'string', 'matrix'],
    };
    const result = extractNodeMasteryInputs('two pointers', masteryRecord);
    expect(result.breadthCount).toBe(3);
  });

  it('returns breadthCount 0 for an unregistered node id instead of throwing', () => {
    const result = extractNodeMasteryInputs('not-a-real-node', { total_attempts: 4, ds_touched: ['array'] });
    expect(result.breadthCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// calculateNodeMinimumAttempts — pure function tests (2026-07-21 recalibration:
// multiplier 1->3, ceiling 30->50, see docs/traversal-algorithm-spec.md §2)
// ---------------------------------------------------------------------------

describe('calculateNodeMinimumAttempts', () => {
  it('scales real hub nodes well past the old sqrt(x1) numbers, without exceeding the new ceiling', () => {
    // array: 1392 total, 3 tiers -> base 6 + ceil(3*sqrt(139.2))=36 -> 42 (was 18)
    expect(calculateNodeMinimumAttempts({ easy: 324, medium: 735, hard: 333 })).toBe(42);
    // hash table: 404 total, 3 tiers -> base 6 + ceil(3*sqrt(40.4))=20 -> 26 (was 13)
    expect(calculateNodeMinimumAttempts({ easy: 77, medium: 243, hard: 84 })).toBe(26);
  });

  it('leaves tiny pools anchored at the floor (6), unchanged from before', () => {
    // doubly-linked list: 2 total, 2 tiers -> base 4 + ceil(3*sqrt(0.2))=2 -> 6 (already at floor)
    expect(calculateNodeMinimumAttempts({ easy: 0, medium: 1, hard: 1 })).toBe(6);
  });

  it('treats missing problemCounts as an empty pool rather than throwing', () => {
    expect(calculateNodeMinimumAttempts(undefined)).toBe(6);
    expect(calculateNodeMinimumAttempts({})).toBe(6);
  });

  it('never exceeds the ceiling even for a hypothetical much larger pool', () => {
    expect(calculateNodeMinimumAttempts({ easy: 5000, medium: 5000, hard: 5000 })).toBe(50);
  });
});

describe('getMasteryRequirements — real-node wiring and synthetic-config fallback', () => {
  it('computes minAttemptsRequired/minUniqueRequired live from a real node\'s problemCounts', () => {
    const requirements = getMasteryRequirements('array');
    expect(requirements.minAttemptsRequired).toBe(42);
    expect(requirements.minUniqueRequired).toBe(30); // ceil(42 * 0.7)
  });

  it('falls back to node_mastery.json\'s own (old-formula) numbers for a node with no problemCounts at all', () => {
    // "not-a-real-node" resolves to a null config -- no problemCounts, so this
    // exercises the exact same fallback branch synthetic test configs rely on
    // (see tag_mastery.real.test.js's makeNodeConfig-based suite, which mocks
    // getNodeConfig with small explicit thresholds and no problemCounts at all --
    // that whole suite is the real regression guard for this fallback staying in place).
    const requirements = getMasteryRequirements('not-a-real-node');
    expect(requirements.minAttemptsRequired).toBe(6);
    expect(requirements.minUniqueRequired).toBe(5); // ceil(6 * 0.7)
  });
});

// ---------------------------------------------------------------------------
// getTagMastery — DB function tests
// ---------------------------------------------------------------------------

describe('getTagMastery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns records from the tag_mastery store on success', async () => {
    const mockRecords = [
      { tag: 'array', mastered: false, decay_score: 0.8 },
      { tag: 'tree', mastered: true, decay_score: 0.2 },
    ];
    const { db, store } = createMockDB({ getAllResult: mockRecords });
    dbHelper.openDB.mockResolvedValue(db);

    const result = await getTagMastery();
    expect(result).toEqual(mockRecords);
    expect(store.getAll).toHaveBeenCalledTimes(1);
  });

  it('returns empty array when tag_mastery store is empty', async () => {
    const { db } = createMockDB({ getAllResult: [] });
    dbHelper.openDB.mockResolvedValue(db);

    const result = await getTagMastery();
    expect(result).toEqual([]);
  });

  it('returns empty array as fallback when openDB rejects', async () => {
    dbHelper.openDB.mockRejectedValue(new Error('DB unavailable'));

    const result = await getTagMastery();
    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// upsertTagMastery — DB function tests
// ---------------------------------------------------------------------------

describe('upsertTagMastery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('normalizes the tag to lowercase before storing', async () => {
    const { db, store } = createMockDB();
    dbHelper.openDB.mockResolvedValue(db);

    await upsertTagMastery({ tag: 'ARRAY', mastered: false, decay_score: 1.0 });

    expect(store.put).toHaveBeenCalledWith(
      expect.objectContaining({ tag: 'array' })
    );
  });

  it('normalizes the tag by trimming whitespace', async () => {
    const { db, store } = createMockDB();
    dbHelper.openDB.mockResolvedValue(db);

    await upsertTagMastery({ tag: '  hash-table  ', mastered: true });

    expect(store.put).toHaveBeenCalledWith(
      expect.objectContaining({ tag: 'hash-table' })
    );
  });

  it('passes all fields through to the store', async () => {
    const { db, store } = createMockDB();
    dbHelper.openDB.mockResolvedValue(db);

    const record = { tag: 'tree', mastered: true, decay_score: 0.5, strength: 80 };
    await upsertTagMastery(record);

    expect(store.put).toHaveBeenCalledWith(
      expect.objectContaining({ mastered: true, decay_score: 0.5, strength: 80 })
    );
  });

  it('opens a readwrite transaction on tag_mastery', async () => {
    const { db } = createMockDB();
    dbHelper.openDB.mockResolvedValue(db);

    await upsertTagMastery({ tag: 'graph', mastered: false });

    expect(db.transaction).toHaveBeenCalledWith('tag_mastery', 'readwrite');
  });
});
