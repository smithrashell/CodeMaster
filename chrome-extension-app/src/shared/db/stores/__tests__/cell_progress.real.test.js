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

// Only buildCellProgressFromAttempts/calculateCellProgress touch this --
// mocked so replay tests can use synthetic classifications while cellStats.js
// (unmocked below) still supplies real problemCounts/difficulty data.
jest.mock('../../../constants/masteryNodes.js', () => ({
  getProblemClassification: jest.fn(),
  isCreditable: jest.fn(),
}));

import { dbHelper } from '../../index.js';
import { getProblemClassification, isCreditable } from '../../../constants/masteryNodes.js';
import { createTestDb, closeTestDb, seedStore, readAll } from '../../../../../test/testDbHelper.js';
import {
  initializeCellProgress,
  getCellProgressRecord,
  saveCellProgressRecord,
  updateCellProgressForAttempt,
  setCellDifficulty,
  evaluateDifficultyStep,
  availableDifficulties,
  normalizeMaxDifficulty,
  getCellProgress,
  getAllCellProgress,
  buildCellProgressFromAttempts,
  calculateCellProgress,
  calculateCellSampleFloor,
  isCellLocallyMastered,
  calculateCellOverdwellCap,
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
  it('builds a default record starting at easy difficulty when no problemCounts given', () => {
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
      consecutive_fails: 0,
      probe_difficulty: null,
      last_active_at: null,
    });
  });

  it('starts at easy when problemCounts has easy problems', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', { easy: 5, medium: 10, hard: 2 });
    expect(record.current_difficulty).toBe('easy');
  });

  it('starts at the lowest available difficulty when the cell has no easy problems', () => {
    // e.g. array::monotonic queue in the real taxonomy: easy=0, medium=0, hard=3
    const record = initializeCellProgress('array::monotonic queue', 'array', 'monotonic queue', { easy: 0, medium: 0, hard: 3 });
    expect(record.current_difficulty).toBe('hard');
  });

  it('starts at medium when the cell has no easy but has medium problems', () => {
    const record = initializeCellProgress('array::monotonic queue', 'array', 'monotonic queue', { easy: 0, medium: 4, hard: 3 });
    expect(record.current_difficulty).toBe('medium');
  });
});

