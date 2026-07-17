jest.mock('../../../services/storage/storageService.js', () => ({
  StorageService: {
    getSessionState: jest.fn(),
    setSessionState: jest.fn().mockResolvedValue({ status: 'success' }),
  },
}));

// pickResumeCellFromHistory's DB reads -- mocked so the new resume-cell tests
// are deterministic instead of depending on the shared global fake-indexeddb
// instance (test/setup.js installs fake-indexeddb/auto for every test file)
// happening to be empty.
jest.mock('../cell_progress.js', () => ({
  getAllCellProgress: jest.fn(),
}));
jest.mock('../tag_mastery.js', () => ({
  getAllTagMastery: jest.fn(),
}));

import { StorageService } from '../../../services/storage/storageService.js';
import { getAllCellProgress } from '../cell_progress.js';
import { getAllTagMastery } from '../tag_mastery.js';
import {
  getActiveCells,
  initializeActiveCells,
  setActiveCells,
  getNextCellOverrides,
  setNextCellOverride,
  clearNextCellOverride,
  resolveMoveDestination,
  rankAdjacentCells,
  selectResumeCell,
  isCellExhausted,
  isCellToppedOut,
  isCellOverdwelled,
  shouldMoveFromCell,
  shouldPromoteConcurrency,
  shouldDemoteConcurrency,
  advanceActiveCells,
  advanceActiveCellsAfterAttempt,
  START_CELL,
} from '../cellSelection.js';

beforeEach(() => {
  jest.clearAllMocks();
  StorageService.setSessionState.mockResolvedValue({ status: 'success' });
  // Default: no history -- pickResumeCellFromHistory returns null, callers fall back to START_CELL.
  getAllCellProgress.mockResolvedValue([]);
  getAllTagMastery.mockResolvedValue([]);
});

describe('START_CELL', () => {
  it('is array::counting, the validated highest-adjacency entry point', () => {
    expect(START_CELL).toBe('array::counting');
  });
});

describe('getActiveCells / initializeActiveCells / setActiveCells', () => {
  it('cold-starts to the single start cell when nothing is stored', async () => {
    StorageService.getSessionState.mockResolvedValue(null);

    const cells = await getActiveCells();

    expect(cells).toEqual([
      expect.objectContaining({ cell: START_CELL, role: 'primary' }),
    ]);
    expect(StorageService.setSessionState).toHaveBeenCalledWith(
      'active_cells',
      expect.objectContaining({ cells: expect.any(Array) })
    );
  });

  it('cold-starts when the stored record has an empty cells array', async () => {
    StorageService.getSessionState.mockResolvedValue({ cells: [] });

    const cells = await getActiveCells();

    expect(cells[0].cell).toBe(START_CELL);
  });

  it('returns the stored pointer when one already exists', async () => {
    const stored = { cells: [{ cell: 'array::two pointers', role: 'primary', activated_at: '2026-01-01T00:00:00.000Z' }] };
    StorageService.getSessionState.mockResolvedValue(stored);

    const cells = await getActiveCells();

    expect(cells).toEqual(stored.cells);
    expect(StorageService.setSessionState).not.toHaveBeenCalled();
  });

  it('setActiveCells persists under the active_cells key with an updated_at stamp', async () => {
    const cells = [{ cell: 'array::two pointers', role: 'primary', activated_at: '2026-01-01T00:00:00.000Z' }];

    await setActiveCells(cells);

    expect(StorageService.setSessionState).toHaveBeenCalledWith(
      'active_cells',
      expect.objectContaining({ cells, updated_at: expect.any(String) })
    );
  });

  it('initializeActiveCells persists and returns the cold-start default when there is no cell history', async () => {
    const cells = await initializeActiveCells();

    expect(cells).toEqual([expect.objectContaining({ cell: START_CELL, role: 'primary' })]);
    expect(StorageService.setSessionState).toHaveBeenCalled();
  });

  it('initializeActiveCells resumes at real history instead of START_CELL for an existing user', async () => {
    // A user with prior attempts already has a cell_progress record for
    // array::two pointers -- this is the exact "I already have attempts,
    // don't send me back to array::counting" scenario.
    getAllCellProgress.mockResolvedValue([
      { cell: 'array::two pointers', attempted_problem_ids: [1, 2], last_active_at: '2026-01-01T00:00:00.000Z' },
    ]);
    getAllTagMastery.mockResolvedValue([
      { tag: 'array', mastered: false },
      { tag: 'two pointers', mastered: false },
    ]);

    const cells = await initializeActiveCells();

    expect(cells).toEqual([expect.objectContaining({ cell: 'array::two pointers', role: 'primary' })]);
  });

  it('initializeActiveCells moves off a resumed cell that is already exhausted or topped out', async () => {
    // hash table::recursion has totalProblems: 3 (real pattern_stats.json data)
    getAllCellProgress.mockResolvedValue([
      { cell: 'hash table::recursion', attempted_problem_ids: [1, 2, 3], last_active_at: '2026-01-01T00:00:00.000Z' },
    ]);
    getAllTagMastery.mockResolvedValue([]);

    const cells = await initializeActiveCells();

    expect(cells[0].cell).not.toBe('hash table::recursion');
    expect(cells[0].cell).not.toBe(START_CELL); // resumed via movement logic, not the hardcoded default
  });
});

