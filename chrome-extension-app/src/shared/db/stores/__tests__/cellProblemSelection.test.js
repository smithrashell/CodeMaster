// Only getActiveCells touches session_state -- keep rankAdjacentCells and
// buildCellDecisionHelpers real, since they're pure (operate on real
// pattern_stats.json data and whatever mastery records are passed in).
jest.mock('../cellSelection.js', () => ({
  ...jest.requireActual('../cellSelection.js'),
  getActiveCells: jest.fn(),
}));

// Only getCellProgress touches the DB -- keep everything else (DIFFICULTY_ORDER,
// availableDifficulties, normalizeMaxDifficulty) real, since they're pure.
jest.mock('../cell_progress.js', () => ({
  ...jest.requireActual('../cell_progress.js'),
  getCellProgress: jest.fn(),
}));

jest.mock('../tag_mastery.js', () => ({
  getAllTagMastery: jest.fn().mockResolvedValue([]),
}));

import { getActiveCells } from '../cellSelection.js';
import { getCellProgress } from '../cell_progress.js';
import { selectProblemsFromActiveCells } from '../cellProblemSelection.js';

function problem(id, cell, difficulty) {
  return { id, cell, difficulty, title: `p${id}` };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('selectProblemsFromActiveCells', () => {
  it('returns [] immediately for a non-positive count', async () => {
    expect(await selectProblemsFromActiveCells(0, [], 'all')).toEqual([]);
    expect(await selectProblemsFromActiveCells(-1, [], 'all')).toEqual([]);
    expect(getActiveCells).not.toHaveBeenCalled();
  });

  it('returns [] when there are no active cells', async () => {
    getActiveCells.mockResolvedValue([]);
    expect(await selectProblemsFromActiveCells(3, [], 'all')).toEqual([]);
  });

  it('selects real problems from a single active cell at its current_difficulty', async () => {
    getActiveCells.mockResolvedValue([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    getCellProgress.mockResolvedValue({ current_difficulty: 'medium' });

    const available = [
      problem(1, 'array::two pointers', 'Easy'),
      problem(2, 'array::two pointers', 'Medium'),
      problem(3, 'array::two pointers', 'Medium'),
      problem(4, 'graph::depth-first search', 'Medium'), // different cell -- must not be picked
    ];

    const selected = await selectProblemsFromActiveCells(2, available, 'all');

    expect(selected).toHaveLength(2);
    expect(selected.every((p) => p.cell === 'array::two pointers')).toBe(true);
    expect(selected.every((p) => p.difficulty === 'Medium')).toBe(true);
  });

  it('falls back to other difficulties within the SAME cell before giving up on it', async () => {
    getActiveCells.mockResolvedValue([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    getCellProgress.mockResolvedValue({ current_difficulty: 'medium' });

    // Only 1 Medium problem available, need 3 -- must reach into Easy/Hard within the SAME cell.
    const available = [
      problem(1, 'array::two pointers', 'Medium'),
      problem(2, 'array::two pointers', 'Easy'),
      problem(3, 'array::two pointers', 'Hard'),
    ];

    const selected = await selectProblemsFromActiveCells(3, available, 'all');

    expect(selected).toHaveLength(3);
    expect(selected.every((p) => p.cell === 'array::two pointers')).toBe(true);
  });

  it('never serves a difficulty above settings.maxDifficulty even as an in-cell fallback', async () => {
    getActiveCells.mockResolvedValue([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    getCellProgress.mockResolvedValue({ current_difficulty: 'medium' });

    const available = [
      problem(1, 'array::two pointers', 'Medium'),
      problem(2, 'array::two pointers', 'Hard'), // must be excluded by the Easy cap
    ];

    const selected = await selectProblemsFromActiveCells(2, available, 'Easy');

    // current_difficulty (medium) itself is already above the Easy cap, and Hard
    // is too -- nothing in this cell is servable under the cap.
    expect(selected).toHaveLength(0);
  });

  it('respects the maxDifficulty cap while still finding an allowed in-cell fallback', async () => {
    getActiveCells.mockResolvedValue([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    getCellProgress.mockResolvedValue({ current_difficulty: 'hard' });

    const available = [
      problem(1, 'array::two pointers', 'Easy'),
      problem(2, 'array::two pointers', 'Hard'), // above cap, excluded
    ];

    const selected = await selectProblemsFromActiveCells(2, available, 'Medium');

    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe(1);
  });

  it('derives target difficulty from real cell population when no cell_progress record exists yet', async () => {
    // array::monotonic queue is genuinely {easy:0, medium:0, hard:3} -- a
    // never-visited cell must target "hard", not default to "easy".
    getActiveCells.mockResolvedValue([{ cell: 'array::monotonic queue', role: 'primary', activated_at: 't0' }]);
    getCellProgress.mockResolvedValue(undefined);

    const available = [
      problem(1, 'array::monotonic queue', 'Hard'),
      problem(2, 'array::monotonic queue', 'Hard'),
    ];

    const selected = await selectProblemsFromActiveCells(2, available, 'all');

    expect(selected).toHaveLength(2);
  });

  it('returns [] for a cell with nothing available at all (fully exhausted or empty pool)', async () => {
    getActiveCells.mockResolvedValue([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    getCellProgress.mockResolvedValue({ current_difficulty: 'medium' });

    const selected = await selectProblemsFromActiveCells(2, [], 'all');

    expect(selected).toEqual([]);
  });

  it('falls back to the top-ranked adjacent cell when the active cell cannot fill its share', async () => {
    // array::backtracking's real top-ranked neighbor is array::dynamic
    // programming (highest totalProblems among its friction-2 neighbors,
    // verified in cellSelection.test.js). Only 1 problem is available in
    // the active cell itself -- the other 2 must come from that neighbor.
    getActiveCells.mockResolvedValue([{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }]);
    getCellProgress.mockImplementation((cellId) =>
      Promise.resolve({ current_difficulty: cellId === 'array::backtracking' ? 'medium' : 'easy' })
    );

    const available = [
      problem(1, 'array::backtracking', 'Medium'),
      problem(2, 'array::dynamic programming', 'Easy'),
      problem(3, 'array::dynamic programming', 'Easy'),
    ];

    const selected = await selectProblemsFromActiveCells(3, available, 'all');

    expect(selected).toHaveLength(3);
    expect(selected.filter((p) => p.cell === 'array::backtracking')).toHaveLength(1);
    expect(selected.filter((p) => p.cell === 'array::dynamic programming')).toHaveLength(2);
  });

  it('never reaches into a tag/ladder or random pool -- returns fewer than requested when the active cell and its whole neighborhood are dry', async () => {
    getActiveCells.mockResolvedValue([{ cell: 'array::backtracking', role: 'primary', activated_at: 't0' }]);
    getCellProgress.mockResolvedValue({ current_difficulty: 'medium' });

    // Nothing available in array::backtracking, and nothing tagged with any
    // of its real adjacent cells either.
    const available = [problem(1, 'graph::depth-first search', 'Medium')];

    const selected = await selectProblemsFromActiveCells(3, available, 'all');

    expect(selected).toEqual([]);
  });

  it('splits count across 2 active cells with the primary getting the larger share', async () => {
    getActiveCells.mockResolvedValue([
      { cell: 'array::two pointers', role: 'primary', activated_at: 't0' },
      { cell: 'array::backtracking', role: 'secondary', activated_at: 't1' },
    ]);
    getCellProgress.mockImplementation((cellId) =>
      Promise.resolve({ current_difficulty: cellId === 'array::two pointers' ? 'easy' : 'medium' })
    );

    const available = [
      problem(1, 'array::two pointers', 'Easy'),
      problem(2, 'array::two pointers', 'Easy'),
      problem(3, 'array::two pointers', 'Easy'),
      problem(4, 'array::backtracking', 'Medium'),
      problem(5, 'array::backtracking', 'Medium'),
    ];

    // count=5 -> ceil(5*0.6)=3 primary, 2 secondary
    const selected = await selectProblemsFromActiveCells(5, available, 'all');

    const fromPrimary = selected.filter((p) => p.cell === 'array::two pointers');
    const fromSecondary = selected.filter((p) => p.cell === 'array::backtracking');
    expect(fromPrimary).toHaveLength(3);
    expect(fromSecondary).toHaveLength(2);
  });

  it('does not double-select the same problem id across cells', async () => {
    getActiveCells.mockResolvedValue([
      { cell: 'array::two pointers', role: 'primary', activated_at: 't0' },
      { cell: 'array::backtracking', role: 'secondary', activated_at: 't1' },
    ]);
    getCellProgress.mockResolvedValue({ current_difficulty: 'easy' });

    // Same id 1 tagged for both cells (shouldn't happen in real data, but the
    // usedIds guard must hold regardless).
    const available = [
      problem(1, 'array::two pointers', 'Easy'),
      { ...problem(1, 'array::backtracking', 'Easy') },
    ];

    const selected = await selectProblemsFromActiveCells(2, available, 'all');
    const ids = selected.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