describe('availableDifficulties', () => {
  it('returns only tiers with a nonzero population, in ascending order', () => {
    expect(availableDifficulties({ easy: 1, medium: 0, hard: 5 })).toEqual(['easy', 'hard']);
    expect(availableDifficulties({ easy: 0, medium: 0, hard: 3 })).toEqual(['hard']);
    expect(availableDifficulties({ easy: 2, medium: 3, hard: 1 })).toEqual(['easy', 'medium', 'hard']);
  });

  it('handles missing/undefined problemCounts gracefully', () => {
    expect(availableDifficulties(undefined)).toEqual([]);
    expect(availableDifficulties({})).toEqual([]);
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
  it('changes current_difficulty and resets recent_results, consecutive_fails, and probe_difficulty', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers');
    updateCellProgressForAttempt(record, 1, true, '2026-01-01T00:00:00.000Z');
    updateCellProgressForAttempt(record, 2, false, '2026-01-02T00:00:00.000Z');
    record.consecutive_fails = 2;
    record.probe_difficulty = 'easy';
    expect(record.recent_results).toHaveLength(2);

    setCellDifficulty(record, 'medium');

    expect(record.current_difficulty).toBe('medium');
    expect(record.recent_results).toEqual([]);
    expect(record.consecutive_fails).toBe(0);
    expect(record.probe_difficulty).toBeNull();
    // Volume/attempted-id history is untouched by a difficulty change
    expect(record.total_attempts).toBe(2);
    expect(record.attempted_problem_ids).toEqual([1, 2]);
  });
});

describe('evaluateDifficultyStep', () => {
  const counts = { easy: 5, medium: 5, hard: 5 };

  it('steps up one level after 3 attempts clear 80% accuracy', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    updateCellProgressForAttempt(record, 1, true, 't1');
    evaluateDifficultyStep(record, true, counts);
    updateCellProgressForAttempt(record, 2, true, 't2');
    evaluateDifficultyStep(record, true, counts);
    updateCellProgressForAttempt(record, 3, true, 't3');
    evaluateDifficultyStep(record, true, counts);

    expect(record.current_difficulty).toBe('medium');
    expect(record.recent_results).toEqual([]); // reset by the step
  });

  it('does not step up before the minimum sample size is reached', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    updateCellProgressForAttempt(record, 1, true, 't1');
    evaluateDifficultyStep(record, true, counts);
    updateCellProgressForAttempt(record, 2, true, 't2');
    evaluateDifficultyStep(record, true, counts);

    expect(record.current_difficulty).toBe('easy');
  });

  it('does not step up when accuracy is below 80%', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    [true, true, false].forEach((success, i) => {
      updateCellProgressForAttempt(record, i + 1, success, `t${i}`);
      evaluateDifficultyStep(record, success, counts);
    });

    // 2/3 = 66.7% < 80%
    expect(record.current_difficulty).toBe('easy');
  });

  it('never steps up past the highest available difficulty', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'hard';

    for (let i = 1; i <= 3; i++) {
      updateCellProgressForAttempt(record, i, true, `t${i}`);
      evaluateDifficultyStep(record, true, counts);
    }

    expect(record.current_difficulty).toBe('hard');
  });

  it('triggers a probe (not a demotion) on 3 consecutive fails', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'medium';

    for (let i = 1; i <= 3; i++) {
      updateCellProgressForAttempt(record, i, false, `t${i}`);
      evaluateDifficultyStep(record, false, counts);
    }

    // Still at medium -- only a probe was queued, not a real demotion
    expect(record.current_difficulty).toBe('medium');
    expect(record.probe_difficulty).toBe('easy');
  });

  it('resumes at the original difficulty when the probe succeeds', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'medium';
    for (let i = 1; i <= 3; i++) {
      updateCellProgressForAttempt(record, i, false, `t${i}`);
      evaluateDifficultyStep(record, false, counts);
    }
    expect(record.probe_difficulty).toBe('easy');

    // The probe problem (served at easy) succeeds
    updateCellProgressForAttempt(record, 4, true, 't4');
    evaluateDifficultyStep(record, true, counts);

    expect(record.current_difficulty).toBe('medium'); // unchanged
    expect(record.probe_difficulty).toBeNull();
    expect(record.consecutive_fails).toBe(0);
  });

  it('steps down for real when the probe also fails', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'medium';
    for (let i = 1; i <= 3; i++) {
      updateCellProgressForAttempt(record, i, false, `t${i}`);
      evaluateDifficultyStep(record, false, counts);
    }
    expect(record.probe_difficulty).toBe('easy');

    // The probe problem (served at easy) also fails -- confirms a real gap
    updateCellProgressForAttempt(record, 4, false, 't4');
    evaluateDifficultyStep(record, false, counts);

    expect(record.current_difficulty).toBe('easy'); // stepped down for real
    expect(record.probe_difficulty).toBeNull();
    expect(record.consecutive_fails).toBe(0);
    expect(record.recent_results).toEqual([]); // window reset for the new tier
  });

  it('logs a floor condition and resets the fail streak instead of probing below the lowest available difficulty', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    // current_difficulty defaults to "easy" -- already the floor

    for (let i = 1; i <= 3; i++) {
      updateCellProgressForAttempt(record, i, false, `t${i}`);
      evaluateDifficultyStep(record, false, counts);
    }

    expect(record.current_difficulty).toBe('easy');
    expect(record.probe_difficulty).toBeNull();
    expect(record.consecutive_fails).toBe(0);
  });

  it('never probes below a cell whose only tier is Hard', () => {
    const hardOnly = { easy: 0, medium: 0, hard: 3 };
    const record = initializeCellProgress('array::monotonic queue', 'array', 'monotonic queue', hardOnly);
    expect(record.current_difficulty).toBe('hard');

    for (let i = 1; i <= 3; i++) {
      updateCellProgressForAttempt(record, i, false, `t${i}`);
      evaluateDifficultyStep(record, false, hardOnly);
    }

    expect(record.current_difficulty).toBe('hard');
    expect(record.probe_difficulty).toBeNull();
  });

  it('resets consecutive_fails to 0 on any success at the current difficulty', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    updateCellProgressForAttempt(record, 1, false, 't1');
    evaluateDifficultyStep(record, false, counts);
    updateCellProgressForAttempt(record, 2, false, 't2');
    evaluateDifficultyStep(record, false, counts);
    expect(record.consecutive_fails).toBe(2);

    updateCellProgressForAttempt(record, 3, true, 't3');
    evaluateDifficultyStep(record, true, counts);

    expect(record.consecutive_fails).toBe(0);
    expect(record.probe_difficulty).toBeNull();
  });

  describe('respecting settings.maxDifficulty as a hard ceiling', () => {
    it('does not step up past the user\'s Easy cap even at 100% accuracy', () => {
      const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
      for (let i = 1; i <= 3; i++) {
        updateCellProgressForAttempt(record, i, true, `t${i}`);
        evaluateDifficultyStep(record, true, counts, 'Easy');
      }

      expect(record.current_difficulty).toBe('easy');
    });

    it('steps up to Medium but not past it when capped at Medium', () => {
      const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
      for (let i = 1; i <= 3; i++) {
        updateCellProgressForAttempt(record, i, true, `t${i}`);
        evaluateDifficultyStep(record, true, counts, 'Medium');
      }
      expect(record.current_difficulty).toBe('medium');

      // Another clean window at Medium -- would normally step up to Hard, but capped
      for (let i = 4; i <= 6; i++) {
        updateCellProgressForAttempt(record, i, true, `t${i}`);
        evaluateDifficultyStep(record, true, counts, 'Medium');
      }
      expect(record.current_difficulty).toBe('medium');
    });

    it('steps all the way to Hard when the setting is "all" (no cap)', () => {
      const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
      record.current_difficulty = 'medium';
      for (let i = 1; i <= 3; i++) {
        updateCellProgressForAttempt(record, i, true, `t${i}`);
        evaluateDifficultyStep(record, true, counts, 'all');
      }

      expect(record.current_difficulty).toBe('hard');
    });

    it('treats a missing setting as no cap (defaults to hard)', () => {
      const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
      record.current_difficulty = 'medium';
      for (let i = 1; i <= 3; i++) {
        updateCellProgressForAttempt(record, i, true, `t${i}`);
        evaluateDifficultyStep(record, true, counts); // no 4th arg
      }

      expect(record.current_difficulty).toBe('hard');
    });

    it('never blocks stepping DOWN (probe or confirmed demotion) — the ceiling only restricts upward movement', () => {
      const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
      record.current_difficulty = 'medium';
      for (let i = 1; i <= 3; i++) {
        updateCellProgressForAttempt(record, i, false, `t${i}`);
        evaluateDifficultyStep(record, false, counts, 'Easy'); // capped at Easy, well below current
      }

      // Probe still triggers down to easy, unaffected by the ceiling being "below" medium
      expect(record.probe_difficulty).toBe('easy');
    });
  });
});

