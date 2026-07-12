jest.mock('../../../db/stores/cellSelection.js', () => ({
  getActiveCells: jest.fn(),
  buildCellDecisionHelpers: jest.requireActual('../../../db/stores/cellSelection.js').buildCellDecisionHelpers,
  rankAdjacentCells: jest.requireActual('../../../db/stores/cellSelection.js').rankAdjacentCells,
  getNextCellOverrides: jest.fn(),
  setNextCellOverride: jest.fn(),
  clearNextCellOverride: jest.fn(),
}));
jest.mock('../../../db/stores/cell_progress.js', () => ({
  getAllCellProgress: jest.fn(),
}));
jest.mock('../../../db/stores/tag_mastery.js', () => {
  const actual = jest.requireActual('../../../db/stores/tag_mastery.js');
  return {
    getAllTagMastery: jest.fn(),
    calculateMasteryRatio: actual.calculateMasteryRatio,
    touchedField: actual.touchedField,
    getMasteryRequirements: actual.getMasteryRequirements,
  };
});
jest.mock('../../../db/stores/attempts.js', () => ({
  getAllAttempts: jest.fn(),
}));

import {
  getActiveCells,
  getNextCellOverrides,
  setNextCellOverride as persistNextCellOverride,
} from '../../../db/stores/cellSelection.js';
import { getAllCellProgress } from '../../../db/stores/cell_progress.js';
import { getAllTagMastery } from '../../../db/stores/tag_mastery.js';
import { getAllAttempts } from '../../../db/stores/attempts.js';
import { evaluateMasteryGates } from '../../../db/stores/tagMasteryGateHelpers.js';
import { getAllNodeIds, getNodeConfig } from '../../../constants/masteryNodes.js';
import {
  CellTraversalService,
  getCellTraversalState,
  setNextCellOverride,
  buildCellPath,
  getCellAttemptLog,
  getNodeAttemptLog,
} from '../cellTraversalService.js';

beforeEach(() => {
  jest.clearAllMocks();
  getActiveCells.mockResolvedValue([{ cell: 'array::counting', role: 'primary', activated_at: 't0' }]);
  getAllAttempts.mockResolvedValue([]);
  getAllCellProgress.mockResolvedValue([]);
  getAllTagMastery.mockResolvedValue([]);
  getNextCellOverrides.mockResolvedValue([]);
});