describe('getNextCellOverrides / setNextCellOverride / clearNextCellOverride', () => {
  it('returns an empty array when nothing is stored', async () => {
    StorageService.getSessionState.mockResolvedValue(null);
    expect(await getNextCellOverrides()).toEqual([]);
  });

  it('returns an empty array when the stored record has no overrides', async () => {
    StorageService.getSessionState.mockResolvedValue({ overrides: null });
    expect(await getNextCellOverrides()).toEqual([]);
  });

  it('returns the stored overrides', async () => {
    StorageService.getSessionState.mockResolvedValue({
      overrides: [{ fromCell: 'array::counting', toCell: 'array::two pointers' }],
    });
    expect(await getNextCellOverrides()).toEqual([{ fromCell: 'array::counting', toCell: 'array::two pointers' }]);
  });

  it('setNextCellOverride persists a new override under the next_cell_override key', async () => {
    StorageService.getSessionState.mockResolvedValue(null);

    const result = await setNextCellOverride('array::counting', 'array::two pointers');

    expect(result).toEqual({ fromCell: 'array::counting', toCell: 'array::two pointers' });
    expect(StorageService.setSessionState).toHaveBeenCalledWith(
      'next_cell_override',
      { overrides: [{ fromCell: 'array::counting', toCell: 'array::two pointers' }] }
    );
  });

  it('setNextCellOverride replaces an existing pick for the same fromCell without touching others', async () => {
    StorageService.getSessionState.mockResolvedValue({
      overrides: [
        { fromCell: 'array::counting', toCell: 'array::two pointers' },
        { fromCell: 'array::backtracking', toCell: 'array::greedy' },
      ],
    });

    await setNextCellOverride('array::counting', 'array::dynamic programming');

    expect(StorageService.setSessionState).toHaveBeenCalledWith(
      'next_cell_override',
      {
        overrides: [
          { fromCell: 'array::backtracking', toCell: 'array::greedy' },
          { fromCell: 'array::counting', toCell: 'array::dynamic programming' },
        ],
      }
    );
  });

  it('clearNextCellOverride removes only the pick for the given fromCell', async () => {
    StorageService.getSessionState.mockResolvedValue({
      overrides: [
        { fromCell: 'array::counting', toCell: 'array::two pointers' },
        { fromCell: 'array::backtracking', toCell: 'array::greedy' },
      ],
    });

    await clearNextCellOverride('array::counting');

    expect(StorageService.setSessionState).toHaveBeenCalledWith(
      'next_cell_override',
      { overrides: [{ fromCell: 'array::backtracking', toCell: 'array::greedy' }] }
    );
  });
});

