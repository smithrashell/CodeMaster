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
  ...jest.requireActual('../cell_progress.js'),
  getAllCellProgress: jest.fn(),
  getCellProgress: jest.fn(),
}));
jest.mock('../tag_mastery.js', () => ({
  ...jest.requireActual('../tag_mastery.js'),
  getAllTagMastery: jest.fn(),
}));

// cellSelection.js reads node_relationships for personal friction. Without an
// explicit mock, pickResumeCellFromHistory and advanceActiveCellsAfterAttempt
// do a LIVE read against the shared fake-indexeddb that test/setup.js installs
// process-wide -- turning what should be pure decision-logic tests into
// order-dependent ones. The personal-friction tests below pass strengths
// straight into buildCellDecisionHelpers, so they're unaffected by this.
jest.mock('../node_relationships.js', () => ({
  getAllNodeRelationshipStrengths: jest.fn().mockResolvedValue(new Map()),
}));

import { StorageService } from '../../../services/storage/storageService.js';
import { getAllCellProgress, getCellProgress } from '../cell_progress.js';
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
  realignActiveCells,
  isCellExhausted,
  isCellToppedOut,
  isCellOverdwelled,
  shouldMoveFromCell,
  shouldPromoteConcurrency,
  shouldDemoteConcurrency,
  advanceActiveCells,
  advanceActiveCellsAfterAttempt,
  buildCellDecisionHelpers,
  START_CELL,
} from '../cellSelection.js';