describe('getCellTraversalState', () => {
  it('builds active cell detail from real cellStats lookups, with trimmed progress', async () => {
    getAllCellProgress.mockResolvedValue([
      {
        cell: 'array::counting',
        total_attempts: 5,
        current_difficulty: 'medium',
        recent_results: [true, true],
        attempted_problem_ids: [1, 2, 3, 4, 5],
      },
    ]);
    getAllTagMastery.mockResolvedValue([
      { tag: 'array', mastered: false },
      { tag: 'counting', mastered: false },
    ]);

    const state = await getCellTraversalState();

    expect(state.activeCells).toHaveLength(1);
    expect(state.activeCells[0]).toMatchObject({
      cell: 'array::counting',
      role: 'primary',
      progress: { total_attempts: 5, current_difficulty: 'medium', recent_results: [true, true] },
    });
    expect(state.activeCells[0].cellStats.primary_ds).toBe('array');
    // Only the 3 rendered fields ship -- never the unbounded attempted_problem_ids.
    expect(state.activeCells[0].progress).not.toHaveProperty('attempted_problem_ids');
    // The old per-active-cell mastery/config fields are gone -- nodeGates is the single source of truth now.
    expect(state.activeCells[0]).not.toHaveProperty('dsMastery');
    expect(state.activeCells[0]).not.toHaveProperty('techniqueMastery');
    expect(state.activeCells[0]).not.toHaveProperty('dsNodeConfig');
    expect(state.activeCells[0]).not.toHaveProperty('techniqueNodeConfig');
  });

  it('gives an active cell with no cell_progress record a null progress', async () => {
    const state = await getCellTraversalState();
    expect(state.activeCells[0].progress).toBeNull();
  });

  it('derives isMastered from nodeGates (both DS and technique must be mastered), not the raw stored flag', async () => {
    getAllTagMastery.mockResolvedValue([{ tag: 'array', mastered: true }, { tag: 'counting', mastered: false }]);

    const state = await getCellTraversalState();

    expect(state.activeCells[0].isMastered).toBe(
      state.nodeGates.array.mastered && state.nodeGates.counting.mastered
    );
    // Neither node has real attempt volume in this fixture, so both gate-fail regardless
    // of the raw (now-superseded) `mastered: true` flag on the array record.
    expect(state.activeCells[0].isMastered).toBe(false);
  });

  it('flags isExhausted once every problem in the cell has been attempted', async () => {
    // array::monotonic queue has totalProblems: 3 (real pattern_stats.json data)
    getActiveCells.mockResolvedValue([{ cell: 'array::monotonic queue', role: 'primary', activated_at: 't0' }]);
    getAllCellProgress.mockResolvedValue([
      { cell: 'array::monotonic queue', attempted_problem_ids: [1, 2, 3] },
    ]);

    const state = await getCellTraversalState();

    expect(state.activeCells[0].isExhausted).toBe(true);
  });

  it('returns up to 3 ranked up-next candidates per active cell, annotated with mastery', async () => {
    getAllTagMastery.mockResolvedValue([{ tag: 'array', mastered: true }, { tag: 'counting', mastered: true }]);

    const state = await getCellTraversalState();

    expect(state.upNextCandidates).toHaveLength(1);
    expect(state.upNextCandidates[0].fromCell).toBe('array::counting');
    expect(state.upNextCandidates[0].candidates.length).toBeLessThanOrEqual(3);
    expect(state.upNextCandidates[0].candidates[0]).toHaveProperty('isMastered');
    expect(state.upNextCandidates[0].currentOverride).toBeNull();
  });

  it('surfaces the current override only on the candidate list for its own fromCell', async () => {
    getNextCellOverrides.mockResolvedValue([{ fromCell: 'array::counting', toCell: 'array::two pointers' }]);

    const state = await getCellTraversalState();

    expect(state.upNextCandidates[0].currentOverride).toBe('array::two pointers');
  });

  it('keeps each concurrent active cell\'s override scoped to its own candidate list', async () => {
    getActiveCells.mockResolvedValue([
      { cell: 'array::counting', role: 'primary', activated_at: 't0' },
      { cell: 'array::backtracking', role: 'secondary', activated_at: 't1' },
    ]);
    getNextCellOverrides.mockResolvedValue([
      { fromCell: 'array::backtracking', toCell: 'array::greedy' },
    ]);

    const state = await getCellTraversalState();

    const primaryGroup = state.upNextCandidates.find((g) => g.fromCell === 'array::counting');
    const secondaryGroup = state.upNextCandidates.find((g) => g.fromCell === 'array::backtracking');
    expect(primaryGroup.currentOverride).toBeNull();
    expect(secondaryGroup.currentOverride).toBe('array::greedy');
  });

  it('builds the full grid with populated (real pattern_stats.json) and unpopulated cells', async () => {
    const state = await getCellTraversalState();

    const populated = state.grid.filter((c) => c.isPopulated);
    const unpopulated = state.grid.filter((c) => !c.isPopulated);

    expect(populated.length).toBe(164);
    expect(unpopulated.length).toBeGreaterThan(0);
    expect(populated.length + unpopulated.length).toBe(14 * 26);

    const activeCell = populated.find((c) => c.cell === 'array::counting');
    expect(activeCell).toMatchObject({ isActive: true, activeRole: 'primary' });
  });

  it('marks a cell as attempted only once its cell_progress record has attempts', async () => {
    getAllCellProgress.mockResolvedValue([{ cell: 'array::counting', total_attempts: 3 }]);

    const state = await getCellTraversalState();

    const activeCell = state.grid.find((c) => c.cell === 'array::counting');
    expect(activeCell.hasBeenAttempted).toBe(true);

    const untouchedCell = state.grid.find((c) => c.cell === 'array::backtracking');
    expect(untouchedCell.hasBeenAttempted).toBe(false);
  });

  it('attaches trimmed progress to a populated grid cell that has a cell_progress record', async () => {
    getAllCellProgress.mockResolvedValue([
      {
        cell: 'array::counting',
        total_attempts: 5,
        current_difficulty: 'medium',
        recent_results: [true, false],
        attempted_problem_ids: [1, 2, 3, 4, 5],
      },
    ]);

    const state = await getCellTraversalState();

    const cell = state.grid.find((c) => c.cell === 'array::counting');
    expect(cell.progress).toEqual({ total_attempts: 5, current_difficulty: 'medium', recent_results: [true, false] });
    expect(cell.progress).not.toHaveProperty('attempted_problem_ids');
  });

  it('gives a populated grid cell with no cell_progress record a null progress', async () => {
    const state = await getCellTraversalState();

    const cell = state.grid.find((c) => c.cell === 'array::backtracking');
    expect(cell.progress).toBeNull();
  });

  it('includes the real practice-history path in the bulk payload', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 41, success: true, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    const state = await getCellTraversalState();

    expect(state.path).toEqual([{ cell: 'array::counting', firstAttemptDate: '2026-01-01T00:00:00.000Z' }]);
  });
});