describe('resolveMoveDestination', () => {
  const candidates = [{ cell: 'array::dynamic programming' }, { cell: 'array::greedy' }];

  it('falls back to the top candidate when there is no override', () => {
    expect(resolveMoveDestination(candidates, 'array::backtracking', null)).toBe('array::dynamic programming');
  });

  it('uses the override when it targets this cell and its toCell is still a real candidate', () => {
    const override = { fromCell: 'array::backtracking', toCell: 'array::greedy' };
    expect(resolveMoveDestination(candidates, 'array::backtracking', override)).toBe('array::greedy');
  });

  it('falls back to the top candidate when the override targets a different fromCell', () => {
    const override = { fromCell: 'array::two pointers', toCell: 'array::greedy' };
    expect(resolveMoveDestination(candidates, 'array::backtracking', override)).toBe('array::dynamic programming');
  });

  it('falls back to the top candidate when the override toCell is no longer a candidate', () => {
    const override = { fromCell: 'array::backtracking', toCell: 'array::bitmask' };
    expect(resolveMoveDestination(candidates, 'array::backtracking', override)).toBe('array::dynamic programming');
  });

  it('returns undefined when there are no candidates at all, override or not', () => {
    expect(resolveMoveDestination([], 'array::backtracking', null)).toBeUndefined();
  });
});

describe('selectResumeCell', () => {
  it('returns null when there is no history at all', () => {
    expect(selectResumeCell([], () => false, () => false)).toBeNull();
    expect(selectResumeCell(null, () => false, () => false)).toBeNull();
  });

  it('picks the most recently active cell when it does not need to move', () => {
    const records = [
      { cell: 'array::two pointers', last_active_at: '2026-01-01T00:00:00.000Z' },
      { cell: 'array::backtracking', last_active_at: '2026-01-03T00:00:00.000Z' },
      { cell: 'array::greedy', last_active_at: '2026-01-02T00:00:00.000Z' },
    ];

    const resumeCell = selectResumeCell(records, () => false, () => false);

    expect(resumeCell).toBe('array::backtracking'); // most recent last_active_at
  });

  it('moves off the most recent cell via rankAdjacentCells when it needs to move', () => {
    const records = [{ cell: 'array::backtracking', last_active_at: '2026-01-01T00:00:00.000Z' }];

    const resumeCell = selectResumeCell(records, () => true, () => false);

    expect(resumeCell).toBe('array::dynamic programming'); // real top-ranked neighbor
  });

  it('falls through to the next-most-recent cell if the top one needs to move and has no candidates', () => {
    const records = [
      { cell: 'not-a-real-cell::nope', last_active_at: '2026-01-02T00:00:00.000Z' },
      { cell: 'array::two pointers', last_active_at: '2026-01-01T00:00:00.000Z' },
    ];
    const shouldMove = (cellId) => cellId === 'not-a-real-cell::nope';

    const resumeCell = selectResumeCell(records, shouldMove, () => false);

    expect(resumeCell).toBe('array::two pointers');
  });

  it('treats a missing last_active_at as oldest', () => {
    const records = [
      { cell: 'array::two pointers', last_active_at: null },
      { cell: 'array::backtracking', last_active_at: '2026-01-01T00:00:00.000Z' },
    ];

    expect(selectResumeCell(records, () => false, () => false)).toBe('array::backtracking');
  });
});