describe('calculateCellSampleFloor', () => {
  it('scales sublinearly with pool size, clamped to [6, 30]', () => {
    // total=15, tiers=3 -> base 6 + ceil(sqrt(1.5))=2 -> 8; unique = ceil(8*0.7)=6
    expect(calculateCellSampleFloor({ easy: 5, medium: 5, hard: 5 })).toEqual({ minAttempts: 8, minUnique: 6 });
    // total=245 (array::dynamic programming's real pool), tiers=3 -> base 6 + ceil(sqrt(24.5))=5 -> 11; unique=ceil(11*0.7)=8
    expect(calculateCellSampleFloor({ easy: 50, medium: 100, hard: 95 })).toEqual({ minAttempts: 11, minUnique: 8 });
    // total=2, tiers=1 -> base 2 + ceil(sqrt(0.2))=1 -> 3, clamped up to the 6 floor; unique=ceil(6*0.7)=5
    expect(calculateCellSampleFloor({ easy: 2, medium: 0, hard: 0 })).toEqual({ minAttempts: 6, minUnique: 5 });
  });

  it('treats missing problemCounts as an empty/zero pool rather than throwing', () => {
    expect(calculateCellSampleFloor(undefined)).toEqual({ minAttempts: 6, minUnique: 5 });
    expect(calculateCellSampleFloor({})).toEqual({ minAttempts: 6, minUnique: 5 });
  });
});