beforeEach(() => {
  jest.clearAllMocks();
  StorageService.setSessionState.mockResolvedValue({ status: 'success' });
  // Default: no history -- pickResumeCellFromHistory returns null, callers fall back to START_CELL.
  getAllCellProgress.mockResolvedValue([]);
  getAllTagMastery.mockResolvedValue([]);
  getCellProgress.mockResolvedValue(undefined);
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

  it('initializeActiveCells snapshots the resume cell\'s current total_attempts as attemptsAtActivation -- a fresh "stint" starting now, not a continuation of prior dwelling', async () => {
    getAllCellProgress.mockResolvedValue([
      { cell: 'array::two pointers', attempted_problem_ids: [1, 2], last_active_at: '2026-01-01T00:00:00.000Z' },
    ]);
    getAllTagMastery.mockResolvedValue([
      { tag: 'array', mastered: false },
      { tag: 'two pointers', mastered: false },
    ]);
    getCellProgress.mockResolvedValue({ cell: 'array::two pointers', total_attempts: 47 });

    const cells = await initializeActiveCells();

    expect(cells[0]).toMatchObject({ cell: 'array::two pointers', attemptsAtActivation: 47 });
  });

  it('initializeActiveCells defaults attemptsAtActivation to 0 when the resume cell has no cell_progress record yet', async () => {
    getCellProgress.mockResolvedValue(undefined);

    const cells = await initializeActiveCells();

    expect(cells[0].attemptsAtActivation).toBe(0);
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

    // array::enumeration is a PREREQUISITE edge. It outranks the 245-problem
    // array::dynamic programming, which is only reachable by a generic
    // ENABLES edge ("also an array cell").
    expect(resumeCell).toBe('array::enumeration');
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

  it('prefers a cell with higher overall mastery-closeness over a more recently touched one', () => {
    const records = [
      { cell: 'array::two pointers', primary_ds: 'array', primary_technique: 'two pointers', last_active_at: '2026-01-01T00:00:00.000Z' },
      { cell: 'array::greedy', primary_ds: 'array', primary_technique: 'greedy', last_active_at: '2026-01-05T00:00:00.000Z' }, // more recent
    ];
    const getNodeCloseness = (nodeId) => ({ array: 0.5, 'two pointers': 0.9, greedy: 0.1 })[nodeId] ?? 0;

    const resumeCell = selectResumeCell(records, () => false, () => false, { getNodeCloseness });

    // (0.5+0.9)/2 = 0.7 beats (0.5+0.1)/2 = 0.3, despite array::greedy being touched more recently
    expect(resumeCell).toBe('array::two pointers');
  });

  it('deprioritizes a direct-use (::none) cell relative to a real two-node cell, even when it is bigger and more recent', () => {
    // Mirrors the real array::none situation: a huge, frequently-touched
    // direct-use bucket (no specific technique required) should not win
    // resume over a smaller cell with genuine, specific progress.
    const records = [
      { cell: 'array::none', primary_ds: 'array', primary_technique: 'none', total_attempts: 170, last_active_at: '2026-01-05T00:00:00.000Z' },
      { cell: 'array::dynamic programming', primary_ds: 'array', primary_technique: 'dynamic programming', total_attempts: 20, last_active_at: '2026-01-01T00:00:00.000Z' },
    ];
    // getNodeCloseness returns 0 for "none" (unregistered), same as the real buildCellDecisionHelpers behavior.
    const getNodeCloseness = (nodeId) => ({ array: 0.8, 'dynamic programming': 0.6 })[nodeId] ?? 0;

    const resumeCell = selectResumeCell(records, () => false, () => false, { getNodeCloseness });

    expect(resumeCell).toBe('array::dynamic programming');
  });

  it('breaks a closeness tie using total_attempts (real investment), not recency', () => {
    const records = [
      { cell: 'array::greedy', primary_ds: 'array', primary_technique: 'greedy', total_attempts: 5, last_active_at: '2026-01-01T00:00:00.000Z' },
      { cell: 'array::math', primary_ds: 'array', primary_technique: 'math', total_attempts: 30, last_active_at: '2025-12-01T00:00:00.000Z' }, // less recent
    ];

    const resumeCell = selectResumeCell(records, () => false, () => false); // getNodeCloseness defaults to 0 for both -- a tie

    expect(resumeCell).toBe('array::math'); // more total_attempts wins the tie, despite being less recent
  });
});

describe('realignActiveCells', () => {
  // array::backtracking's real top-pool neighbor (no closeness signal) is
  // array::dynamic programming (245 problems) -- see the rankAdjacentCells
  // describe block below for the full real-data breakdown.
  const cellPath = [{ cell: 'array::backtracking', firstAttemptDate: '2026-01-01T00:00:00.000Z' }];

  it('leaves an active cell untouched when it has real attempts of its own', () => {
    const activeCells = [{ cell: 'array::sorting', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map([['array::sorting', { total_attempts: 3 }]]);

    const next = realignActiveCells(activeCells, cellPath, () => false, () => 0, cellProgressByCell);

    expect(next).toEqual(activeCells);
  });

  it('leaves an active cell untouched when cell_progress has no record at all but total_attempts must default to 0 safely', () => {
    // No cell_progress record AND no cellPath entry to re-rank from -- nothing to do.
    const activeCells = [{ cell: 'array::sorting', role: 'primary', activated_at: 't0' }];

    const next = realignActiveCells(activeCells, [], () => false, () => 0, new Map());

    expect(next).toEqual(activeCells);
  });

  it('leaves an active cell untouched when it IS the last real cell (nothing to re-rank against)', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map(); // 0 attempts

    const next = realignActiveCells(activeCells, cellPath, () => false, () => 0, cellProgressByCell);

    expect(next).toEqual(activeCells);
  });

  it('redirects a zero-attempt active cell to the current top-ranked candidate from the last real cell', () => {
    const activeCells = [{ cell: 'array::binary search', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map(); // array::binary search has 0 attempts
    // Score "depth-first search" as close to mastery. It's a PREREQUISITE
    // neighbour, so it's already in the typed group; closeness then lifts it
    // above array::enumeration, which otherwise wins that group on pool size.
    const getNodeCloseness = (nodeId) => (nodeId === 'depth-first search' ? 0.9 : 0);

    const next = realignActiveCells(activeCells, cellPath, () => false, getNodeCloseness, cellProgressByCell);

    expect(next[0].cell).toBe('array::depth-first search');
    expect(next[0].role).toBe('primary');
    // A fresh dwelling "stint" starts at the redirect -- snapshotted from the
    // destination's own (here, still-zero) total_attempts, not carried over.
    expect(next[0].attemptsAtActivation).toBe(0);
  });

  it('leaves the active cell untouched when it already IS the current top-ranked candidate', () => {
    // With no closeness signal, array::backtracking's real top candidate is
    // array::enumeration (top typed edge) -- put it there already.
    const activeCells = [{ cell: 'array::enumeration', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map();

    const next = realignActiveCells(activeCells, cellPath, () => false, () => 0, cellProgressByCell);

    expect(next).toEqual(activeCells);
  });

  it('evaluates each concurrently active cell independently', () => {
    const activeCells = [
      { cell: 'array::dynamic programming', role: 'primary', activated_at: 't0' }, // has real attempts -- kept
      { cell: 'array::binary search', role: 'secondary', activated_at: 't1' }, // 0 attempts -- redirected
    ];
    const cellProgressByCell = new Map([['array::dynamic programming', { total_attempts: 10 }]]);
    const getNodeCloseness = (nodeId) => (nodeId === 'depth-first search' ? 0.9 : 0);

    const next = realignActiveCells(activeCells, cellPath, () => false, getNodeCloseness, cellProgressByCell);

    expect(next.find((c) => c.role === 'primary').cell).toBe('array::dynamic programming');
    expect(next.find((c) => c.role === 'secondary').cell).toBe('array::depth-first search');
  });
});

describe('rankAdjacentCells (real pattern_stats.json data)', () => {
  it('puts every typed edge ahead of every ENABLES edge, then sorts each group by pool size', () => {
    const TYPED = new Set(['PREREQUISITE', 'ALTERNATIVE', 'CO_DS']);
    const ranked = rankAdjacentCells('array::backtracking', () => false);

    // A PREREQUISITE edge with 29 problems now leads, ahead of the
    // 245-problem array::dynamic programming, which is only an ENABLES edge.
    expect(ranked[0]).toMatchObject({ cell: 'array::enumeration', via: 'PREREQUISITE', totalProblems: 29 });

    const firstUntyped = ranked.findIndex((c) => !TYPED.has(c.via));
    expect(firstUntyped).toBeGreaterThan(0);
    // No typed edge appears after the first untyped one.
    expect(ranked.slice(firstUntyped).some((c) => TYPED.has(c.via))).toBe(false);

    // Pool size still orders within each group.
    const untyped = ranked.slice(firstUntyped);
    for (let i = 1; i < untyped.length; i++) {
      expect(untyped[i - 1].totalProblems).toBeGreaterThanOrEqual(untyped[i].totalProblems);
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

  // Personal friction: structural friction only says a move is legal (every
  // edge in the file is friction 2). These cover the per-user layer that says
  // whether a given transition has actually gone well for this learner.
  describe('personal friction', () => {
    // array::backtracking's neighbours are all technique-axis moves, so the
    // swapped node pair is always backtracking -> <new technique>.
    const helpers = (pairs = {}) =>
      buildCellDecisionHelpers([], [], new Map(Object.entries(pairs)));

    it('leaves ranking untouched when there is no edge history', () => {
      const { isCellMastered, getNodeCloseness, getEdgeAffinity } = helpers();

      const withAffinity = rankAdjacentCells('array::backtracking', isCellMastered, getNodeCloseness, getEdgeAffinity);
      const baseline = rankAdjacentCells('array::backtracking', isCellMastered, getNodeCloseness);

      expect(withAffinity.map((c) => c.cell)).toEqual(baseline.map((c) => c.cell));
    });

    it('demotes a candidate whose transition has gone badly', () => {
      // array::enumeration leads the typed group on pool size (29).
      const { isCellMastered, getNodeCloseness, getEdgeAffinity } = helpers({
        'backtracking-enumeration': 0.8,
      });

      const ranked = rankAdjacentCells('array::backtracking', isCellMastered, getNodeCloseness, getEdgeAffinity);

      expect(ranked[0].cell).toBe('array::depth-first search');
      // Demoted, never removed -- a weak edge must not wall off the graph.
      expect(ranked.map((c) => c.cell)).toContain('array::enumeration');
    });

    it('promotes a candidate whose transition has gone well', () => {
      // array::recursion has a 1-problem pool, so only affinity can lift it.
      const { isCellMastered, getNodeCloseness, getEdgeAffinity } = helpers({
        'backtracking-recursion': 4.0,
      });

      const ranked = rankAdjacentCells('array::backtracking', isCellMastered, getNodeCloseness, getEdgeAffinity);

      expect(ranked[0].cell).toBe('array::recursion');
    });

    it('cannot lift an untyped edge above a typed one, however well it has gone', () => {
      // array::dynamic programming has a 245-problem pool and a perfect
      // transition history -- and is still beaten by every typed edge.
      const { isCellMastered, getNodeCloseness, getEdgeAffinity } = helpers({
        'backtracking-dynamic programming': 5.0,
      });

      const ranked = rankAdjacentCells('array::backtracking', isCellMastered, getNodeCloseness, getEdgeAffinity);

      expect(ranked[0].via).toBe('PREREQUISITE');
      expect(ranked.findIndex((c) => c.cell === 'array::dynamic programming')).toBeGreaterThan(0);
    });

    it('reads the edge in either stored direction', () => {
      const { getEdgeAffinity } = helpers({ 'dynamic programming-backtracking': 0.8 });
      expect(getEdgeAffinity('array::backtracking', 'array::dynamic programming')).toBe(-1);
    });

    it('demotes a candidate whose technique has an untouched prerequisite', () => {
      // array::sliding window is array::two pointers' only PREREQUISITE
      // neighbour and its biggest typed pool (48). Sliding window requires two
      // pointers; with no mastery history at all, that is unmet.
      const { isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet } =
        buildCellDecisionHelpers([], [], new Map());

      const ranked = rankAdjacentCells(
        'array::two pointers', isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet
      );
      const openTop = rankAdjacentCells('array::two pointers', isCellMastered, getNodeCloseness, getEdgeAffinity);

      expect(openTop[0].cell).toBe('array::sliding window');
      expect(ranked[0].cell).not.toBe('array::sliding window');
      // Demoted, never removed -- a prerequisite is a cost, not a wall.
      expect(ranked.map((c) => c.cell)).toContain('array::sliding window');
    });

    it('restores the candidate once the prerequisite has a single real attempt', () => {
      // Satisfied by one attempt, not by mastery -- the rule is "don't route
      // someone here who has never seen two pointers", not "master it first".
      const mastery = [{ tag: 'two pointers', total_attempts: 1 }];
      const { isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet } =
        buildCellDecisionHelpers([], mastery, new Map());

      const ranked = rankAdjacentCells(
        'array::two pointers', isCellMastered, getNodeCloseness, getEdgeAffinity, prerequisitesMet
      );

      expect(ranked[0].cell).toBe('array::sliding window');
    });

    it('leaves candidates whose technique has no prerequisites alone', () => {
      const { prerequisitesMet } = buildCellDecisionHelpers([], [], new Map());

      expect(prerequisitesMet('array::sliding window')).toBe(false); // needs two pointers
      expect(prerequisitesMet('array::two pointers')).toBe(true);    // gates nothing
      expect(prerequisitesMet('string::counting')).toBe(true);
    });

    it('bands strengths so small differences do not reorder anything', () => {
      const { getEdgeAffinity } = helpers({
        'backtracking-sorting': 2.1,
        'backtracking-counting': 2.4,
      });
      expect(getEdgeAffinity('array::backtracking', 'array::sorting')).toBe(0);
      expect(getEdgeAffinity('array::backtracking', 'array::counting')).toBe(0);
    });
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

describe('rankAdjacentCells — mastery-closeness tiebreak', () => {
  it('ranks a candidate whose new node is close to mastery ahead of same-friction candidates with bigger pools', () => {
    const getNodeCloseness = (nodeId) => (nodeId === 'depth-first search' ? 0.9 : 0);
    const ranked = rankAdjacentCells('array::backtracking', () => false, getNodeCloseness);

    // Closeness now discriminates WITHIN the typed group: array::enumeration
    // leads it on pool size (29 vs 15), but depth-first search scores 0.9 and
    // takes the top slot.
    expect(ranked[0].cell).toBe('array::depth-first search');
  });

  it('is checked before the ALTERNATIVE-edge preference, not after', () => {
    const getNodeCloseness = (nodeId) => (nodeId === 'matrix' ? 0.9 : 0);
    const ranked = rankAdjacentCells('array::dynamic programming', () => false, getNodeCloseness);

    // array::bitmask/array::memoization are via:"ALTERNATIVE" and would win
    // before pool size, but matrix::dynamic programming's new node ("matrix",
    // a CO_DS move on the DS axis) scores highest closeness, which is the
    // earlier tiebreak. Both are typed, so the typed tier doesn't separate them.
    expect(ranked[0].cell).toBe('matrix::dynamic programming');
  });

  it('queries closeness using whichever axis actually changed -- the DS for a same-technique candidate, the technique for a same-DS candidate', () => {
    const seen = [];
    const getNodeCloseness = (nodeId) => {
      seen.push(nodeId);
      return 0;
    };
    rankAdjacentCells('array::backtracking', () => false, getNodeCloseness);

    expect(seen).toContain('string'); // string::backtracking -- DS axis changed
    expect(seen).toContain('sorting'); // array::sorting -- technique axis changed
    expect(seen).not.toContain('backtracking'); // shared technique, never re-queried as "new"
    expect(seen).not.toContain('array'); // shared DS, never re-queried as "new"
  });

  it('does not crash when a candidate\'s new node is an unregistered direct-use placeholder ("none")', () => {
    const ranked = rankAdjacentCells('array::backtracking', () => false, () => 1);
    expect(ranked.find((c) => c.cell === 'array::none')).toBeDefined();
  });

  it('omitting getNodeCloseness entirely preserves the pre-closeness ranking (friction -> ALTERNATIVE -> pool size)', () => {
    const withDefault = rankAdjacentCells('array::dynamic programming', () => false);
    const withExplicitZero = rankAdjacentCells('array::dynamic programming', () => false, () => 0);

    expect(withDefault).toEqual(withExplicitZero);
    expect(withDefault[0].cell).toBe('array::bitmask'); // ALTERNATIVE still wins when closeness ties at 0
  });
});

describe('buildCellDecisionHelpers — getNodeCloseness', () => {
  it('returns 0 for a node with no mastery record at all', () => {
    const { getNodeCloseness } = buildCellDecisionHelpers([], []);
    expect(getNodeCloseness('array')).toBe(0);
  });

  it('returns 0 for an unregistered node id instead of throwing', () => {
    const { getNodeCloseness } = buildCellDecisionHelpers([], []);
    expect(getNodeCloseness('none')).toBe(0);
    expect(getNodeCloseness('not-a-real-node')).toBe(0);
  });

  it('rises as a real mastery record gets closer to its gates, and actually changes rankAdjacentCells output', () => {
    const masteryRecords = [
      {
        tag: 'depth-first search',
        total_attempts: 50,
        successful_attempts: 45,
        attempted_problem_ids: Array.from({ length: 30 }, (_, i) => i),
        recent_results: Array(20).fill(true),
        ds_touched: ['array', 'string', 'matrix', 'hash table'],
      },
    ];
    const { getNodeCloseness } = buildCellDecisionHelpers([], masteryRecords);

    const dfsCloseness = getNodeCloseness('depth-first search');
    const untouchedCloseness = getNodeCloseness('greedy');
    expect(dfsCloseness).toBeGreaterThan(untouchedCloseness);
    expect(untouchedCloseness).toBe(0);

    // Wiring check: this real getNodeCloseness, passed straight into
    // rankAdjacentCells, should surface array::depth-first search first among
    // array::backtracking's typed neighbors on real pattern_stats data.
    const ranked = rankAdjacentCells('array::backtracking', () => false, getNodeCloseness);
    expect(ranked[0].cell).toBe('array::depth-first search');
  });

  it('scores an already-mastered node 0, not the ceiling, so ranking never chases finished nodes over in-progress ones', () => {
    // Found 2026-07-22: computeMasteryCloseness alone gives a mastered node
    // 1.0 (every gate capped at its max) -- the ceiling, indistinguishable
    // from "closest to mastery." Left uncapped here, this outranked a
    // genuinely in-progress node and routed the ranking straight toward
    // cells that would then immediately isCellToppedOut with zero attempts.
    const masteryRecords = [
      {
        tag: 'sorting',
        mastered: true,
        total_attempts: 50,
        successful_attempts: 45,
        attempted_problem_ids: Array.from({ length: 30 }, (_, i) => i),
        recent_results: Array(20).fill(true),
        ds_touched: ['array', 'string', 'matrix', 'hash table'],
      },
      {
        tag: 'greedy',
        mastered: false,
        total_attempts: 3,
        successful_attempts: 2,
        attempted_problem_ids: [1, 2, 3],
        recent_results: [true, true, false],
        ds_touched: ['array'],
      },
    ];
    const { getNodeCloseness } = buildCellDecisionHelpers([], masteryRecords);

    expect(getNodeCloseness('sorting')).toBe(0);
    expect(getNodeCloseness('greedy')).toBeGreaterThan(0);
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
  // array::dynamic programming: real problemCounts {easy:4,medium:122,hard:119},
  // calculateCellSampleFloor -> 11, overdwell cap = 11*2 = 22.
  const counts = { easy: 4, medium: 122, hard: 119 };

  it('is false below the cell-size-adaptive cap', () => {
    const progress = { total_attempts: 21 };
    expect(isCellOverdwelled(progress, counts, 0)).toBe(false);
  });

  it('is true once dwelling attempts reach the cap', () => {
    const progress = { total_attempts: 22 };
    expect(isCellOverdwelled(progress, counts, 0)).toBe(true);
  });

  it('measures attempts SINCE ACTIVATION, not all-time total_attempts -- a big all-time count with a recent activation baseline does not fire', () => {
    // total_attempts is huge (e.g. inflated by passive Leitner review resurfacing
    // over months), but only 10 of those happened since this cell most recently
    // became active -- nowhere near the 22 cap.
    const progress = { total_attempts: 100 };
    expect(isCellOverdwelled(progress, counts, 90)).toBe(false);
  });

  it('fires once dwelling (not all-time) attempts cross the cap, even with a huge all-time count', () => {
    const progress = { total_attempts: 100 };
    expect(isCellOverdwelled(progress, counts, 78)).toBe(true); // 100-78=22, at the cap
  });

  it('treats a missing attemptsAtActivation baseline as "just activated now" -- never fires without a real baseline', () => {
    // e.g. selectResumeCell evaluating a candidate resume cell that isn't the
    // committed active cell yet -- no real activation baseline exists.
    const progress = { total_attempts: 500 };
    expect(isCellOverdwelled(progress, counts)).toBe(false);
  });

  it('is false for a never-visited cell (no progress record)', () => {
    expect(isCellOverdwelled(undefined, counts, 0)).toBe(false);
  });

  it('is false when problemCounts is missing (unknown cell, defensive)', () => {
    expect(isCellOverdwelled({ total_attempts: 100 }, null, 0)).toBe(false);
  });
});

describe('shouldMoveFromCell', () => {
  it('triggers on exhaustion alone', () => {
    const progress = { attempted_problem_ids: [1, 2, 3] }; // hash table::recursion has 3 total
    expect(shouldMoveFromCell(progress, 'hash table::recursion', { mastered: false }, { mastered: false })).toBe(true);
  });

  it('triggers on topping out alone, once the cell has at least one real attempt', () => {
    const progress = { attempted_problem_ids: [1], total_attempts: 1 };
    expect(shouldMoveFromCell(progress, 'hash table::recursion', { mastered: true }, { mastered: true })).toBe(true);
  });

  it('does NOT trigger on topping out for a freshly-landed cell with zero real attempts of its own', () => {
    // Found 2026-07-22: isCellToppedOut is a pure node-mastery check, so a
    // cell landed on with zero attempts -- its nodes mastered almost
    // entirely through OTHER cells -- could force a move before a single
    // problem was ever served from it. shouldMoveFromCell now requires at
    // least one real attempt before honoring topped-out, same as every
    // other trigger already requires real local evidence.
    expect(shouldMoveFromCell(undefined, 'hash table::recursion', { mastered: true }, { mastered: true })).toBe(false);

    const zeroAttemptProgress = { attempted_problem_ids: [], total_attempts: 0 };
    expect(
      shouldMoveFromCell(zeroAttemptProgress, 'hash table::recursion', { mastered: true }, { mastered: true })
    ).toBe(false);
  });

  it('triggers on overdwelling alone (real cell-size-adaptive cap, dwelling since activation)', () => {
    // array::dynamic programming's overdwell cap is 22 (see isCellOverdwelled describe block).
    const progress = { attempted_problem_ids: [1], total_attempts: 22 };
    expect(
      shouldMoveFromCell(
        progress,
        'array::dynamic programming',
        { mastered: false },
        { mastered: false },
        { attemptsAtActivation: 0 }
      )
    ).toBe(true);
  });

  it('triggers on local cell mastery alone (real pattern_stats.json data: array::dynamic programming, sample floor 11/8)', () => {
    const progress = {
      current_difficulty: 'hard', // this cell's highest available tier
      total_attempts: 11,
      attempted_problem_ids: Array.from({ length: 11 }, (_, i) => i + 1), // 11 unique, clears both floors
      recent_results: [true, true, true, true, true], // 100% >= 80% step-up bar
    };
    // Neither node is mastered and no overdwell config is given -- isolates
    // isCellLocallyMastered as the only trigger that could be firing here.
    expect(shouldMoveFromCell(progress, 'array::dynamic programming', { mastered: false }, { mastered: false })).toBe(true);
  });

  it('does not trigger when no condition holds', () => {
    const progress = { attempted_problem_ids: [1], total_attempts: 5 };
    expect(
      shouldMoveFromCell(
        progress,
        'array::dynamic programming',
        { mastered: false },
        { mastered: false },
        { attemptsAtActivation: 0 }
      )
    ).toBe(false);
  });

  it('does not trigger on overdwelling when attemptsAtActivation is omitted (back-compat callers, e.g. selectResumeCell)', () => {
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
    expect(next[0].cell).toBe('array::enumeration'); // top-ranked neighbor, real data
    expect(next[0].role).toBe('primary');
  });

  it('snapshots the destination cell\'s current total_attempts as attemptsAtActivation on a real move -- a fresh dwelling "stint" starts now', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map([['array::enumeration', { total_attempts: 30 }]]);

    const next = advanceActiveCells(activeCells, () => true, () => false, cellProgressByCell);

    expect(next[0]).toMatchObject({ cell: 'array::enumeration', attemptsAtActivation: 30 });
  });

  it('promotes a second concurrent cell when the primary is doing well', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];
    const cellProgressByCell = new Map([
      ['array::backtracking', { recent_results: [true, true, true] }],
    ]);

    const next = advanceActiveCells(activeCells, () => false, () => false, cellProgressByCell);

    expect(next).toHaveLength(2);
    expect(next[0]).toMatchObject({ cell: 'array::backtracking', role: 'primary' });
    expect(next[1]).toMatchObject({ cell: 'array::enumeration', role: 'secondary', attemptsAtActivation: 0 });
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
    expect(next[0].cell).toBe('array::enumeration');
  });

  it('honors a legal override instead of the top-ranked candidate', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];
    const overrides = [{ fromCell: 'array::backtracking', toCell: 'array::greedy' }];

    const next = advanceActiveCells(activeCells, () => true, () => false, new Map(), { overrides });

    expect(next[0].cell).toBe('array::greedy');
  });

  it('ignores overrides and behaves exactly as the no-override case when omitted', () => {
    const activeCells = [{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }];

    const withEmptyOverrides = advanceActiveCells(activeCells, () => true, () => false, new Map(), { overrides: [] });
    const withoutOverrideParam = advanceActiveCells(activeCells, () => true, () => false, new Map());

    // activated_at is stamped from the wall clock INSIDE each call, so the two
    // invocations disagree whenever they straddle a millisecond boundary --
    // observed as roughly 1 full-suite run in 7 (".500Z" vs ".499Z"). The claim
    // under test is that omitting the param behaves like passing an empty
    // array; the timestamp is incidental to it. Compared separately rather
    // than dropped, so the field keeps coverage.
    const withoutStamp = (cells) => cells.map(({ activated_at: _stamp, ...rest }) => rest);

    expect(withoutStamp(withEmptyOverrides)).toEqual(withoutStamp(withoutOverrideParam));
    expect(Date.parse(withEmptyOverrides[0].activated_at)).not.toBeNaN();
    expect(Date.parse(withoutOverrideParam[0].activated_at)).not.toBeNaN();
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

    const next = advanceActiveCells(activeCells, () => true, () => false, cellProgressByCell, { overrides });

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
    expect(next[1]).toMatchObject({ cell: 'array::enumeration', role: 'secondary' });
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
