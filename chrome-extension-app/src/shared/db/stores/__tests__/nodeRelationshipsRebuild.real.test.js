/**
 * Real IndexedDB tests for nodeRelationshipsRebuild.js: the history replay that
 * repopulates node_relationships after the writer changed, and the preview that
 * shows what that replacement would do.
 */

// --- Mocks (must be declared before any imports) ---

jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

// --- Imports ---

import { dbHelper } from '../../index.js';
import {
  replayNodeStrengths,
  buildRebuildPreview,
  previewNodeRelationships,
  rebuildNodeRelationships,
} from '../nodeRelationshipsRebuild.js';
import { updateNodeRelationships, getAllNodeRelationshipStrengths } from '../node_relationships.js';
import { createTestDb, closeTestDb, seedStore, readAll } from '../../../../../test/testDbHelper.js';

const DAY = 24 * 60 * 60 * 1000;
const TWO_SUM = 1;      // {hash table}
const THREE_SUM = 15;   // {array, sorting, two pointers}
const TWO_SUM_II = 26;  // {array, two pointers}

function attempt(leetcodeId, daysAgo, { success = true, timeSpent = 60000 } = {}) {
  return {
    id: `attempt-${leetcodeId}-${daysAgo}`,
    session_id: 'test-session',
    problem_id: `db-uuid-${leetcodeId}`,
    leetcode_id: leetcodeId,
    success,
    time_spent: timeSpent,
    attempt_date: new Date(Date.now() - daysAgo * DAY),
  };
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

describe('replayNodeStrengths', () => {
  it('pairs each attempt with the one before it, and nothing else', () => {
    const { strengths, transitions } = replayNodeStrengths([], [attempt(TWO_SUM, 3), attempt(THREE_SUM, 2)]);

    // hash table against each of 3Sum's three nodes; one fast solve is +0.3 from neutral.
    expect(transitions).toBe(1);
    expect(strengths.size).toBe(3);
    strengths.forEach(({ strength }) => expect(strength).toBeCloseTo(2.3, 5));
    expect([...strengths.keys()].every((key) => key.includes('hash table'))).toBe(true);
  });

  it('records nothing for the first attempt or for back-to-back repeats of one problem', () => {
    const { strengths, transitions } = replayNodeStrengths([], [attempt(THREE_SUM, 3), attempt(THREE_SUM, 2)]);

    expect(transitions).toBe(0);
    expect(strengths.size).toBe(0);
  });

  it('applies only the mild penalty to a first failure', () => {
    const { strengths } = replayNodeStrengths([], [attempt(TWO_SUM, 3), attempt(THREE_SUM, 2, { success: false })]);

    strengths.forEach(({ strength }) => expect(strength).toBeCloseTo(1.9, 5));
  });

  it('skips attempts with no leetcode id or no classified chain without breaking the chain of transitions', () => {
    const noId = { ...attempt(TWO_SUM, 3), id: 'no-id', leetcode_id: undefined };
    const { strengths } = replayNodeStrengths([], [noId, attempt(TWO_SUM, 2), attempt(THREE_SUM, 1)]);

    expect(strengths.size).toBe(3);
  });

  it('stamps each pair with the date of the last attempt that touched it', () => {
    const last = attempt(THREE_SUM, 1);
    const { strengths } = replayNodeStrengths([], [attempt(TWO_SUM, 3), last]);

    strengths.forEach(({ updatedAt }) => expect(updatedAt).toBe(new Date(last.attempt_date).toISOString()));
  });

  it('gives the same strengths as feeding the history through the live writer one attempt at a time', async () => {
    const history = [
      attempt(TWO_SUM, 6),
      attempt(THREE_SUM, 5),
      attempt(TWO_SUM_II, 4),
      attempt(THREE_SUM, 3, { timeSpent: 30 * 60 * 1000 }),
      attempt(TWO_SUM, 2),
    ];
    await seedStore(testDb.db, 'attempts', history);
    for (const entry of history) {
      await updateNodeRelationships(entry);
    }
    const live = await getAllNodeRelationshipStrengths();

    const { strengths } = replayNodeStrengths([], history);

    expect(strengths.size).toBe(live.size);
    strengths.forEach(({ first, second, strength }) => {
      expect(live.get(`${first}-${second}`)).toBeCloseTo(strength, 5);
    });
  });
});

describe('buildRebuildPreview', () => {
  const rebuilt = {
    attemptsReplayed: 4,
    transitions: 3,
    strengths: new Map([
      ['array|sorting', { first: 'array', second: 'sorting', strength: 3.0, updatedAt: 'x' }],
      ['array|hash table', { first: 'array', second: 'hash table', strength: 1.0, updatedAt: 'x' }],
    ]),
  };
  const stored = [
    { node_id1: 'array', node_id2: 'sorting', strength: 2.0 },
    { node_id1: 'greedy', node_id2: 'sorting', strength: 1.2 },
  ];

  it('counts rows present on only one side and the shift on shared pairs', () => {
    const preview = buildRebuildPreview(stored, rebuilt);

    expect(preview.rows).toEqual({ stored: 2, rebuilt: 2 });
    expect(preview.onlyInStored).toBe(1);
    expect(preview.onlyInRebuilt).toBe(1);
    expect(preview.biggestShifts).toEqual([{ pair: 'array – sorting', stored: 2, rebuilt: 3, change: 1 }]);
  });

  it('buckets strengths by the same weak/strong cut-offs the cell ranking uses', () => {
    const preview = buildRebuildPreview(stored, rebuilt);

    expect(preview.buckets.stored).toEqual({ weak: 1, neutral: 1, strong: 0 });
    expect(preview.buckets.rebuilt).toEqual({ weak: 1, neutral: 0, strong: 1 });
  });
});

describe('previewNodeRelationships and rebuildNodeRelationships', () => {
  const stale = { node_id1: 'greedy', node_id2: 'sorting', strength: 4.5, updated_at: '2026-09-01T00:00:00.000Z' };

  beforeEach(async () => {
    await seedStore(testDb.db, 'attempts', [attempt(TWO_SUM, 3), attempt(THREE_SUM, 2)]);
    await seedStore(testDb.db, 'node_relationships', [stale]);
  });

  it('preview reports the difference and writes nothing', async () => {
    const preview = await previewNodeRelationships();

    expect(preview.rows).toEqual({ stored: 1, rebuilt: 3 });
    const rows = await readAll(testDb.db, 'node_relationships');
    expect(rows).toHaveLength(1);
    expect(rows[0].node_id1).toBe('greedy');
  });

  it('rebuild replaces the stored rows with the replayed ones', async () => {
    const result = await rebuildNodeRelationships();

    const rows = await readAll(testDb.db, 'node_relationships');
    expect(result).toMatchObject({ replacedRows: 1, rebuiltRows: 3 });
    expect(rows).toHaveLength(3);
    expect(rows.some((row) => row.node_id1 === 'greedy')).toBe(false);
    rows.forEach((row) => expect(row.strength).toBeCloseTo(2.3, 5));
  });

  it('hands back the replaced rows as an in-memory backup', async () => {
    const result = await rebuildNodeRelationships();

    expect(result.backup.stores.node_relationships.data).toHaveLength(1);
    expect(result.backup.stores.node_relationships.data[0].node_id1).toBe('greedy');
  });

  it('gives the same rows when run twice', async () => {
    await rebuildNodeRelationships();
    const first = (await readAll(testDb.db, 'node_relationships')).map(({ node_id1, node_id2, strength }) => [node_id1, node_id2, strength]);
    await rebuildNodeRelationships();
    const second = (await readAll(testDb.db, 'node_relationships')).map(({ node_id1, node_id2, strength }) => [node_id1, node_id2, strength]);

    expect(second.sort()).toEqual(first.sort());
  });
});