describe('isCellLocallyMastered', () => {
  const counts = { easy: 5, medium: 5, hard: 5 }; // sample floor: 8 attempts / 6 unique

  it('returns false when cellProgress or problemCounts is missing', () => {
    expect(isCellLocallyMastered(null, counts)).toBe(false);
    expect(isCellLocallyMastered({ current_difficulty: 'hard' }, null)).toBe(false);
  });

  it('returns false when current_difficulty has not reached this cell\'s highest available tier', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'medium'; // hard problems exist too
    for (let i = 1; i <= 8; i++) updateCellProgressForAttempt(record, i, true, `t${i}`);

    expect(isCellLocallyMastered(record, counts)).toBe(false);
  });

  it('returns false below the sample floor even with perfect recent accuracy', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'hard';
    for (let i = 1; i <= 3; i++) updateCellProgressForAttempt(record, i, true, `t${i}`); // floor is 8

    expect(isCellLocallyMastered(record, counts)).toBe(false);
  });

  it('returns false below the unique-problem floor, even with enough raw attempts (repeats do not count)', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'hard';
    // 8 total attempts but only 2 distinct problems -- clears minAttempts, not minUnique
    for (let i = 1; i <= 8; i++) updateCellProgressForAttempt(record, (i % 2) + 1, true, `t${i}`);

    expect(record.total_attempts).toBe(8);
    expect(new Set(record.attempted_problem_ids).size).toBe(2);
    expect(isCellLocallyMastered(record, counts)).toBe(false);
  });

  it('returns false when recent accuracy at the ceiling is below the step-up bar', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'hard';
    for (let i = 1; i <= 8; i++) updateCellProgressForAttempt(record, i, i > 5, `t${i}`); // last 5 -> 3/5 = 60%

    expect(record.recent_results.filter(Boolean).length / record.recent_results.length).toBeLessThan(0.8);
    expect(isCellLocallyMastered(record, counts)).toBe(false);
  });

  it('returns true once ceiling difficulty, sample floor, and accuracy are all satisfied', () => {
    const record = initializeCellProgress('array::two pointers', 'array', 'two pointers', counts);
    record.current_difficulty = 'hard';
    for (let i = 1; i <= 8; i++) updateCellProgressForAttempt(record, i, true, `t${i}`);

    expect(isCellLocallyMastered(record, counts)).toBe(true);
  });

  it('never fires for a pool smaller than its own unique floor -- isCellExhausted is the binding trigger there instead', () => {
    const tinyCounts = { easy: 2, medium: 0, hard: 0 }; // minUnique=5, but only 2 real problems exist
    const record = initializeCellProgress('array::monotonic queue', 'array', 'monotonic queue', tinyCounts);
    record.current_difficulty = 'easy';
    for (let i = 1; i <= 6; i++) updateCellProgressForAttempt(record, (i % 2) + 1, true, `t${i}`);

    expect(new Set(record.attempted_problem_ids).size).toBe(2);
    expect(isCellLocallyMastered(record, tinyCounts)).toBe(false);
  });
});

describe('calculateCellOverdwellCap', () => {
  it('is always double calculateCellSampleFloor\'s own minAttempts for the same pool', () => {
    const counts = { easy: 4, medium: 122, hard: 119 }; // array::dynamic programming, real data
    const { minAttempts } = calculateCellSampleFloor(counts);
    expect(minAttempts).toBe(11);
    expect(calculateCellOverdwellCap(counts)).toBe(22);
  });

  it('scales with a tiny pool the same way the sample floor does (both floor-anchored)', () => {
    const tinyCounts = { easy: 2, medium: 0, hard: 0 };
    expect(calculateCellOverdwellCap(tinyCounts)).toBe(calculateCellSampleFloor(tinyCounts).minAttempts * 2);
  });

  it('treats missing problemCounts as an empty pool rather than throwing', () => {
    expect(calculateCellOverdwellCap(undefined)).toBe(calculateCellSampleFloor(undefined).minAttempts * 2);
  });
});