describe('nodeGates', () => {
  it('has exactly one entry per real node (14 DS + 26 technique = 40), not per cell', async () => {
    const state = await getCellTraversalState();
    expect(Object.keys(state.nodeGates)).toHaveLength(getAllNodeIds().length);
    expect(Object.keys(state.nodeGates)).toHaveLength(40);
  });

  it('gives a never-attempted node a real, zeroed entry rather than omitting it', async () => {
    const state = await getCellTraversalState();

    const gate = state.nodeGates.array;
    expect(gate.mastered).toBe(false);
    expect(gate.gates.volume).toMatchObject({ ok: false, value: 0 });
    expect(gate.gates.unique).toMatchObject({ ok: false, value: 0 });
    expect(gate.gates.accuracy).toMatchObject({ ok: false, value: 0 });
  });

  it('every entry has a boolean gates.breadth.applicable flag', async () => {
    const state = await getCellTraversalState();
    for (const nodeId of Object.keys(state.nodeGates)) {
      expect(typeof state.nodeGates[nodeId].gates.breadth.applicable).toBe('boolean');
    }
  });

  it('cross-checks a fully-passing node against a direct call to the real evaluateMasteryGates', async () => {
    // Manufacture a record that clears every one of "counting"'s real thresholds
    // (minAttemptsRequired 11, minUniqueRequired 8, masteryThreshold 0.80, breadth 2 DS).
    const countingRecord = {
      tag: 'counting',
      node_type: 'technique',
      total_attempts: 12,
      successful_attempts: 10,
      attempted_problem_ids: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      recent_results: [true, true, true, true, true, true, true, true, true, false],
      mastered: false,
      ds_touched: ['array', 'hash table'],
    };
    getAllTagMastery.mockResolvedValue([countingRecord]);

    const state = await getCellTraversalState();
    const gate = state.nodeGates.counting;

    const requirements = {
      masteryThreshold: getNodeConfig('counting').masteryThreshold,
      minAttemptsRequired: getNodeConfig('counting').minAttemptsRequired,
      minUniqueRequired: getNodeConfig('counting').minUniqueRequired,
      breadthMinRequired: getNodeConfig('counting').breadthGate?.minRequired ?? null,
    };
    const expected = evaluateMasteryGates({
      totalAttempts: countingRecord.total_attempts,
      uniqueProblems: new Set(countingRecord.attempted_problem_ids).size,
      masteryRatio: 9 / 10,
      requirements,
      wasAlreadyMastered: false,
      breadthCount: countingRecord.ds_touched.length,
    });

    expect(gate.mastered).toBe(expected.mastered);
    expect(gate.gates.volume.ok).toBe(expected.volumeOK);
    expect(gate.gates.unique.ok).toBe(expected.uniqueOK);
    expect(gate.gates.accuracy.ok).toBe(expected.accuracyOK);
    expect(gate.gates.breadth.ok).toBe(expected.breadthOK);
  });
});

describe('buildCellPath', () => {
  // Real problems: id 41 = "First Missing Positive" (array::counting), id 11 = "Container With Most Water" (array::two pointers).
  it('returns cells in chronological first-attempt order', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' },
      { leetcode_id: 41, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    const path = await buildCellPath();

    expect(path).toEqual([
      { cell: 'array::counting', firstAttemptDate: '2026-01-01T00:00:00.000Z' },
      { cell: 'array::two pointers', firstAttemptDate: '2026-01-02T00:00:00.000Z' },
    ]);
  });

  it('lists a cell only once, at its first attempt, even with many later attempts', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 41, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 41, success: true, attempt_date: '2026-01-05T00:00:00.000Z' },
    ]);

    const path = await buildCellPath();

    expect(path).toEqual([{ cell: 'array::counting', firstAttemptDate: '2026-01-01T00:00:00.000Z' }]);
  });

  it('excludes attempts with no attempt_date or no creditable classification', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 41, success: true, attempt_date: null },
      { leetcode_id: 999999, success: true, attempt_date: '2026-01-01T00:00:00.000Z' }, // unknown problem
    ]);

    const path = await buildCellPath();

    expect(path).toEqual([]);
  });

  it('returns an empty path with no attempts', async () => {
    getAllAttempts.mockResolvedValue([]);
    expect(await buildCellPath()).toEqual([]);
  });
});

