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
  getMasteryWindowSize,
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
    // Delegates to calculateMasteryRatio with the node's own window, which is
    // both the truncation and the decay scale -- not a bare unscoped call.
    expect(result.masteryRatio).toBe(calculateMasteryRatio(masteryRecord, getMasteryWindowSize('array')));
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

  it('clamps a baked breadth requirement that overshoots the node\'s available partners', () => {
    // "doubly-linked list" is generated with availableTechniques 1 but
    // minRequired 2 (the ds formula's max(2, ...) floor overshooting a corner
    // node), which would be an unsatisfiable gate if read straight through.
    expect(getMasteryRequirements('doubly-linked list').breadthMinRequired).toBe(1);
  });

  it('leaves a satisfiable baked breadth requirement alone', () => {
    // array: ceil(0.25 * 28 available techniques) = 7, well under what exists
    expect(getMasteryRequirements('array').breadthMinRequired).toBe(7);
    // technique nodes are a flat min(2, availableDs) transferability check
    expect(getMasteryRequirements('two pointers').breadthMinRequired).toBe(2);
  });

  it('reports no breadth gate for a node with no gate config at all', () => {
    expect(getMasteryRequirements('not-a-real-node').breadthMinRequired).toBeNull();
  });

  it('clamps minUniqueRequired to the node\'s pool when the pool is smaller than the derived requirement', () => {
    // 2-problem pools: ceil(6 * 0.7) = 5 distinct problems, but only 2 exist.
    // Volume is unaffected -- 6 ATTEMPTS across 2 problems is reachable.
    for (const nodeId of ['doubly-linked list', 'memoization', 'monotonic queue']) {
      const requirements = getMasteryRequirements(nodeId);
      expect(requirements.minUniqueRequired).toBe(2);
      expect(requirements.minAttemptsRequired).toBe(6);
    }
  });

  it('leaves minUniqueRequired alone when the pool is bigger than the requirement', () => {
    expect(getMasteryRequirements('array').minUniqueRequired).toBe(30); // pool 1392
    expect(getMasteryRequirements('geometry').minUniqueRequired).toBe(7); // pool 8, tight but legal
  });
});

describe('getMasteryWindowSize', () => {
  it('keeps the full 20-attempt window for nodes whose volume requirement reaches it', () => {
    expect(getMasteryWindowSize('array')).toBe(20); // volume 42
    expect(getMasteryWindowSize('hash table')).toBe(20); // volume 26
  });

  it('scales the window down to the volume requirement for mid-sized nodes', () => {
    expect(getMasteryWindowSize('linked list')).toBe(13);
    expect(getMasteryWindowSize('binary tree')).toBe(14);
  });

  it('floors the window so a small node cannot be forced to a perfect record', () => {
    // volume 6, threshold 0.85 -- an unfloored 6-wide window would demand 6/6.
    expect(getMasteryWindowSize('doubly-linked list')).toBe(10);
    expect(getMasteryWindowSize('memoization')).toBe(10);
  });

  it('falls back to the flat window for configs with no pool to scale against', () => {
    expect(getMasteryWindowSize('not-a-real-node')).toBe(20);
  });
});

describe('calculateMasteryRatio windowing', () => {
  const record = {
    // 20 stored results: 5 failures, then 15 successes
    recent_results: [...Array(5).fill(false), ...Array(15).fill(true)],
    total_attempts: 20,
    successful_attempts: 15,
  };

  it('judges only the most recent N when a window is given', () => {
    expect(calculateMasteryRatio(record, 10)).toBe(1); // last 10 are all successes
  });

  it('still falls back to the cumulative rate when there is no buffer at all', () => {
    expect(calculateMasteryRatio({ recent_results: [], total_attempts: 4, successful_attempts: 3 }, 10)).toBe(0.75);
  });

  it('applies the node\'s own window to a record still carrying a longer buffer', () => {
    // A record written before per-node windows existed keeps 20 entries; a
    // 10-wide node must not be judged over all 20 while waiting to be trimmed.
    const inputs = extractNodeMasteryInputs('memoization', record);
    expect(inputs.masteryRatio).toBe(1);
  });
});

describe('calculateMasteryRatio recency weighting', () => {
  const ratioOf = (results, windowSize) =>
    calculateMasteryRatio({ recent_results: results, total_attempts: results.length, successful_attempts: results.filter(Boolean).length }, windowSize);

  it('separates an improving record from a declining one with the same raw count', () => {
    const improving = [...Array(5).fill(false), ...Array(5).fill(true)]; // oldest first
    const declining = [...Array(5).fill(true), ...Array(5).fill(false)];

    // Both are 5/10 flat. Weighted, the recent half dominates.
    expect(ratioOf(improving, 10)).toBeGreaterThan(0.6);
    expect(ratioOf(declining, 10)).toBeLessThan(0.4);
  });

  it('moves on every success, including one that displaces an older success', () => {
    // The real failure case, from an observed hash table record: 12/20 with
    // the four OLDEST entries all successes, so the next four successes each
    // evict a success and a flat count reports an unchanged 60% four times.
    let buffer = [true, true, true, true, false, true, false, false, false, true,
      false, false, true, false, true, true, false, true, true, true];

    let previous = ratioOf(buffer, 20);
    expect(buffer.filter(Boolean).length / buffer.length).toBe(0.6);

    for (let i = 0; i < 4; i++) {
      buffer = [...buffer.slice(1), true];
      const current = ratioOf(buffer, 20);
      expect(current).toBeGreaterThan(previous);
      // ...while the flat count it replaces stays frozen at 60% throughout
      expect(buffer.filter(Boolean).length / buffer.length).toBe(0.6);
      previous = current;
    }
  });

  it('moves down on every failure, including one that displaces an older failure', () => {
    let buffer = [false, false, false, false, true, true, true, true, true, true];
    let previous = ratioOf(buffer, 10);

    for (let i = 0; i < 3; i++) {
      buffer = [...buffer.slice(1), false];
      const current = ratioOf(buffer, 10);
      expect(current).toBeLessThan(previous);
      previous = current;
    }
  });

  it('leaves all-success and all-failure records at the extremes', () => {
    expect(ratioOf(Array(20).fill(true), 20)).toBe(1);
    expect(ratioOf(Array(20).fill(false), 20)).toBe(0);
  });

  it('weights by the node\'s window, not by how full the buffer happens to be', () => {
    // Same 3 results judged by a 10-wide node and a 20-wide node. The wider
    // window decays more slowly, so the oldest entry -- a failure here --
    // keeps more influence and drags its ratio further down.
    const results = [false, true, true];
    expect(ratioOf(results, 10)).toBeGreaterThan(ratioOf(results, 20));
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
