jest.mock('../../../services/storage/storageService.js', () => ({
  StorageService: {
    getSessionState: jest.fn(),
    setSessionState: jest.fn().mockResolvedValue({ status: 'success' }),
  },
}));

import { StorageService } from '../../../services/storage/storageService.js';
import {
  getActiveCells,
  initializeActiveCells,
  setActiveCells,
  rankAdjacentCells,
  isCellExhausted,
  isCellToppedOut,
  shouldMoveFromCell,
  shouldPromoteConcurrency,
  shouldDemoteConcurrency,
  advanceActiveCells,
  START_CELL,
} from '../cellSelection.js';

beforeEach(() => {
  jest.clearAllMocks();
  StorageService.setSessionState.mockResolvedValue({ status: 'success' });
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

  it('initializeActiveCells persists and returns the cold-start default', async () => {
    const cells = await initializeActiveCells();

    expect(cells).toEqual([expect.objectContaining({ cell: START_CELL, role: 'primary' })]);
    expect(StorageService.setSessionState).toHaveBeenCalled();
  });
});

describe('rankAdjacentCells (real pattern_stats.json data)', () => {
  it('ranks by friction ascending then totalProblems descending', () => {
    const ranked = rankAdjacentCells('array::backtracking', () => false);

    expect(ranked[0]).toMatchObject({ cell: 'array::dynamic programming', totalProblems: 279 });
    expect(ranked[1]).toMatchObject({ cell: 'array::greedy', totalProblems: 188 });
    expect(ranked[2]).toMatchObject({ cell: 'array::binary search', totalProblems: 142 });
    // Monotonically non-increasing totalProblems (all friction 2 for this cell)
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].totalProblems).toBeGreaterThanOrEqual(ranked[i].totalProblems);
    }
  });

  it('deprioritizes an already-mastered candidate when friction and totalProblems tie', () => {
    // array::intervals and array::union find both have totalProblems=10 under array::backtracking
    const isCellMastered = (cellId) => cellId === 'array::intervals';

    const ranked = rankAdjacentCells('array::backtracking', isCellMastered);
    const tiedPair = ranked.filter((c) => c.cell === 'array::intervals' || c.cell === 'array::union find');

    expect(tiedPair[0].cell).toBe('array::union find'); // unmastered comes first
    expect(tiedPair[1].cell).toBe('array::intervals'); // mastered comes second
  });

  it('returns an empty array for an unknown cell', () => {
    expect(rankAdjacentCells('not-a-real-cell::nope', () => false)).toEqual([]);
  });
});

describe('isCellExhausted', () => {
  it('is false when fewer problems are attempted than the cell has', () => {
    // array::monotonic queue has totalProblems: 3
    const progress = { attempted_problem_ids: [1, 2] };
    expect(isCellExhausted(progress, 'array::monotonic queue')).toBe(false);
  });

  it('is true once every problem in the cell has been attempted', () => {
    const progress = { attempted_problem_ids: [1, 2, 3] };
    expect(isCellExhausted(progress, 'array::monotonic queue')).toBe(true);
  });

  it('is true when attempted count exceeds total (defensive, should not normally happen)', () => {
    const progress = { attempted_problem_ids: [1, 2, 3, 4] };
    expect(isCellExhausted(progress, 'array::monotonic queue')).toBe(true);
  });

  it('is false for a never-visited cell (no progress record)', () => {
    expect(isCellExhausted(undefined, 'array::monotonic queue')).toBe(false);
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

describe('shouldMoveFromCell', () => {
  it('triggers on exhaustion alone', () => {
    const progress = { attempted_problem_ids: [1, 2, 3] }; // array::monotonic queue has 3 total
    expect(shouldMoveFromCell(progress, 'array::monotonic queue', { mastered: false }, { mastered: false })).toBe(true);
  });

  it('triggers on topping out alone', () => {
    const progress = { attempted_problem_ids: [1] };
    expect(shouldMoveFromCell(progress, 'array::monotonic queue', { mastered: true }, { mastered: true })).toBe(true);
  });

  it('does not trigger when neither condition holds', () => {
    const progress = { attempted_problem_ids: [1] };
    expect(shouldMoveFromCell(progress, 'array::monotonic queue', { mastered: false }, { mastered: false })).toBe(false);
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
});
