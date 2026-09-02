/**
 * Real fake-indexeddb tests for strategy_data.js
 *
 * Uses a real in-memory IndexedDB (via fake-indexeddb) so that DB-accessing
 * functions exercise actual IndexedDB transactions.
 *
 * The store is node-keyed as of v56: the lookup half of this module now
 * re-exports constants/nodePrimers.js (pure, bundled), and the store itself
 * only holds the seeded mirror.
 */

// -- Mocks (before imports) --------------------------------------------------

jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

// Mocked at the JSON module both this store and constants/nodePrimers.js load.
jest.mock('../../../constants/strategy_data.json', () => ({
  generatedFrom: { notes: [] },
  nodes: [
    {
      node: 'array',
      node_type: 'ds',
      overview: 'Array overview',
      strategy: 'Use index-based traversal.',
      trigger: 'Input is a flat indexed sequence.',
    },
    {
      node: 'hash table',
      node_type: 'ds',
      overview: 'Hash table overview',
      strategy: 'Use hash maps for O(1) lookups.',
      trigger: 'You are scanning to answer "have I seen this?"',
    },
  ],
}));

// -- Imports -----------------------------------------------------------------

import { dbHelper } from '../../index.js';
import {
  createTestDb,
  closeTestDb,
  seedStore,
  readAll,
} from '../../../../../test/testDbHelper.js';

import {
  getStrategyForNode,
  getAllStrategyNodes,
  getAllStrategies,
  isStrategyDataLoaded,
  insertStrategyData,
  getAllSeededStrategyNodes,
} from '../strategy_data.js';

// -- Lifecycle ---------------------------------------------------------------

let testDb;

beforeEach(async () => {
  testDb = await createTestDb();
  dbHelper.openDB.mockImplementation(() => Promise.resolve(testDb.db));
});

afterEach(() => {
  closeTestDb(testDb);
});

// -- getStrategyForNode (pure, no DB) ----------------------------------------

describe('getStrategyForNode', () => {
  it('returns primer content for a known node (case-insensitive)', () => {
    const result = getStrategyForNode('Array');
    expect(result).toBeDefined();
    expect(result.node).toBe('array');
    expect(result.overview).toBe('Array overview');
  });

  it('carries the recognition trigger', () => {
    expect(getStrategyForNode('hash table').trigger).toBe(
      'You are scanning to answer "have I seen this?"'
    );
  });

  it('returns null for an unknown node', () => {
    expect(getStrategyForNode('nonexistent')).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(getStrategyForNode('')).toBeNull();
  });

  it('trims surrounding whitespace', () => {
    expect(getStrategyForNode('  ARRAY  ').node).toBe('array');
  });
});

describe('getAllStrategyNodes', () => {
  it('lists every node id with primer content', () => {
    expect(getAllStrategyNodes()).toEqual(['array', 'hash table']);
  });
});

// -- getAllStrategies (real DB) -----------------------------------------------

describe('getAllStrategies', () => {
  it('returns all strategy records from the database', async () => {
    await seedStore(testDb.db, 'strategy_data', [
      { node: 'array', overview: 'Array overview' },
      { node: 'dynamic programming', overview: 'DP overview' },
    ]);

    const result = await getAllStrategies();

    expect(result).toHaveLength(2);
    expect(result.map(s => s.node).sort()).toEqual(['array', 'dynamic programming']);
  });

  it('returns empty array when no strategies exist', async () => {
    const result = await getAllStrategies();
    expect(result).toEqual([]);
  });

  it('returns empty array when openDB throws', async () => {
    dbHelper.openDB.mockRejectedValueOnce(new Error('DB unavailable'));

    const result = await getAllStrategies();
    expect(result).toEqual([]);
  });
});

// -- isStrategyDataLoaded (real DB) ------------------------------------------

describe('isStrategyDataLoaded', () => {
  it('returns true when strategy data exists in the database', async () => {
    await seedStore(testDb.db, 'strategy_data', [
      { node: 'array', overview: 'Array overview' },
    ]);

    const result = await isStrategyDataLoaded();
    expect(result).toBe(true);
  });

  it('returns false when strategy_data store is empty', async () => {
    const result = await isStrategyDataLoaded();
    expect(result).toBe(false);
  });

  it('returns false when openDB throws', async () => {
    dbHelper.openDB.mockRejectedValueOnce(new Error('DB unavailable'));

    const result = await isStrategyDataLoaded();
    expect(result).toBe(false);
  });

  it('returns false when openDB returns null', async () => {
    dbHelper.openDB.mockResolvedValueOnce(null);

    const result = await isStrategyDataLoaded();
    expect(result).toBe(false);
  });
});

// -- insertStrategyData (real DB) --------------------------------------------

describe('insertStrategyData', () => {
  it('inserts every bundled node entry when the store is empty', async () => {
    const count = await insertStrategyData();

    expect(count).toBe(2); // Two entries in the mocked bundle

    const all = await readAll(testDb.db, 'strategy_data');
    expect(all).toHaveLength(2);
    expect(all.map(s => s.node).sort()).toEqual(['array', 'hash table']);
  });

  it('seeds records keyed by node, carrying the trigger through', async () => {
    await insertStrategyData();

    const all = await readAll(testDb.db, 'strategy_data');
    const array = all.find(s => s.node === 'array');
    expect(array.trigger).toBe('Input is a flat indexed sequence.');
    expect(array.node_type).toBe('ds');
  });

  it('skips insertion when data already exists and returns existing count', async () => {
    await seedStore(testDb.db, 'strategy_data', [
      { node: 'array', overview: 'Existing' },
    ]);

    const count = await insertStrategyData();

    expect(count).toBe(1); // Returns existing count, not inserted count

    // Should still only have the original record
    const all = await readAll(testDb.db, 'strategy_data');
    expect(all).toHaveLength(1);
    expect(all[0].overview).toBe('Existing');
  });

  it('throws when openDB fails', async () => {
    dbHelper.openDB.mockRejectedValueOnce(new Error('DB unavailable'));

    await expect(insertStrategyData()).rejects.toThrow('DB unavailable');
  });
});

// -- getAllSeededStrategyNodes (real DB) --------------------------------------

describe('getAllSeededStrategyNodes', () => {
  it('returns all node ids from the database', async () => {
    await seedStore(testDb.db, 'strategy_data', [
      { node: 'array', overview: 'Array overview' },
      { node: 'graph', overview: 'Graph overview' },
      { node: 'trie', overview: 'Trie overview' },
    ]);

    const nodes = await getAllSeededStrategyNodes();

    expect(nodes).toHaveLength(3);
    expect(nodes.sort()).toEqual(['array', 'graph', 'trie']);
  });

  it('returns empty array when no strategies exist', async () => {
    expect(await getAllSeededStrategyNodes()).toEqual([]);
  });

  it('returns empty array when openDB throws', async () => {
    dbHelper.openDB.mockRejectedValueOnce(new Error('DB unavailable'));

    expect(await getAllSeededStrategyNodes()).toEqual([]);
  });
});