describe('rankAdjacentCells (real pattern_stats.json data)', () => {
  it('ranks by friction ascending then totalProblems descending', () => {
    const ranked = rankAdjacentCells('array::backtracking', () => false);

    expect(ranked[0]).toMatchObject({ cell: 'array::dynamic programming', totalProblems: 245 });
    expect(ranked[1]).toMatchObject({ cell: 'array::sorting', totalProblems: 187 });
    expect(ranked[2]).toMatchObject({ cell: 'array::none', totalProblems: 170 });
    // Monotonically non-increasing totalProblems (all friction 2 for this cell)
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].totalProblems).toBeGreaterThanOrEqual(ranked[i].totalProblems);
    }
  });

  it('deprioritizes an already-mastered candidate when friction and totalProblems tie', () => {
    // array::divide and conquer and array::combinatorics both have totalProblems=10 under array::backtracking
    const isCellMastered = (cellId) => cellId === 'array::divide and conquer';

    const ranked = rankAdjacentCells('array::backtracking', isCellMastered);
    const tiedPair = ranked.filter((c) => c.cell === 'array::divide and conquer' || c.cell === 'array::combinatorics');

    expect(tiedPair[0].cell).toBe('array::combinatorics'); // unmastered comes first
    expect(tiedPair[1].cell).toBe('array::divide and conquer'); // mastered comes second
  });

  it('returns an empty array for an unknown cell', () => {
    expect(rankAdjacentCells('not-a-real-cell::nope', () => false)).toEqual([]);
  });

  it('prefers via:"ALTERNATIVE" neighbors over a same-friction ENABLES neighbor with a much bigger pool', () => {
    // array::dynamic programming's real neighbors: array::bitmask (ALTERNATIVE, 14)
    // and array::memoization (ALTERNATIVE, 2) vs array::greedy (ENABLES, 188).
    const ranked = rankAdjacentCells('array::dynamic programming', () => false);

    expect(ranked[0]).toMatchObject({ cell: 'array::bitmask', via: 'ALTERNATIVE', totalProblems: 14 });
    expect(ranked[1]).toMatchObject({ cell: 'array::memoization', via: 'ALTERNATIVE', totalProblems: 1 });
    const greedyIndex = ranked.findIndex((c) => c.cell === 'array::greedy');
    expect(greedyIndex).toBeGreaterThan(1); // ranks below both ALTERNATIVE neighbors despite its 92-problem pool
  });
});

describe('isCellExhausted', () => {
  it('is false when fewer problems are attempted than the cell has', () => {
    // hash table::recursion has totalProblems: 3
    const progress = { attempted_problem_ids: [1, 2] };
    expect(isCellExhausted(progress, 'hash table::recursion')).toBe(false);
  });

  it('is true once every problem in the cell has been attempted', () => {
    const progress = { attempted_problem_ids: [1, 2, 3] };
    expect(isCellExhausted(progress, 'hash table::recursion')).toBe(true);
  });

  it('is true when attempted count exceeds total (defensive, should not normally happen)', () => {
    const progress = { attempted_problem_ids: [1, 2, 3, 4] };
    expect(isCellExhausted(progress, 'hash table::recursion')).toBe(true);
  });

  it('is false for a never-visited cell (no progress record)', () => {
    expect(isCellExhausted(undefined, 'hash table::recursion')).toBe(false);
  });

  it('is false for an unknown cell id', () => {
    expect(isCellExhausted({ attempted_problem_ids: [1] }, 'not-a-real-cell::nope')).toBe(false);
  });
});

describe('isCellToppedOut', () => {
  it('is true only when both the DS and technique node are mastered', () => {
    expect(isCellToppedOut({ mastered: true }, { mastered: true })).toBe(true);
    expect(isCellToppedOut({ mastered: true }, { mastered: false })).toBe(false);
    expect(isCellToppedOut({ mastered: false }, { mastered: true })).toBe(false);
    expect(isCellToppedOut({ mastered: false }, { mastered: false })).toBe(false);
  });

  it('treats missing records as not mastered', () => {
    expect(isCellToppedOut(undefined, undefined)).toBe(false);
    expect(isCellToppedOut({ mastered: true }, undefined)).toBe(false);
  });
});