describe('normalizeMaxDifficulty', () => {
  it('maps capitalized settings values to lowercase tiers', () => {
    expect(normalizeMaxDifficulty('Easy')).toBe('easy');
    expect(normalizeMaxDifficulty('Medium')).toBe('medium');
  });

  it('maps "all" (any casing) to hard (no effective cap)', () => {
    expect(normalizeMaxDifficulty('all')).toBe('hard');
    expect(normalizeMaxDifficulty('All')).toBe('hard');
  });

  it('maps missing/undefined/empty to hard (no cap)', () => {
    expect(normalizeMaxDifficulty(undefined)).toBe('hard');
    expect(normalizeMaxDifficulty(null)).toBe('hard');
    expect(normalizeMaxDifficulty('')).toBe('hard');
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

describe('buildCellProgressFromAttempts / calculateCellProgress', () => {
  function mockClassificationsById(classificationsByProblemId) {
    getProblemClassification.mockImplementation((problem) => {
      const id = problem.leetcode_id || problem.id || problem.problem_id;
      return classificationsByProblemId[id] || null;
    });
    isCreditable.mockImplementation((cls) => !!cls && cls.cell_status !== 'fallback');
  }

  it('replays attempts in chronological order regardless of DB insertion order', async () => {
    mockClassificationsById({
      1: { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers' },
    });
    // Seeded out of chronological order -- the store insertion order must not matter.
    await seedStore(testDb.db, 'attempts', [
      { id: 'a2', problem_id: 1, success: true, attempt_date: '2026-01-02T00:00:00.000Z', time_spent: 100 },
      { id: 'a1', problem_id: 1, success: false, attempt_date: '2026-01-01T00:00:00.000Z', time_spent: 100 },
    ]);

    const cellProgressByCell = await buildCellProgressFromAttempts(testDb.db);
    const record = cellProgressByCell.get('array::two pointers');

    expect(record.total_attempts).toBe(2);
    expect(record.successful_attempts).toBe(1);
    // Correct chronological order means the LAST attempt replayed is the
    // success (2026-01-02) -- if order were reversed, recent_results would
    // read [true, false] instead of [false, true].
    expect(record.recent_results).toEqual([false, true]);
    expect(record.last_active_at).toBe('2026-01-02T00:00:00.000Z');
  });

  it('starts an all-Hard cell at "hard" during replay (real pattern_stats.json data)', async () => {
    mockClassificationsById({
      1: { cell: 'hash table::recursion', primary_ds: 'hash table', primary_technique: 'recursion' },
    });
    await seedStore(testDb.db, 'attempts', [
      { id: 'a1', problem_id: 1, success: true, attempt_date: '2026-01-01T00:00:00.000Z', time_spent: 100 },
    ]);

    const cellProgressByCell = await buildCellProgressFromAttempts(testDb.db);

    expect(cellProgressByCell.get('hash table::recursion').current_difficulty).toBe('hard');
  });

  it('resolves a pending probe against the next real historical attempt in that cell', async () => {
    mockClassificationsById({
      1: { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers' },
    });
    // 3 consecutive fails at easy trigger a probe (to a lower tier, but
    // array::two pointers has no tier below easy, so the probe collapses to
    // a floor reset instead of a real step-down -- either way, the 4th
    // attempt (a success) must be replayed AFTER the fail streak, proving
    // ordering-sensitive state carries correctly across the whole replay).
    await seedStore(testDb.db, 'attempts', [
      { id: 'a1', problem_id: 1, success: false, attempt_date: '2026-01-01T00:00:00.000Z', time_spent: 100 },
      { id: 'a2', problem_id: 1, success: false, attempt_date: '2026-01-02T00:00:00.000Z', time_spent: 100 },
      { id: 'a3', problem_id: 1, success: false, attempt_date: '2026-01-03T00:00:00.000Z', time_spent: 100 },
      { id: 'a4', problem_id: 1, success: true, attempt_date: '2026-01-04T00:00:00.000Z', time_spent: 100 },
    ]);

    const cellProgressByCell = await buildCellProgressFromAttempts(testDb.db);
    const record = cellProgressByCell.get('array::two pointers');

    expect(record.total_attempts).toBe(4);
    expect(record.consecutive_fails).toBe(0); // the trailing success reset it
  });

  it('skips attempts that resolve to no classification or a fallback cell', async () => {
    mockClassificationsById({
      1: { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers' },
      2: { cell: 'unknown::unknown', cell_status: 'fallback' },
    });
    await seedStore(testDb.db, 'attempts', [
      { id: 'a1', problem_id: 1, success: true, attempt_date: '2026-01-01T00:00:00.000Z', time_spent: 100 },
      { id: 'a2', problem_id: 2, success: true, attempt_date: '2026-01-02T00:00:00.000Z', time_spent: 100 },
      { id: 'a3', problem_id: 999, success: true, attempt_date: '2026-01-03T00:00:00.000Z', time_spent: 100 }, // no classification at all
    ]);

    const cellProgressByCell = await buildCellProgressFromAttempts(testDb.db);

    expect(cellProgressByCell.size).toBe(1);
    expect(cellProgressByCell.has('array::two pointers')).toBe(true);
  });

  it('returns an empty map when there are no attempts', async () => {
    const cellProgressByCell = await buildCellProgressFromAttempts(testDb.db);
    expect(cellProgressByCell.size).toBe(0);
  });

  it('builds separate records per distinct cell', async () => {
    mockClassificationsById({
      1: { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers' },
      2: { cell: 'graph::depth-first search', primary_ds: 'graph', primary_technique: 'depth-first search' },
    });
    await seedStore(testDb.db, 'attempts', [
      { id: 'a1', problem_id: 1, success: true, attempt_date: '2026-01-01T00:00:00.000Z', time_spent: 100 },
      { id: 'a2', problem_id: 2, success: false, attempt_date: '2026-01-02T00:00:00.000Z', time_spent: 100 },
    ]);

    const cellProgressByCell = await buildCellProgressFromAttempts(testDb.db);

    expect(cellProgressByCell.size).toBe(2);
    expect(cellProgressByCell.get('array::two pointers').successful_attempts).toBe(1);
    expect(cellProgressByCell.get('graph::depth-first search').successful_attempts).toBe(0);
  });

  it('calculateCellProgress writes the rebuilt records to the real store', async () => {
    mockClassificationsById({
      1: { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers' },
    });
    await seedStore(testDb.db, 'attempts', [
      { id: 'a1', problem_id: 1, success: true, attempt_date: '2026-01-01T00:00:00.000Z', time_spent: 100 },
    ]);

    await calculateCellProgress();

    const stored = await readAll(testDb.db, 'cell_progress');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ cell: 'array::two pointers', total_attempts: 1, successful_attempts: 1 });
  });

  it('calculateCellProgress does not throw when there are no attempts (fresh user, harmless no-op)', async () => {
    await expect(calculateCellProgress()).resolves.toBeUndefined();
    expect(await readAll(testDb.db, 'cell_progress')).toEqual([]);
  });

  it('calculateCellProgress prunes a stale record whose cell no longer receives any attempt under current classification', async () => {
    // Simulates a reclassification: this record is left over from before a
    // problem's primary_ds/primary_technique changed, so no attempt classifies
    // into "array::sorting" anymore under the mocked classification below.
    await seedStore(testDb.db, 'cell_progress', [
      initializeCellProgress('array::sorting', 'array', 'sorting'),
    ]);

    mockClassificationsById({
      1: { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers' },
    });
    await seedStore(testDb.db, 'attempts', [
      { id: 'a1', problem_id: 1, success: true, attempt_date: '2026-01-01T00:00:00.000Z', time_spent: 100 },
    ]);

    await calculateCellProgress();

    const stored = await readAll(testDb.db, 'cell_progress');
    expect(stored.map((r) => r.cell)).toEqual(['array::two pointers']);
  });
});

describe('readAll sanity check', () => {
  it('cell_progress store exists in the schema', async () => {
    const all = await readAll(testDb.db, 'cell_progress');
    expect(all).toEqual([]);
  });
});
