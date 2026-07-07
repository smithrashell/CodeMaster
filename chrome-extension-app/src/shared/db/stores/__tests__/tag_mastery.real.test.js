/**
 * Real fake-indexeddb tests for tag_mastery.js
 *
 * Uses a real in-memory IndexedDB (via fake-indexeddb) instead of mocking
 * the database layer. This exercises actual transaction logic, store reads/writes,
 * and all internal helper functions for maximum code coverage.
 *
 * Note on calculateTagMastery():
 *   A transaction ordering bug was fixed where getLadderCoverage() opened a
 *   second transaction inside a loop that already held an active readwrite
 *   transaction on tag_mastery. Ladder coverage is now pre-fetched before
 *   the write transaction, matching the pattern in updateTagMasteryRecords().
 */

// Mock logger before all other imports
jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

// Mock the DB index -- will be wired to real fake-indexeddb in beforeEach
jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

// Mock the node-mastery lookup layer -- incremental crediting now resolves a
// problem's primary_ds/primary_technique through this module instead of
// reading problem.tags directly.
jest.mock('../../../constants/masteryNodes.js', () => ({
  getProblemClassification: jest.fn(),
  isCreditable: jest.fn((cls) => !!cls && cls.cell_status !== 'fallback'),
  getNodeConfig: jest.fn(),
  getAllNodeIds: jest.fn(() => ['array', 'graph', 'two pointers', 'depth-first search']),
  isDsNode: jest.fn((id) => ['array', 'graph'].includes(id)),
}));

// StorageService.getSettings() detects "content script context" via
// window.location.protocol, which is always true-ish under jsdom -- it would
// silently ignore anything seeded in the real settings store and always
// return hardcoded defaults. Mock it directly instead so maxDifficulty is
// actually controllable per test.
jest.mock('../../../services/storage/storageService.js', () => ({
  StorageService: { getSettings: jest.fn() },
}));

import { dbHelper } from '../../index.js';
import { getProblemClassification, getNodeConfig } from '../../../constants/masteryNodes.js';
import { StorageService } from '../../../services/storage/storageService.js';
import {
  createTestDb,
  closeTestDb,
  seedStore,
  readAll,
} from '../../../../../test/testDbHelper.js';
import {
  updateTagMasteryForAttempt,
  calculateTagMastery,
  getTagMastery,
  calculateTagSimilarity,
  getAllTagMastery,
  upsertTagMastery,
} from '../tag_mastery.js';

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
let testDb;

beforeEach(async () => {
  testDb = await createTestDb();
  dbHelper.openDB.mockImplementation(() => Promise.resolve(testDb.db));
  // Matches the real default (_createDefaultSettings in storageService.js) --
  // no difficulty cap unless a test explicitly overrides it.
  StorageService.getSettings.mockResolvedValue({ maxDifficulty: 'all' });
});

afterEach(() => {
  closeTestDb(testDb);
});

// ---------------------------------------------------------------------------
// Helper factories
// ---------------------------------------------------------------------------
function makeMasteryRecord(tag, overrides = {}) {
  return {
    tag,
    total_attempts: 0,
    successful_attempts: 0,
    attempted_problem_ids: [],
    decay_score: 1,
    mastered: false,
    strength: 0,
    mastery_date: null,
    last_practiced: null,
    recent_results: [],
    ...overrides,
  };
}

function makePatternLadder(tag, problems = []) {
  return {
    tag,
    problems,
  };
}

function makeClassification(overrides = {}) {
  const primary_ds = overrides.primary_ds ?? 'array';
  const primary_technique = overrides.primary_technique ?? 'two pointers';
  return {
    primary_ds,
    primary_technique,
    cell: `${primary_ds}::${primary_technique}`,
    cell_status: 'confirmed',
    ...overrides,
  };
}

function makeNodeConfig(overrides = {}) {
  return {
    masteryThreshold: 0.80,
    minAttemptsRequired: 6,
    minUniqueRequired: 5,
    breadthGate: { minRequired: 2 },
    ...overrides,
  };
}