describe('isCellOverdwelled', () => {
  it('is false below the larger of the two nodes\' minAttemptsRequired', () => {
    // array: minAttemptsRequired 19, dynamic programming: minAttemptsRequired 13 -> cap 19
    const progress = { total_attempts: 18 };
    expect(isCellOverdwelled(progress, { minAttemptsRequired: 19 }, { minAttemptsRequired: 13 })).toBe(false);
  });

  it('is true once cell attempts reach the larger requirement', () => {
    const progress = { total_attempts: 19 };
    expect(isCellOverdwelled(progress, { minAttemptsRequired: 19 }, { minAttemptsRequired: 13 })).toBe(true);
  });

  it('takes the max of the two nodes, not the min or the sum', () => {
    const progress = { total_attempts: 14 };
    // If it took the min (13) this would already be true; it should still be false against the max (19).
    expect(isCellOverdwelled(progress, { minAttemptsRequired: 19 }, { minAttemptsRequired: 13 })).toBe(false);
  });

  it('is false for a never-visited cell (no progress record)', () => {
    expect(isCellOverdwelled(undefined, { minAttemptsRequired: 19 }, { minAttemptsRequired: 13 })).toBe(false);
  });

  it('is false when node config is missing (defensive)', () => {
    expect(isCellOverdwelled({ total_attempts: 100 }, undefined, undefined)).toBe(false);
  });
});

describe('shouldMoveFromCell', () => {
  it('triggers on exhaustion alone', () => {
    const progress = { attempted_problem_ids: [1, 2, 3] }; // hash table::recursion has 3 total
    expect(shouldMoveFromCell(progress, 'hash table::recursion', { mastered: false }, { mastered: false })).toBe(true);
  });

  it('triggers on topping out alone', () => {
    const progress = { attempted_problem_ids: [1] };
    expect(shouldMoveFromCell(progress, 'hash table::recursion', { mastered: true }, { mastered: true })).toBe(true);
  });

  it('triggers on overdwelling alone, given node config', () => {
    const progress = { attempted_problem_ids: [1], total_attempts: 19 };
    expect(
      shouldMoveFromCell(
        progress,
        'array::dynamic programming',
        { mastered: false },
        { mastered: false },
        { dsNodeConfig: { minAttemptsRequired: 19 }, techniqueNodeConfig: { minAttemptsRequired: 13 } }
      )
    ).toBe(true);
  });

  it('does not trigger when no condition holds', () => {
    const progress = { attempted_problem_ids: [1], total_attempts: 5 };
    expect(
      shouldMoveFromCell(
        progress,
        'array::dynamic programming',
        { mastered: false },
        { mastered: false },
        { dsNodeConfig: { minAttemptsRequired: 19 }, techniqueNodeConfig: { minAttemptsRequired: 13 } }
      )
    ).toBe(false);
  });

  it('does not trigger on overdwelling when node config is omitted (back-compat callers)', () => {
    const progress = { attempted_problem_ids: [1] };
    expect(shouldMoveFromCell(progress, 'hash table::recursion', { mastered: false }, { mastered: false })).toBe(false);
  });
});

describe('shouldPromoteConcurrency', () => {
  const activeCells = [{ cell: 'array::counting', role: 'primary', activated_at: 't0' }];

  it('promotes when the primary cell clears 70% accuracy over >=3 attempts', () => {
    const map = new Map([['array::counting', { recent_results: [true, true, true] }]]);
    expect(shouldPromoteConcurrency(activeCells, map)).toBe(true);
  });

  it('does not promote below the accuracy threshold', () => {
    const map = new Map([['array::counting', { recent_results: [true, false, false] }]]);
    expect(shouldPromoteConcurrency(activeCells, map)).toBe(false);
  });

  it('does not promote before the minimum sample size is reached', () => {
    const map = new Map([['array::counting', { recent_results: [true, true] }]]);
    expect(shouldPromoteConcurrency(activeCells, map)).toBe(false);
  });

  it('does not promote past the 2-cell cap', () => {
    const twoActive = [
      { cell: 'array::counting', role: 'primary', activated_at: 't0' },
      { cell: 'array::two pointers', role: 'secondary', activated_at: 't1' },
    ];
    const map = new Map([['array::counting', { recent_results: [true, true, true] }]]);
    expect(shouldPromoteConcurrency(twoActive, map)).toBe(false);
  });

  it('does not promote when there is no progress yet for the primary cell', () => {
    expect(shouldPromoteConcurrency(activeCells, new Map())).toBe(false);
  });
});