describe('getCellAttemptLog', () => {
  it('lists every attempt in the given cell, most recent first -- not deduped to unique problems', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 41, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' }, // different cell
      { leetcode_id: 41, success: true, attempt_date: '2026-01-03T00:00:00.000Z' },
    ]);

    const log = await getCellAttemptLog('array::counting');

    expect(log).toEqual([
      {
        id: 41,
        title: 'First Missing Positive',
        difficulty: 'Hard',
        success: true,
        attemptDate: '2026-01-03T00:00:00.000Z',
      },
      {
        id: 41,
        title: 'First Missing Positive',
        difficulty: 'Hard',
        success: false,
        attemptDate: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('returns an empty list for a cell with no attempts', async () => {
    getAllAttempts.mockResolvedValue([{ leetcode_id: 41, success: true, attempt_date: '2026-01-01T00:00:00.000Z' }]);
    expect(await getCellAttemptLog('array::two pointers')).toEqual([]);
  });
});

describe('getNodeAttemptLog', () => {
  // Real problems: id 41 = "First Missing Positive" (array::counting), id 11 = "Container With Most Water" (array::two pointers).
  it('aggregates a DS node across every cell on that axis, not just one cell', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 41, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' },
    ]);

    const log = await getNodeAttemptLog('array', 'ds');

    expect(log.map((entry) => entry.id)).toEqual([11, 41]);
  });

  it('scopes a technique node to only its own cells, not sibling techniques on the same DS', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 41, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' },
    ]);

    const countingLog = await getNodeAttemptLog('counting', 'technique');
    expect(countingLog.map((entry) => entry.id)).toEqual([41]);

    const twoPointersLog = await getNodeAttemptLog('two pointers', 'technique');
    expect(twoPointersLog.map((entry) => entry.id)).toEqual([11]);
  });

  it('returns an empty list for a node with no attempts', async () => {
    getAllAttempts.mockResolvedValue([{ leetcode_id: 41, success: true, attempt_date: '2026-01-01T00:00:00.000Z' }]);
    expect(await getNodeAttemptLog('trie', 'ds')).toEqual([]);
  });
});

describe('setNextCellOverride', () => {
  it('persists when toCell is a real adjacent neighbor of fromCell', async () => {
    persistNextCellOverride.mockResolvedValue({ fromCell: 'array::counting', toCell: 'array::two pointers' });

    const result = await setNextCellOverride('array::counting', 'array::two pointers');

    expect(persistNextCellOverride).toHaveBeenCalledWith('array::counting', 'array::two pointers');
    expect(result).toEqual({ fromCell: 'array::counting', toCell: 'array::two pointers' });
  });

  it('rejects a toCell that is not adjacent to fromCell, without persisting anything', async () => {
    await expect(setNextCellOverride('array::counting', 'trie::recursion')).rejects.toThrow(
      /not an adjacent cell/
    );
    expect(persistNextCellOverride).not.toHaveBeenCalled();
  });

  it('rejects when fromCell itself is unknown', async () => {
    await expect(setNextCellOverride('not-a-real-cell::nope', 'array::counting')).rejects.toThrow();
    expect(persistNextCellOverride).not.toHaveBeenCalled();
  });
});

describe('CellTraversalService export shape', () => {
  it('exposes getCellTraversalState, setNextCellOverride, clearNextCellOverride, getCellAttemptLog, and getNodeAttemptLog', () => {
    expect(typeof CellTraversalService.getCellTraversalState).toBe('function');
    expect(typeof CellTraversalService.setNextCellOverride).toBe('function');
    expect(typeof CellTraversalService.clearNextCellOverride).toBe('function');
    expect(typeof CellTraversalService.getCellAttemptLog).toBe('function');
    expect(typeof CellTraversalService.getNodeAttemptLog).toBe('function');
  });
});