// ---------------------------------------------------------------------------
// updateTagMasteryForAttempt
// ---------------------------------------------------------------------------
describe('updateTagMasteryForAttempt', () => {
  beforeEach(() => {
    getProblemClassification.mockReturnValue(makeClassification());
    getNodeConfig.mockReturnValue(makeNodeConfig());
  });

  it('credits both the primary_ds and primary_technique node for a classified problem', async () => {
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', []),
      makePatternLadder('two pointers', []),
    ]);

    const problem = { title: 'Two Sum', leetcode_id: 1 };
    const attempt = { success: true };

    await updateTagMasteryForAttempt(problem, attempt);

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(2);
    const arrayRec = records.find(r => r.tag === 'array');
    const techRec = records.find(r => r.tag === 'two pointers');
    expect(arrayRec.node_type).toBe('ds');
    expect(arrayRec.total_attempts).toBe(1);
    expect(arrayRec.successful_attempts).toBe(1);
    expect(arrayRec.attempted_problem_ids).toContain(1);
    expect(arrayRec.techniques_touched).toEqual(['two pointers']);
    expect(arrayRec.last_practiced).toBeTruthy();
    expect(techRec.node_type).toBe('technique');
    expect(techRec.ds_touched).toEqual(['array']);

    // Same attempt also writes a cell_progress record, in the same transaction
    const cellRecords = await readAll(testDb.db, 'cell_progress');
    expect(cellRecords).toHaveLength(1);
    expect(cellRecords[0]).toMatchObject({
      cell: 'array::two pointers',
      primary_ds: 'array',
      primary_technique: 'two pointers',
      total_attempts: 1,
      successful_attempts: 1,
      current_difficulty: 'easy',
      attempted_problem_ids: [1],
      recent_results: [true],
    });
  });

  it('increments counters on an existing mastery record', async () => {
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 3,
        successful_attempts: 2,
        attempted_problem_ids: [1],
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', []),
      makePatternLadder('two pointers', []),
    ]);

    const problem = { title: 'Two Sum', leetcode_id: 2 };
    const attempt = { success: false };

    await updateTagMasteryForAttempt(problem, attempt);

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    expect(arrayRec.total_attempts).toBe(4);
    expect(arrayRec.successful_attempts).toBe(2); // no increment for failure
    expect(arrayRec.attempted_problem_ids).toContain(2);
  });

  it('does not duplicate problem_id if already in attempted_problem_ids', async () => {
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 1,
        successful_attempts: 1,
        attempted_problem_ids: [1],
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', []),
      makePatternLadder('two pointers', []),
    ]);

    const problem = { title: 'Two Sum', leetcode_id: 1 };
    const attempt = { success: true };

    await updateTagMasteryForAttempt(problem, attempt);

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    expect(arrayRec.attempted_problem_ids).toEqual([1]);
    expect(arrayRec.total_attempts).toBe(2);
  });

  it('skips update when the problem has no classification', async () => {
    getProblemClassification.mockReturnValue(null);
    const problem = { title: 'Unknown', leetcode_id: 999 };
    const attempt = { success: true };

    await updateTagMasteryForAttempt(problem, attempt);

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(0);
    expect(await readAll(testDb.db, 'cell_progress')).toHaveLength(0);
  });

  it('skips update when the problem is fallback-classified', async () => {
    getProblemClassification.mockReturnValue(makeClassification({ cell_status: 'fallback' }));
    const problem = { title: 'Unclassified', leetcode_id: 998 };
    const attempt = { success: true };

    await updateTagMasteryForAttempt(problem, attempt);

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(0);
    expect(await readAll(testDb.db, 'cell_progress')).toHaveLength(0);
  });

  it('credits different nodes for problems in different cells', async () => {
    await seedStore(testDb.db, 'pattern_ladders', []);

    getProblemClassification.mockReturnValueOnce(
      makeClassification({ primary_ds: 'array', primary_technique: 'two pointers' })
    );
    await updateTagMasteryForAttempt({ title: 'P1', leetcode_id: 1 }, { success: true });

    getProblemClassification.mockReturnValueOnce(
      makeClassification({ primary_ds: 'graph', primary_technique: 'depth-first search' })
    );
    await updateTagMasteryForAttempt({ title: 'P2', leetcode_id: 2 }, { success: false });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(4);
    const tags = records.map(r => r.tag).sort();
    expect(tags).toEqual(['array', 'depth-first search', 'graph', 'two pointers']);

    // Two distinct cells visited -> two distinct cell_progress records
    const cellRecords = await readAll(testDb.db, 'cell_progress');
    const cells = cellRecords.map(c => c.cell).sort();
    expect(cells).toEqual(['array::two pointers', 'graph::depth-first search']);
  });

  it('initializes a Hard-only cell at "hard", not the naive "easy" default (real pattern_stats.json data)', async () => {
    // array::monotonic queue is genuinely {easy:0, medium:0, hard:3} in the
    // real bundled taxonomy — this is the exact scenario the cellStats.js
    // wiring exists to get right (see cell_progress.js's initializeCellProgress).
    getProblemClassification.mockReturnValue(
      makeClassification({ primary_ds: 'array', primary_technique: 'monotonic queue' })
    );
    await seedStore(testDb.db, 'pattern_ladders', []);

    await updateTagMasteryForAttempt({ title: 'Sliding Window Maximum', leetcode_id: 239 }, { success: true });

    const cellRecords = await readAll(testDb.db, 'cell_progress');
    const cellRecord = cellRecords.find(c => c.cell === 'array::monotonic queue');
    expect(cellRecord.current_difficulty).toBe('hard');
  });

  it('steps a cell up in difficulty across real attempts when accuracy clears the threshold (default settings, no cap)', async () => {
    getProblemClassification.mockReturnValue(
      makeClassification({ primary_ds: 'array', primary_technique: 'two pointers' })
    );
    await seedStore(testDb.db, 'pattern_ladders', []);
    // beforeEach already sets maxDifficulty: 'all' (no cap)

    for (let i = 1; i <= 3; i++) {
      await updateTagMasteryForAttempt({ title: `P${i}`, leetcode_id: i }, { success: true });
    }

    const cellRecords = await readAll(testDb.db, 'cell_progress');
    const cellRecord = cellRecords.find(c => c.cell === 'array::two pointers');
    expect(cellRecord.current_difficulty).toBe('medium');
  });

  it('does not step a cell above the user\'s configured maxDifficulty even at 100% accuracy', async () => {
    getProblemClassification.mockReturnValue(
      makeClassification({ primary_ds: 'array', primary_technique: 'two pointers' })
    );
    await seedStore(testDb.db, 'pattern_ladders', []);
    StorageService.getSettings.mockResolvedValue({ maxDifficulty: 'Easy' });

    for (let i = 1; i <= 3; i++) {
      await updateTagMasteryForAttempt({ title: `P${i}`, leetcode_id: i }, { success: true });
    }

    const cellRecords = await readAll(testDb.db, 'cell_progress');
    const cellRecord = cellRecords.find(c => c.cell === 'array::two pointers');
    expect(cellRecord.current_difficulty).toBe('easy');
  });

  it('sets mastered=true when all mastery gates including breadth are satisfied', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ breadthGate: { minRequired: 1 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 5,
        successful_attempts: 5,
        attempted_problem_ids: [1, 2, 3, 4],
        techniques_touched: ['two pointers'],
      }),
    ]);
    // 3 of 4 ladder problems attempted = 75% >= 70%
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
        { id: 4, attempted: false },
      ]),
    ]);

    const problem = { title: 'Final', leetcode_id: 5 };
    const attempt = { success: true };

    await updateTagMasteryForAttempt(problem, attempt);

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    // 6 total, 6 successful, 5 unique >= 5, 100% accuracy >= 80%, 75% ladder >= 70%, breadth 1 >= 1
    expect(arrayRec.mastered).toBe(true);
    expect(arrayRec.mastery_date).toBeTruthy();
  });

  it('does not set mastered when breadth (distinct techniques touched) is below requirement', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ breadthGate: { minRequired: 2 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 5,
        successful_attempts: 5,
        attempted_problem_ids: [1, 2, 3, 4],
        techniques_touched: ['two pointers'], // only 1 distinct technique
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', []);

    await updateTagMasteryForAttempt({ title: 'Final', leetcode_id: 5 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    // 1 distinct technique touched < 2 required -> not mastered despite other gates passing
    expect(arrayRec.mastered).toBe(false);
  });

  it('does not set mastered when accuracy is below threshold', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ masteryThreshold: 0.80, minAttemptsRequired: 3, minUniqueRequired: 2, breadthGate: { minRequired: 1 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 2,
        successful_attempts: 0,
        attempted_problem_ids: [1, 2],
        recent_results: [false, false],
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
      ]),
    ]);

    await updateTagMasteryForAttempt({ title: 'Fail', leetcode_id: 3 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    // 3 total, 1 success -> 33% accuracy < 80%
    expect(arrayRec.mastered).toBe(false);
  });

  it('does not set mastered when ladder coverage is below threshold', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ breadthGate: { minRequired: 1 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 5,
        successful_attempts: 5,
        attempted_problem_ids: [1, 2, 3, 4],
        techniques_touched: ['two pointers'],
      }),
    ]);
    // Only 1 of 10 attempted = 10% < 70% -- a real (non-empty) ladder that IS under threshold,
    // as opposed to no ladder at all which now passes vacuously.
    const ladderProblems = [];
    for (let i = 1; i <= 10; i++) {
      ladderProblems.push({ id: `lp${i}`, attempted: i === 1 });
    }
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', ladderProblems),
    ]);

    await updateTagMasteryForAttempt({ title: 'Test', leetcode_id: 5 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records.find(r => r.tag === 'array').mastered).toBe(false);
  });

  it('does not set mastered when volume (total_attempts) is below min_attempts_required', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ masteryThreshold: 0.50, minAttemptsRequired: 10, minUniqueRequired: 7, breadthGate: { minRequired: 1 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 1,
        successful_attempts: 1,
        attempted_problem_ids: [1],
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [{ id: 1, attempted: true }]),
    ]);

    await updateTagMasteryForAttempt({ title: 'Test', leetcode_id: 2 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    // 2 total < 10 required
    expect(records.find(r => r.tag === 'array').mastered).toBe(false);
  });

  it('does not set mastered when unique problems count is below threshold', async () => {
    // min_attempts_required=4, min_unique=3
    getNodeConfig.mockReturnValue(makeNodeConfig({ masteryThreshold: 0.50, minAttemptsRequired: 4, minUniqueRequired: 3, breadthGate: { minRequired: 1 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 3,
        successful_attempts: 3,
        attempted_problem_ids: [1], // only 1 unique problem
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
      ]),
    ]);

    // Same problem again -- unique count stays at 1
    await updateTagMasteryForAttempt({ title: 'Test', leetcode_id: 1 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    // 4 total, 4 successful, but only 1 unique problem < 3 required
    expect(records.find(r => r.tag === 'array').mastered).toBe(false);
  });

  it('calculates strength as rounded mastery ratio percentage', async () => {
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 2,
        successful_attempts: 1,
        attempted_problem_ids: [1],
        recent_results: [true, false],
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', []),
    ]);

    await updateTagMasteryForAttempt({ title: 'Test', leetcode_id: 2 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    // 3 total, 2 successful -> 66.67% -> Math.round(66.67) = 67
    expect(records.find(r => r.tag === 'array').strength).toBe(67);
  });

  it('uses leetcode_id as fallback problem identifier', async () => {
    await seedStore(testDb.db, 'pattern_ladders', []);

    const problem = { title: 'Test', leetcode_id: 42 };
    await updateTagMasteryForAttempt(problem, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records.find(r => r.tag === 'array').attempted_problem_ids).toContain(42);
  });

  it('uses problem.id as last-resort problem identifier', async () => {
    await seedStore(testDb.db, 'pattern_ladders', []);

    const problem = { title: 'Test', id: 'fallback-id' };
    await updateTagMasteryForAttempt(problem, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records.find(r => r.tag === 'array').attempted_problem_ids).toContain('fallback-id');
  });

  it('applies custom thresholds from node config', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ masteryThreshold: 0.50, minAttemptsRequired: 2, minUniqueRequired: 2, breadthGate: { minRequired: 1 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 1,
        successful_attempts: 1,
        attempted_problem_ids: [1],
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
      ]),
    ]);

    await updateTagMasteryForAttempt({ title: 'Test', leetcode_id: 2 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    // 2 total, 2 successful -> 100% >= 50%, 2 unique >= 2, volume 2 >= 2
    expect(records.find(r => r.tag === 'array').mastered).toBe(true);
  });

  it('uses default thresholds when node config is missing', async () => {
    getNodeConfig.mockReturnValue(null);
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 3,
        successful_attempts: 3,
        attempted_problem_ids: [1, 2, 3],
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
      ]),
    ]);

    await updateTagMasteryForAttempt({ title: 'Test', leetcode_id: 4 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    // 4 total < 6 default min -> not mastered even with 100% accuracy
    expect(records.find(r => r.tag === 'array').mastered).toBe(false);
  });

  it('throws and propagates errors from DB operations', async () => {
    dbHelper.openDB.mockRejectedValue(new Error('DB connection failed'));

    const problem = { title: 'Test', leetcode_id: 1 };
    const attempt = { success: true };

    await expect(updateTagMasteryForAttempt(problem, attempt)).rejects.toThrow('DB connection failed');
  });

  it('ladder gate passes vacuously when no pattern_ladder exists for the node', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ masteryThreshold: 0.5, minAttemptsRequired: 1, minUniqueRequired: 1, breadthGate: { minRequired: 1 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', { node_type: 'ds', techniques_touched: ['two pointers'] }),
    ]);
    // No pattern_ladders seeded at all

    await updateTagMasteryForAttempt({ title: 'Test', leetcode_id: 1 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    // No ladder exists (total=0) -> ladderOK vacuously true -> mastered since other gates pass
    expect(records.find(r => r.tag === 'array').mastered).toBe(true);
  });

  it('preserves existing mastery when already mastered and subsequent attempt passes gates', async () => {
    const originalDate = '2025-01-15T10:00:00.000Z';
    getNodeConfig.mockReturnValue(makeNodeConfig({ breadthGate: { minRequired: 1 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 10,
        successful_attempts: 10,
        attempted_problem_ids: [1, 2, 3, 4, 5],
        mastered: true,
        mastery_date: originalDate,
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
      ]),
    ]);

    await updateTagMasteryForAttempt({ title: 'Continue', leetcode_id: 6 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    // Should still be mastered (wasAlreadyMastered was true, all gates still pass)
    expect(arrayRec.mastered).toBe(true);
    // mastery_date should NOT be overwritten since mastery was already true
    expect(arrayRec.mastery_date).toBe(originalDate);
  });

  it('does not add problem_id when problem has no id fields at all', async () => {
    await seedStore(testDb.db, 'pattern_ladders', []);

    // Problem with no problem_id, leetcode_id, or id
    const problem = { title: 'Anonymous' };
    await updateTagMasteryForAttempt(problem, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(2);
    // problemId would be undefined, so the condition `if (problemId && ...)` is false
    expect(records.find(r => r.tag === 'array').attempted_problem_ids).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Windowed mastery (recent_results ring buffer)
// ---------------------------------------------------------------------------
describe('windowed mastery', () => {
  beforeEach(() => {
    getProblemClassification.mockReturnValue(makeClassification());
    getNodeConfig.mockReturnValue(makeNodeConfig({ breadthGate: { minRequired: 1 } }));
  });

  it('builds recent_results ring buffer on each attempt', async () => {
    await seedStore(testDb.db, 'pattern_ladders', []);

    const problem = { title: 'Test', leetcode_id: 1 };
    await updateTagMasteryForAttempt(problem, { success: true });
    await updateTagMasteryForAttempt(problem, { success: false });
    await updateTagMasteryForAttempt(problem, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records.find(r => r.tag === 'array').recent_results).toEqual([true, false, true]);
  });

  it('trims ring buffer to MASTERY_WINDOW_SIZE', async () => {
    const fullBuffer = Array(20).fill(false);
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 20,
        successful_attempts: 0,
        attempted_problem_ids: [1],
        recent_results: fullBuffer,
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', []);

    const problem = { title: 'Test', leetcode_id: 2 };
    await updateTagMasteryForAttempt(problem, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    expect(arrayRec.recent_results).toHaveLength(20);
    expect(arrayRec.recent_results[19]).toBe(true);
    expect(arrayRec.recent_results[0]).toBe(false);
  });

  it('uses windowed rate for mastery instead of cumulative', async () => {
    // 100 total at 40% cumulative, but last 19 were all successful
    const recentResults = Array(19).fill(true);
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 100,
        successful_attempts: 40,
        attempted_problem_ids: [1, 2, 3, 4, 5],
        recent_results: recentResults,
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
      ]),
    ]);

    const problem = { title: 'Test', leetcode_id: 6 };
    await updateTagMasteryForAttempt(problem, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    // Windowed: 20/20 = 100% >= 80%, cumulative would be 41/101 = 40.6%
    expect(records.find(r => r.tag === 'array').mastered).toBe(true);
  });

  it('falls back to cumulative when recent_results is missing', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ masteryThreshold: 0.80, minAttemptsRequired: 3, minUniqueRequired: 3, breadthGate: { minRequired: 1 } }));
    // Deliberately omit recent_results from the override to simulate old record
    const record = makeMasteryRecord('array', {
      node_type: 'ds',
      total_attempts: 2,
      successful_attempts: 0,
      attempted_problem_ids: [1, 2],
      techniques_touched: ['two pointers'],
    });
    delete record.recent_results;
    await seedStore(testDb.db, 'tag_mastery', [record]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
      ]),
    ]);

    const problem = { title: 'Test', leetcode_id: 3 };
    await updateTagMasteryForAttempt(problem, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    // After update, recent_results = [true] (only new attempt), windowed = 100%
    // But volume = 3, unique = 3, accuracy = 100% >= 80%, ladder = 100%
    expect(arrayRec.recent_results).toEqual([true]);
    expect(arrayRec.mastered).toBe(true);
  });

  it('demotion hysteresis prevents oscillation above demotion threshold', async () => {
    // Already mastered, but windowed rate will drop below mastery threshold
    const recentResults = Array(14).fill(true).concat(Array(5).fill(false));
    // 14/19 = 73.7% < 80% threshold, but >= 70% demotion threshold
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 50,
        successful_attempts: 40,
        attempted_problem_ids: [1, 2, 3, 4, 5],
        mastered: true,
        mastery_date: '2025-01-01T00:00:00.000Z',
        recent_results: recentResults,
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
      ]),
    ]);

    const problem = { title: 'Test', leetcode_id: 6 };
    await updateTagMasteryForAttempt(problem, { success: false });

    const records = await readAll(testDb.db, 'tag_mastery');
    const arrayRec = records.find(r => r.tag === 'array');
    // 14/20 = 70% < 80% but >= 70% demotion threshold -> stays mastered
    expect(arrayRec.mastered).toBe(true);
    expect(arrayRec.mastery_date).toBe('2025-01-01T00:00:00.000Z');
  });

  it('demotes when windowed rate drops below demotion threshold', async () => {
    // Already mastered, windowed rate will drop well below
    const recentResults = Array(11).fill(true).concat(Array(8).fill(false));
    // 11/19 = 57.9%
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 50,
        successful_attempts: 40,
        attempted_problem_ids: [1, 2, 3, 4, 5],
        mastered: true,
        mastery_date: '2025-01-01T00:00:00.000Z',
        recent_results: recentResults,
        techniques_touched: ['two pointers'],
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: true },
        { id: 3, attempted: true },
      ]),
    ]);

    const problem = { title: 'Test', leetcode_id: 6 };
    await updateTagMasteryForAttempt(problem, { success: false });

    const records = await readAll(testDb.db, 'tag_mastery');
    // 11/20 = 55% < 70% demotion threshold -> demoted
    expect(records.find(r => r.tag === 'array').mastered).toBe(false);
  });

  it('demotes when breadth regresses below requirement even if accuracy holds', async () => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ breadthGate: { minRequired: 2 } }));
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', {
        node_type: 'ds',
        total_attempts: 50,
        successful_attempts: 50,
        attempted_problem_ids: [1, 2, 3, 4, 5],
        mastered: true,
        mastery_date: '2025-01-01T00:00:00.000Z',
        recent_results: Array(20).fill(true),
        techniques_touched: ['two pointers'], // only 1 distinct technique, requirement is 2
      }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', []);

    await updateTagMasteryForAttempt({ title: 'Test', leetcode_id: 6 }, { success: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    // Breadth never satisfied (still only 1 distinct technique) -> demoted despite perfect accuracy
    expect(records.find(r => r.tag === 'array').mastered).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// calculateTagMastery
// ---------------------------------------------------------------------------
describe('calculateTagMastery', () => {
  // getAllNodeIds is mocked (top of file) to this fixed 4-node universe so
  // "writes all node records" assertions have a known, small count to check.
  function makeAttempt(overrides = {}) {
    return {
      id: `a-${Math.random()}`,
      leetcode_id: 1,
      success: true,
      attempt_date: new Date().toISOString(),
      ...overrides,
    };
  }

  beforeEach(() => {
    getNodeConfig.mockReturnValue(makeNodeConfig({ breadthGate: { minRequired: 1 } }));
  });

  it('credits both nodes for each classified attempt and writes every node in the universe', async () => {
    getProblemClassification.mockImplementation((p) =>
      p.leetcode_id === 1 ? makeClassification({ primary_ds: 'array', primary_technique: 'two pointers' }) : null
    );
    await seedStore(testDb.db, 'attempts', [
      makeAttempt({ leetcode_id: 1, success: true }),
      makeAttempt({ leetcode_id: 1, success: false }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', []);

    await calculateTagMastery();

    const records = await readAll(testDb.db, 'tag_mastery');
    // Mocked getAllNodeIds() returns 4 ids -- every one gets a record, touched or not
    expect(records).toHaveLength(4);
    const arrayRec = records.find(r => r.tag === 'array');
    expect(arrayRec.node_type).toBe('ds');
    expect(arrayRec.total_attempts).toBe(2);
    expect(arrayRec.successful_attempts).toBe(1);
    expect(arrayRec.techniques_touched).toEqual(['two pointers']);
    const techRec = records.find(r => r.tag === 'two pointers');
    expect(techRec.node_type).toBe('technique');
    expect(techRec.ds_touched).toEqual(['array']);
    // Untouched nodes are still written, with zeroed stats
    const graphRec = records.find(r => r.tag === 'graph');
    expect(graphRec.total_attempts).toBe(0);
    expect(graphRec.mastered).toBe(false);
    expect(graphRec.decay_score).toBe(1);
  });

  it('skips attempts that resolve to no classification or a fallback cell', async () => {
    getProblemClassification.mockImplementation((p) => {
      if (p.leetcode_id === 1) return makeClassification({ cell_status: 'fallback' });
      return null; // leetcode_id 2: unresolvable
    });
    await seedStore(testDb.db, 'attempts', [
      makeAttempt({ leetcode_id: 1 }),
      makeAttempt({ leetcode_id: 2 }),
    ]);
    await seedStore(testDb.db, 'pattern_ladders', []);

    await calculateTagMastery();

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records.find(r => r.tag === 'array').total_attempts).toBe(0);
  });

  it('prunes existing records outside the 40-node universe', async () => {
    await seedStore(testDb.db, 'tag_mastery', [
      { tag: 'ordered set', total_attempts: 5, mastered: false }, // legacy flat tag, not a node
      makeMasteryRecord('array', { node_type: 'ds' }),
    ]);
    await seedStore(testDb.db, 'attempts', []);
    await seedStore(testDb.db, 'pattern_ladders', []);

    await calculateTagMastery();

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records.find(r => r.tag === 'ordered set')).toBeUndefined();
    expect(records.find(r => r.tag === 'array')).toBeDefined();
  });

  it('does not grant demotion hysteresis grace to a pre-migration record lacking node_type', async () => {
    getProblemClassification.mockReturnValue(
      makeClassification({ primary_ds: 'array', primary_technique: 'two pointers' })
    );
    getNodeConfig.mockReturnValue(
      makeNodeConfig({ masteryThreshold: 0.80, minAttemptsRequired: 1, minUniqueRequired: 1, breadthGate: { minRequired: 1 } })
    );
    // Pre-migration record: mastered=true but no node_type field at all
    await seedStore(testDb.db, 'tag_mastery', [
      { tag: 'array', mastered: true, mastery_date: '2024-01-01T00:00:00.000Z', total_attempts: 50, successful_attempts: 50, attempted_problem_ids: [] },
    ]);
    await seedStore(testDb.db, 'attempts', [makeAttempt({ leetcode_id: 1, success: false })]);
    await seedStore(testDb.db, 'pattern_ladders', []);

    await calculateTagMastery();

    const records = await readAll(testDb.db, 'tag_mastery');
    // 0% accuracy < 80% threshold; no hysteresis grace since the prior record predates node mastery
    expect(records.find(r => r.tag === 'array').mastered).toBe(false);
  });

  it('grants demotion hysteresis grace to a record already computed under node mastery', async () => {
    getProblemClassification.mockReturnValue(
      makeClassification({ primary_ds: 'array', primary_technique: 'two pointers' })
    );
    getNodeConfig.mockReturnValue(
      makeNodeConfig({ masteryThreshold: 0.80, minAttemptsRequired: 1, minUniqueRequired: 1, breadthGate: { minRequired: 1 } })
    );
    await seedStore(testDb.db, 'tag_mastery', [
      {
        tag: 'array', node_type: 'ds', mastered: true, mastery_date: '2025-01-01T00:00:00.000Z',
        total_attempts: 0, successful_attempts: 0, attempted_problem_ids: [],
      },
    ]);
    // 19 successes then 1 failure recorded via attempt history -> windowed rate 19/20 = 95%, still >= demotion threshold
    const attempts = Array.from({ length: 19 }, (_, i) => makeAttempt({ leetcode_id: i + 2, success: true }));
    attempts.push(makeAttempt({ leetcode_id: 1, success: false }));
    await seedStore(testDb.db, 'attempts', attempts);
    await seedStore(testDb.db, 'pattern_ladders', []);

    await calculateTagMastery();

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records.find(r => r.tag === 'array').mastered).toBe(true);
  });

  it('integrates ladder coverage into the mastery gate', async () => {
    getProblemClassification.mockReturnValue(
      makeClassification({ primary_ds: 'array', primary_technique: 'two pointers' })
    );
    getNodeConfig.mockReturnValue(
      makeNodeConfig({ masteryThreshold: 0.5, minAttemptsRequired: 1, minUniqueRequired: 1, breadthGate: { minRequired: 1 } })
    );
    await seedStore(testDb.db, 'attempts', [makeAttempt({ leetcode_id: 1, success: true })]);
    await seedStore(testDb.db, 'pattern_ladders', [
      makePatternLadder('array', [
        { id: 1, attempted: true },
        { id: 2, attempted: false },
        { id: 3, attempted: false },
        { id: 4, attempted: false },
      ]),
    ]);

    await calculateTagMastery();

    const records = await readAll(testDb.db, 'tag_mastery');
    // 1/4 = 25% < 70% ladder threshold -> not mastered despite other gates passing
    expect(records.find(r => r.tag === 'array').mastered).toBe(false);
  });

  it('resolves without throwing when openDB rejects', async () => {
    dbHelper.openDB.mockRejectedValue(new Error('DB failure'));

    await expect(calculateTagMastery()).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// getTagMastery
// ---------------------------------------------------------------------------
describe('getTagMastery', () => {
  it('returns all records from the tag_mastery store', async () => {
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', { strength: 50 }),
      makeMasteryRecord('tree', { strength: 80 }),
    ]);

    const result = await getTagMastery();
    expect(result).toHaveLength(2);
    const tags = result.map(r => r.tag).sort();
    expect(tags).toEqual(['array', 'tree']);
  });

  it('returns an empty array when store is empty', async () => {
    const result = await getTagMastery();
    expect(result).toEqual([]);
  });

  it('returns empty array as fallback on DB error', async () => {
    dbHelper.openDB.mockRejectedValue(new Error('DB unavailable'));

    const result = await getTagMastery();
    expect(result).toEqual([]);
  });

  it('returns all field values accurately', async () => {
    const record = makeMasteryRecord('dp', {
      total_attempts: 15,
      successful_attempts: 12,
      mastered: true,
      strength: 80,
      decay_score: 0.3,
      mastery_date: '2025-05-01T10:00:00Z',
      last_practiced: '2025-06-01T10:00:00Z',
    });
    await seedStore(testDb.db, 'tag_mastery', [record]);

    const result = await getTagMastery();
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual(record);
  });
});

// ---------------------------------------------------------------------------
// getAllTagMastery
// ---------------------------------------------------------------------------
describe('getAllTagMastery', () => {
  it('returns all records from tag_mastery', async () => {
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('dp', { strength: 30 }),
      makeMasteryRecord('graph', { strength: 60 }),
      makeMasteryRecord('tree', { strength: 90 }),
    ]);

    const result = await getAllTagMastery();
    expect(result).toHaveLength(3);
  });

  it('returns empty array when no records exist', async () => {
    const result = await getAllTagMastery();
    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// upsertTagMastery
// ---------------------------------------------------------------------------
describe('upsertTagMastery', () => {
  it('inserts a new tag mastery record', async () => {
    await upsertTagMastery({
      tag: 'Array',
      mastered: false,
      decay_score: 1.0,
      strength: 0,
    });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(1);
    expect(records[0].tag).toBe('array');
    expect(records[0].mastered).toBe(false);
  });

  it('normalizes tag to lowercase and trimmed', async () => {
    await upsertTagMastery({ tag: '  HASH-TABLE  ', mastered: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(1);
    expect(records[0].tag).toBe('hash-table');
  });

  it('updates an existing record when tag key matches', async () => {
    await seedStore(testDb.db, 'tag_mastery', [
      makeMasteryRecord('array', { strength: 10 }),
    ]);

    await upsertTagMastery({ tag: 'Array', strength: 75, mastered: true });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(1);
    expect(records[0].strength).toBe(75);
    expect(records[0].mastered).toBe(true);
  });

  it('preserves all extra fields in the object', async () => {
    await upsertTagMastery({
      tag: 'tree',
      mastered: false,
      custom_field: 'extra',
      decay_score: 0.5,
    });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records[0].custom_field).toBe('extra');
    expect(records[0].decay_score).toBe(0.5);
  });

  it('can upsert multiple records sequentially', async () => {
    await upsertTagMastery({ tag: 'Array', mastered: false });
    await upsertTagMastery({ tag: 'Tree', mastered: true });
    await upsertTagMastery({ tag: 'Graph', mastered: false });

    const records = await readAll(testDb.db, 'tag_mastery');
    expect(records).toHaveLength(3);
    const tags = records.map(r => r.tag).sort();
    expect(tags).toEqual(['array', 'graph', 'tree']);
  });
});

// ---------------------------------------------------------------------------
// calculateTagSimilarity (pure function, a few tests for coverage)
// ---------------------------------------------------------------------------
describe('calculateTagSimilarity', () => {
  it('returns positive similarity for direct tag match with same difficulty', () => {
    const result = calculateTagSimilarity({
      tags1: ['array'],
      tags2: ['array'],
      tagGraph: {},
      tagMastery: {},
      difficulty1: 'Medium',
      difficulty2: 'Medium',
    });
    // direct match: 2, same difficulty: *1.2 = 2.4
    expect(result).toBeCloseTo(2.4, 5);
  });

  it('applies 1.0x multiplier when difficulty gap is 1 (Medium vs Hard)', () => {
    const result = calculateTagSimilarity({
      tags1: ['array'],
      tags2: ['array'],
      tagGraph: {},
      tagMastery: {},
      difficulty1: 'Medium',
      difficulty2: 'Hard',
    });
    expect(result).toBeCloseTo(2 * 1.0, 5);
  });

  it('applies 0.7x penalty for large difficulty gap (Easy vs Hard)', () => {
    const result = calculateTagSimilarity({
      tags1: ['array'],
      tags2: ['array'],
      tagGraph: {},
      tagMastery: {},
      difficulty1: 'Easy',
      difficulty2: 'Hard',
    });
    expect(result).toBeCloseTo(2 * 0.7, 5);
  });

  it('boosts similarity for unmastered tags', () => {
    const tagMastery = {
      array: { mastered: false, decayScore: 2.0 },
    };
    const result = calculateTagSimilarity({
      tags1: ['array'],
      tags2: ['array'],
      tagGraph: {},
      tagMastery,
      difficulty1: 'Medium',
      difficulty2: 'Medium',
    });
    // direct: 2, concat: ['array','array'], each adds 2.0*0.5=1.0 -> +2.0
    // base = 2 + 2 = 4, * 1.2 = 4.8
    expect(result).toBeCloseTo(4.8, 5);
  });

  it('uses indirect tag graph relationships with log scaling', () => {
    const tagGraph = { array: { tree: 99 } };
    const result = calculateTagSimilarity({
      tags1: ['array'],
      tags2: ['tree'],
      tagGraph,
      tagMastery: {},
      difficulty1: 'Hard',
      difficulty2: 'Hard',
    });
    // indirect: log10(100)*0.5 = 1.0, same difficulty: *1.2 = 1.2
    expect(result).toBeCloseTo(1.2, 5);
  });

  it('returns 0 for no matches and no mastery data', () => {
    const result = calculateTagSimilarity({
      tags1: ['array'],
      tags2: ['graph'],
      tagGraph: {},
      tagMastery: {},
      difficulty1: 'Easy',
      difficulty2: 'Easy',
    });
    expect(result).toBe(0);
  });

  it('falls back to Medium difficulty for unknown values', () => {
    const result = calculateTagSimilarity({
      tags1: ['array'],
      tags2: ['array'],
      tagGraph: {},
      tagMastery: {},
      difficulty1: 'Unknown',
      difficulty2: 'Unknown',
    });
    // Both unknown -> Medium (2), gap=0 -> 1.2
    expect(result).toBeCloseTo(2 * 1.2, 5);
  });
});