describe('shouldDemoteConcurrency', () => {
  const twoActive = [
    { cell: 'array::counting', role: 'primary', activated_at: 't0' },
    { cell: 'array::two pointers', role: 'secondary', activated_at: 't1' },
  ];

  it('demotes when any active cell drops below 50% accuracy', () => {
    const map = new Map([
      ['array::counting', { recent_results: [true, true] }],
      ['array::two pointers', { recent_results: [false, false, true] }],
    ]);
    expect(shouldDemoteConcurrency(twoActive, map)).toBe(true);
  });

  it('does not demote when all active cells are at or above 50%', () => {
    const map = new Map([
      ['array::counting', { recent_results: [true, true] }],
      ['array::two pointers', { recent_results: [true, false] }],
    ]);
    expect(shouldDemoteConcurrency(twoActive, map)).toBe(false);
  });

  it('never demotes with only 1 active cell (nothing to demote to)', () => {
    const oneActive = [{ cell: 'array::counting', role: 'primary', activated_at: 't0' }];
    const map = new Map([['array::counting', { recent_results: [false, false, false] }]]);
    expect(shouldDemoteConcurrency(oneActive, map)).toBe(false);
  });
});

describe('advanceActiveCells', () => {
  it('leaves the active cell unchanged when no move is needed and concurrency stays flat', () => {
    const activeCells = [{ cell: 'array::counting', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map([['array::counting', { recent_results: [true, false] }]]);

    const next = advanceActiveCells(activeCells, () => false, () => false, cellProgressByCell);

    expect(next).toEqual(activeCells);
  });

  it('moves to the top-ranked adjacent cell when shouldMove is true', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map();

    const next = advanceActiveCells(activeCells, () => true, () => false, cellProgressByCell);

    expect(next).toHaveLength(1);
    expect(next[0].cell).toBe('array::dynamic programming'); // top-ranked neighbor, real data
    expect(next[0].role).toBe('primary');
  });

  it('promotes a second concurrent cell when the primary is doing well', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map([
      ['array::backtracking', { recent_results: [true, true, true] }],
    ]);

    const next = advanceActiveCells(activeCells, () => false, () => false, cellProgressByCell);

    expect(next).toHaveLength(2);
    expect(next[0]).toMatchObject({ cell: 'array::backtracking', role: 'primary' });
    expect(next[1]).toMatchObject({ cell: 'array::dynamic programming', role: 'secondary' });
  });

  it('demotes back to 1 cell when a secondary cell is struggling', () => {
    const activeCells = [
      { cell: 'array::backtracking', role: 'primary', activated_at: 't0' },
      { cell: 'array::greedy', role: 'secondary', activated_at: 't1' },
    ];
    const cellProgressByCell = new Map([
      ['array::backtracking', { recent_results: [true, true] }],
      ['array::greedy', { recent_results: [false, false, false] }],
    ]);

    const next = advanceActiveCells(activeCells, () => false, () => false, cellProgressByCell);

    expect(next).toHaveLength(1);
    expect(next[0].cell).toBe('array::backtracking');
  });

  it('resolves a move before evaluating concurrency (moved-to cell has no progress yet, so no promotion this tick)', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];
    // Primary is exhausted/topped-out and must move; it has strong prior accuracy,
    // but that accuracy belongs to the OLD cell, not the new one.
    const cellProgressByCell = new Map([
      ['array::backtracking', { recent_results: [true, true, true] }],
    ]);

    const next = advanceActiveCells(activeCells, () => true, () => false, cellProgressByCell);

    // Moved, and did NOT also promote a second cell in the same tick (no
    // progress recorded yet for the new cell it moved into).
    expect(next).toHaveLength(1);
    expect(next[0].cell).toBe('array::dynamic programming');
  });

  it('honors a legal override instead of the top-ranked candidate', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];
    const overrides = [{ fromCell: 'array::backtracking', toCell: 'array::greedy' }];

    const next = advanceActiveCells(activeCells, () => true, () => false, new Map(), overrides);

    expect(next[0].cell).toBe('array::greedy');
  });

  it('ignores overrides and behaves exactly as the no-override case when omitted', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];

    const withEmptyOverrides = advanceActiveCells(activeCells, () => true, () => false, new Map(), []);
    const withoutOverrideParam = advanceActiveCells(activeCells, () => true, () => false, new Map());

    expect(withEmptyOverrides).toEqual(withoutOverrideParam);
  });

  it('applies each active cell\'s own override independently when 2 cells are concurrently active', () => {
    const activeCells = [
      { cell: 'array::backtracking', role: 'primary', activated_at: 't0' },
      { cell: 'array::greedy', role: 'secondary', activated_at: 't1' },
    ];
    const overrides = [
      { fromCell: 'array::backtracking', toCell: 'array::bitmask' },
      { fromCell: 'array::greedy', toCell: 'array::sorting' },
    ];
    const cellProgressByCell = new Map([
      ['array::backtracking', { recent_results: [] }],
      ['array::greedy', { recent_results: [] }],
    ]);

    const next = advanceActiveCells(activeCells, () => true, () => false, cellProgressByCell, overrides);

    expect(next.find((c) => c.role === 'primary').cell).toBe('array::bitmask');
    expect(next.find((c) => c.role === 'secondary').cell).toBe('array::sorting');
  });
});

