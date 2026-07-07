/**
 * Real fake-indexeddb tests for cell_progress.js
 *
 * Uses a real in-memory IndexedDB (via fake-indexeddb) to exercise actual
 * transaction logic and store reads/writes, matching the pattern used for
 * tag_mastery.js's own tests.
 */

jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

import { dbHelper } from '../../index.js';
import { createTestDb, closeTestDb, seedStore, readAll } from '../../../../../test/testDbHelper.js';
import {
  initializeCellProgress,
  getCellProgressRecord,
  saveCellProgressRecord,
  updateCellProgressForAttempt,
  setCellDifficulty,
  getCellProgress,
  getAllCellProgress,
} from '../cell_progress.js';

let testDb;

beforeEach(async () => {
  testDb = await createTestDb();
  dbHelper.openDB.mockImplementation(() => Promise.resolve(testDb.db));
});

afterEach(() => {
  closeTestDb(testDb);
});

describe('initializeCellProgress', () => {
  it('builds a default record starting at easy difficulty', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');
    expect(record).toEqual({
      cell: 'array::two pointers',
      primary_ds: 'array',
      primary_technique: 'two pointers',
      total_attempts: 0,
      successful_attempts: 0,
      attempted_problem_ids: [],
      current_difficulty: 'easy',
      recent_results: [],
      last_active_at: null,
    });
  });
});

describe('updateCellProgressForAttempt', () => {
  it('increments counters and records the problem id on success', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');

    const updated = updateCellProgressForAttempt(record, 1, true, '2026-01-01T00:00:00.000Z');

    expect(updated.total_attempts).toBe(1);
    expect(updated.successful_attempts).toBe(1);
    expect(updated.attempted_problem_ids).toEqual([1]);
    expect(updated.recent_results).toEqual([true]);
    expect(updated.last_active_at).toBe('2026-01-01T00:00:00.000Z');
  });

  it('does not increment successful_attempts on failure', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');

    updateCellProgressForAttempt(record, 1, false, '2026-01-01T00:00:00.000Z');

    expect(record.total_attempts).toBe(1);
    expect(record.successful_attempts).toBe(0);
    expect(record.recent_results).toEqual([false]);
  });

  it('does not duplicate a problem id already recorded', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');
    updateCellProgressForAttempt(record, 1, true, '2026-01-01T00:00:00.000Z');

    updateCellProgressForAttempt(record, 1, true, '2026-01-02T00:00:00.000Z');

    expect(record.attempted_problem_ids).toEqual([1]);
    expect(record.total_attempts).toBe(2);
  });

  it('does not add a problem id when none is provided', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');

    updateCellProgressForAttempt(record, undefined, true, '2026-01-01T00:00:00.000Z');

    expect(record.attempted_problem_ids).toEqual([]);
    expect(record.total_attempts).toBe(1);
  });

  it('trims recent_results to CELL_DIFFICULTY_WINDOW_SIZE (5)', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');

    for (let i = 1; i <= 7; i++) {
      updateCellProgressForAttempt(record, i, i % 2 === 0, `2026-01-0${i}T00:00:00.000Z`);
    }

    expect(record.recent_results).toHaveLength(5);
    // Oldest two (i=1 false, i=2 true) trimmed off; window is i=3..7
    expect(record.recent_results).toEqual([false, true, false, true, false]);
  });

  it('defensively backfills missing arrays on a malformed record', () => {
    const record = { cell: 'array::two pointers', total_attempts: 0, successful_attempts: 0 };

    updateCellProgressForAttempt(record, 1, true, '2026-01-01T00:00:00.000Z');

    expect(record.attempted_problem_ids).toEqual([1]);
    expect(record.recent_results).toEqual([true]);
  });
});

describe('setCellDifficulty', () => {
  it('changes current_difficulty and resets recent_results', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');
    updateCellProgressForAttempt(record, 1, true, '2026-01-01T00:00:00.000Z');
    updateCellProgressForAttempt(record, 2, false, '2026-01-02T00:00:00.000Z');
    expect(record.recent_results).toHaveLength(2);

    setCellDifficulty(record, 'medium');

    expect(record.current_difficulty).toBe('medium');
    expect(record.recent_results).toEqual([]);
    // Volume/attempted-id history is untouched by a difficulty change
    expect(record.total_attempts).toBe(2);
    expect(record.attempted_problem_ids).toEqual([1, 2]);
  });
});

describe('getCellProgressRecord / saveCellProgressRecord (transaction-scoped)', () => {
  it('reads and writes using an already-open object store', async () => {
    const tx = testDb.db.transaction('cell_progress', 'readwrite');
    const store = tx.objectStore('cell_progress');

    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');
    await saveCellProgressRecord(store, record);

    const fetched = await getCellProgressRecord(store, 'array::two pointers');
    expect(fetched).toEqual(record);
  });

  it('resolves undefined for a cell with no record', async () => {
    const tx = testDb.db.transaction('cell_progress', 'readonly');
    const store = tx.objectStore('cell_progress');

    const fetched = await getCellProgressRecord(store, 'nonexistent::cell');
    expect(fetched).toBeUndefined();
  });
});

describe('getCellProgress (standalone read)', () => {
  it('returns the record for a given cell', async () => {
    await seedStore(testDb.db, 'cell_progress', [
      initializeCellProgress('array::two pointers', 'array', 'two pointers'),
    ]);

    const result = await getCellProgress('array::two pointers');

    expect(result.cell).toBe('array::two pointers');
  });

  it('returns undefined when no record exists', async () => {
    const result = await getCellProgress('nonexistent::cell');
    expect(result).toBeUndefined();
  });
});

describe('getAllCellProgress', () => {
  it('returns every cell_progress record', async () => {
    await seedStore(testDb.db, 'cell_progress', [
      initializeCellProgress('array::two pointers', 'array', 'two pointers'),
      initializeCellProgress('graph::depth-first search', 'graph', 'depth-first search'),
    ]);

    const result = await getAllCellProgress();

    expect(result).toHaveLength(2);
    const cells = result.map(r => r.cell).sort();
    expect(cells).toEqual(['array::two pointers', 'graph::depth-first search']);
  });

  it('returns an empty array when the store is empty', async () => {
    const result = await getAllCellProgress();
    expect(result).toEqual([]);
  });
});

describe('readAll sanity check', () => {
  it('cell_progress store exists in the schema', async () => {
    const all = await readAll(testDb.db, 'cell_progress');
    expect(all).toEqual([]);
  });
});