describe('advanceActiveCellsAfterAttempt', () => {
  it('persists a move when the active cell is exhausted', async () => {
    StorageService.getSessionState.mockResolvedValue({
      cells: [{ cell: 'hash table::recursion', role: 'primary', activated_at: 't0' }],
    });
    // hash table::recursion has totalProblems: 3 -- fully attempted, must move.
    getAllCellProgress.mockResolvedValue([
      { cell: 'hash table::recursion', attempted_problem_ids: [1, 2, 3], recent_results: [] },
    ]);
    getAllTagMastery.mockResolvedValue([]);

    const next = await advanceActiveCellsAfterAttempt();

    expect(next).toHaveLength(1);
    expect(next[0].cell).not.toBe('hash table::recursion');
    expect(StorageService.setSessionState).toHaveBeenCalledWith(
      'active_cells',
      expect.objectContaining({ cells: next })
    );
  });

  it('does not persist when nothing changed (attempt was in a non-active cell, or performance is flat)', async () => {
    StorageService.getSessionState.mockResolvedValue({
      cells: [{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }],
    });
    getAllCellProgress.mockResolvedValue([
      { cell: 'array::two pointers', attempted_problem_ids: [1], recent_results: [true, false] },
    ]);
    getAllTagMastery.mockResolvedValue([
      { tag: 'array', mastered: false },
      { tag: 'two pointers', mastered: false },
    ]);

    const next = await advanceActiveCellsAfterAttempt();

    expect(next).toEqual([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    expect(StorageService.setSessionState).not.toHaveBeenCalled();
  });

  it('persists a promotion to 2 concurrent cells when the primary is doing well', async () => {
    StorageService.getSessionState.mockResolvedValue({
      cells: [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }],
    });
    getAllCellProgress.mockResolvedValue([
      { cell: 'array::backtracking', attempted_problem_ids: [1, 2, 3], recent_results: [true, true, true] },
    ]);
    getAllTagMastery.mockResolvedValue([]);

    const next = await advanceActiveCellsAfterAttempt();

    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({ cell: 'array::dynamic programming', role: 'secondary' });
    expect(StorageService.setSessionState).toHaveBeenCalled();
  });

  it('cold-starts and returns the fresh pointer when nothing was stored yet', async () => {
    StorageService.getSessionState.mockResolvedValue(null);
    getAllCellProgress.mockResolvedValue([]);
    getAllTagMastery.mockResolvedValue([]);

    const next = await advanceActiveCellsAfterAttempt();

    expect(next).toEqual([expect.objectContaining({ cell: START_CELL, role: 'primary' })]);
  });

  it('uses a legal pending override as the move destination and clears it afterward', async () => {
    StorageService.getSessionState.mockImplementation((key) => {
      if (key === 'active_cells') {
        return Promise.resolve({ cells: [{ cell: 'hash table::recursion', role: 'primary', activated_at: 't0' }] });
      }
      if (key === 'next_cell_override') {
        return Promise.resolve({ overrides: [{ fromCell: 'hash table::recursion', toCell: 'hash table::counting' }] });
      }
      return Promise.resolve(null);
    });
    getAllCellProgress.mockResolvedValue([
      { cell: 'hash table::recursion', attempted_problem_ids: [1, 2, 3], recent_results: [] },
    ]);
    getAllTagMastery.mockResolvedValue([]);

    const next = await advanceActiveCellsAfterAttempt();

    expect(next[0].cell).toBe('hash table::counting');
    expect(StorageService.setSessionState).toHaveBeenCalledWith('next_cell_override', { overrides: [] });
  });

  it('discards a stale override (targets a different fromCell) and clears nothing, since no move fires for it', async () => {
    StorageService.getSessionState.mockImplementation((key) => {
      if (key === 'active_cells') {
        return Promise.resolve({ cells: [{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }] });
      }
      if (key === 'next_cell_override') {
        return Promise.resolve({ overrides: [{ fromCell: 'hash table::recursion', toCell: 'hash table::counting' }] });
      }
      return Promise.resolve(null);
    });
    getAllCellProgress.mockResolvedValue([
      { cell: 'array::two pointers', attempted_problem_ids: [1], recent_results: [true, false] },
    ]);
    getAllTagMastery.mockResolvedValue([
      { tag: 'array', mastered: false },
      { tag: 'two pointers', mastered: false },
    ]);

    const next = await advanceActiveCellsAfterAttempt();

    expect(next).toEqual([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    expect(StorageService.setSessionState).not.toHaveBeenCalledWith('next_cell_override', expect.anything());
  });

  it('resolves each concurrently active cell\'s own override independently and only clears the one(s) that moved', async () => {
    StorageService.getSessionState.mockImplementation((key) => {
      if (key === 'active_cells') {
        return Promise.resolve({
          cells: [
            { cell: 'hash table::recursion', role: 'primary', activated_at: 't0' },
            { cell: 'array::two pointers', role: 'secondary', activated_at: 't1' },
          ],
        });
      }
      if (key === 'next_cell_override') {
        return Promise.resolve({
          overrides: [
            { fromCell: 'hash table::recursion', toCell: 'hash table::counting' },
            { fromCell: 'array::two pointers', toCell: 'array::greedy' },
          ],
        });
      }
      return Promise.resolve(null);
    });
    getAllCellProgress.mockResolvedValue([
      // primary is exhausted (3/3 problems attempted) -- must move.
      { cell: 'hash table::recursion', attempted_problem_ids: [1, 2, 3], recent_results: [] },
      // secondary is not exhausted/topped out -- stays put, its override is untouched.
      { cell: 'array::two pointers', attempted_problem_ids: [1], recent_results: [true, false] },
    ]);
    getAllTagMastery.mockResolvedValue([
      { tag: 'array', mastered: false },
      { tag: 'two pointers', mastered: false },
    ]);

    const next = await advanceActiveCellsAfterAttempt();

    expect(next.find((c) => c.role === 'primary').cell).toBe('hash table::counting');
    expect(next.find((c) => c.role === 'secondary').cell).toBe('array::two pointers');
    // Only the primary's override was consumed by a real move; the secondary's survives.
    expect(StorageService.setSessionState).toHaveBeenCalledWith(
      'next_cell_override',
      { overrides: [{ fromCell: 'array::two pointers', toCell: 'array::greedy' }] }
    );
  });
});
