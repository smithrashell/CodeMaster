jest.mock('../../../db/stores/cellSelection.js', () => ({
  getActiveCells: jest.fn(),
  setActiveCells: jest.fn(),
  buildCellDecisionHelpers: jest.requireActual('../../../db/stores/cellSelection.js').buildCellDecisionHelpers,
  rankAdjacentCells: jest.requireActual('../../../db/stores/cellSelection.js').rankAdjacentCells,
  realignActiveCells: jest.requireActual('../../../db/stores/cellSelection.js').realignActiveCells,
  getNextCellOverrides: jest.fn(),
  setNextCellOverride: jest.fn(),
  clearNextCellOverride: jest.fn(),
  PROMOTE_ACCURACY_THRESHOLD: jest.requireActual('../../../db/stores/cellSelection.js').PROMOTE_ACCURACY_THRESHOLD,
  MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK: jest.requireActual('../../../db/stores/cellSelection.js').MIN_ATTEMPTS_FOR_CONCURRENCY_CHECK,
}));
jest.mock('../../../db/stores/cell_progress.js', () => ({
  getAllCellProgress: jest.fn(),
}));
jest.mock('../../../db/stores/tag_mastery.js', () => {
  const actual = jest.requireActual('../../../db/stores/tag_mastery.js');
  return {
    getAllTagMastery: jest.fn(),
    extractNodeMasteryInputs: actual.extractNodeMasteryInputs,
    getMasteryRequirements: actual.getMasteryRequirements,
  };
});
jest.mock('../../../db/stores/attempts.js', () => ({
  getAllAttempts: jest.fn(),
}));

import {
  getActiveCells,
  setActiveCells,
  getNextCellOverrides,
  setNextCellOverride as persistNextCellOverride,
} from '../../../db/stores/cellSelection.js';
import { getAllCellProgress } from '../../../db/stores/cell_progress.js';
import { getAllTagMastery, getMasteryRequirements } from '../../../db/stores/tag_mastery.js';
import { getAllAttempts } from '../../../db/stores/attempts.js';
import { evaluateMasteryGates } from '../../../db/stores/tagMasteryGateHelpers.js';
import { getAllNodeIds } from '../../../constants/masteryNodes.js';
import {
  CellTraversalService,
  getCellTraversalState,
  realignActiveCellPointer,
  setNextCellOverride,
  buildCellPath,
  getCellAttemptLog,
  getNodeAttemptLog,
  getAttemptedProblemStatus,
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
    // hash table::recursion has totalProblems: 3 (real pattern_stats.json data)
    getActiveCells.mockResolvedValue([{ cell: 'hash table::recursion', role: 'primary', activated_at: 't0' }]);
    getAllCellProgress.mockResolvedValue([
      { cell: 'hash table::recursion', attempted_problem_ids: [1, 2, 3] },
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

  it('ranks a candidate whose new node is already close to mastery ahead of same-friction candidates with bigger pools', async () => {
    // array::counting's real neighbors include array::dynamic programming (245
    // problems) and array::math (96) -- math's technique node is the "new"
    // node array::math would introduce. Give it a near-maxed mastery record
    // so every gate is at/near its cap, driving its closeness score to ~1.
    getAllTagMastery.mockResolvedValue([
      {
        tag: 'string',
        total_attempts: 999,
        successful_attempts: 999,
        attempted_problem_ids: Array.from({ length: 999 }, (_, i) => i),
        recent_results: Array(20).fill(true),
        ds_touched: Array.from({ length: 20 }, (_, i) => `ds-${i}`),
      },
    ]);

    const state = await getCellTraversalState();

    expect(state.upNextCandidates[0].fromCell).toBe('array::counting');
    expect(state.upNextCandidates[0].candidates[0].cell).toBe('string::counting');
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

    // populated = every real cell (getAllCellIds(), 203) regardless of whether either axis
    // is "none" -- unpopulated only enumerates the real 15x28 DS x technique matrix, so the
    // 34 real cells with a "none" side sit outside that matrix and the two counts don't sum
    // to 15*28 anymore (unlike before this data refresh, when no populated cell had "none").
    expect(populated.length).toBe(204);
    expect(unpopulated.length).toBe(15 * 27 - 170); // 170 = populated cells whose ds & technique are both real nodes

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
      { leetcode_id: 242, success: true, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    const state = await getCellTraversalState();

    expect(state.path).toEqual([{ cell: 'array::counting', firstAttemptDate: '2026-01-01T00:00:00.000Z' }]);
  });
});

describe('realignActiveCellPointer', () => {
  it('redirects a zero-attempt active cell to the current top-ranked candidate and persists it', async () => {
    // Real problem id 242 ("Valid Anagram") credits array::counting -- the
    // one real cell in this fixture's practice history, so it's the "last
    // real cell" realignActiveCells re-ranks from.
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 242, success: true, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);
    getActiveCells.mockResolvedValue([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    getAllCellProgress.mockResolvedValue([]); // array::two pointers has 0 real attempts of its own
    // Score "string" as close to mastery. string::counting is a CO_DS edge,
    // so it's already in the typed group; closeness then lifts it above
    // hash table::counting, which otherwise leads that group on pool size.
    getAllTagMastery.mockResolvedValue([
      {
        tag: 'string',
        total_attempts: 999,
        successful_attempts: 999,
        attempted_problem_ids: Array.from({ length: 999 }, (_, i) => i),
        recent_results: Array(20).fill(true),
        ds_touched: Array.from({ length: 20 }, (_, i) => `ds-${i}`),
      },
    ]);
    setActiveCells.mockResolvedValue(undefined);

    const next = await realignActiveCellPointer();

    expect(next).toEqual([{ cell: 'string::counting', role: 'primary', activated_at: expect.any(String), attemptsAtActivation: 0 }]);
    expect(setActiveCells).toHaveBeenCalledWith(next);
  });

  it('does not persist anything when the active cell already has real attempts of its own', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 242, success: true, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);
    getActiveCells.mockResolvedValue([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    getAllCellProgress.mockResolvedValue([{ cell: 'array::two pointers', total_attempts: 4 }]);

    const next = await realignActiveCellPointer();

    expect(next).toEqual([{ cell: 'array::two pointers', role: 'primary', activated_at: 't0' }]);
    expect(setActiveCells).not.toHaveBeenCalled();
  });
});

describe('nodeGates', () => {
  it('has exactly one entry per real node (15 DS + 27 technique = 42), not per cell', async () => {
    const state = await getCellTraversalState();
    expect(Object.keys(state.nodeGates)).toHaveLength(getAllNodeIds().length);
    expect(Object.keys(state.nodeGates)).toHaveLength(42);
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
    // Manufacture a record that clears every one of "counting"'s real thresholds --
    // sized against getMasteryRequirements('counting') below rather than hardcoded
    // numbers, so this stays correct across any future formula recalibration.
    const countingRecord = {
      tag: 'counting',
      node_type: 'technique',
      total_attempts: 22,
      successful_attempts: 20,
      attempted_problem_ids: Array.from({ length: 16 }, (_, i) => i + 1),
      recent_results: [true, true, true, true, true, true, true, true, true, false],
      mastered: false,
      ds_touched: ['array', 'hash table'],
    };
    getAllTagMastery.mockResolvedValue([countingRecord]);

    const state = await getCellTraversalState();
    const gate = state.nodeGates.counting;

    const requirements = getMasteryRequirements('counting');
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

describe('roadAhead', () => {
  it('is "far" with no bottleneck when more than 2 gates are open', async () => {
    const state = await getCellTraversalState();

    const entry = state.roadAhead.find((r) => r.fromCell === 'array::counting');
    expect(entry.imminence).toEqual({ level: 'far', bottleneck: null });
    expect(entry.gaps.length).toBeGreaterThan(2);
  });

  it('is "close" and names the bottleneck gate when at most 2 gates are open', async () => {
    // Sized against real getMasteryRequirements('array')/('counting') (volume/unique
    // floors), not hardcoded numbers -- clears everything except array's breadth.
    getAllTagMastery.mockResolvedValue([
      {
        tag: 'array',
        total_attempts: 42,
        successful_attempts: 32,
        attempted_problem_ids: Array.from({ length: 30 }, (_, i) => i),
        techniques_touched: ['two pointers', 'sliding window', 'dfs', 'bfs', 'greedy', 'backtracking'], // 6, needs 7
        mastered: false,
      },
      {
        tag: 'counting',
        total_attempts: 21,
        successful_attempts: 17,
        attempted_problem_ids: Array.from({ length: 15 }, (_, i) => i),
        ds_touched: ['array', 'hash table'],
        mastered: false,
      },
    ]);

    const state = await getCellTraversalState();
    const entry = state.roadAhead.find((r) => r.fromCell === 'array::counting');

    expect(entry.gaps).toHaveLength(1);
    expect(entry.gaps[0]).toMatchObject({ nodeId: 'array', gateKey: 'breadth', unit: 'tags', remaining: 1 });
    expect(entry.imminence.level).toBe('close');
    expect(entry.imminence.bottleneck).toMatchObject({ nodeId: 'array', gateKey: 'breadth' });
  });

  it('is "none" once every gate on both nodes is already met', async () => {
    getAllTagMastery.mockResolvedValue([
      {
        tag: 'array',
        total_attempts: 42,
        successful_attempts: 32,
        attempted_problem_ids: Array.from({ length: 30 }, (_, i) => i),
        techniques_touched: ['two pointers', 'sliding window', 'dfs', 'bfs', 'greedy', 'backtracking', 'binary search'],
        mastered: false,
      },
      {
        tag: 'counting',
        total_attempts: 21,
        successful_attempts: 17,
        attempted_problem_ids: Array.from({ length: 15 }, (_, i) => i),
        ds_touched: ['array', 'hash table'],
        mastered: false,
      },
    ]);

    const state = await getCellTraversalState();
    const entry = state.roadAhead.find((r) => r.fromCell === 'array::counting');

    expect(entry.gaps).toEqual([]);
    expect(entry.imminence).toEqual({ level: 'none', bottleneck: null });
  });

  it('mirrors upNextCandidates for the immediate next move, and offers a further-out preview that excludes the current/next/alt cells', async () => {
    const state = await getCellTraversalState();
    const entry = state.roadAhead.find((r) => r.fromCell === 'array::counting');
    const candidateGroup = state.upNextCandidates.find((g) => g.fromCell === 'array::counting');

    expect(entry.next.top).toBe(candidateGroup.candidates[0].cell);
    expect(entry.next.alt).toBe(candidateGroup.candidates[1]?.cell ?? null);
    expect(entry.furtherOut.length).toBeLessThanOrEqual(2);
    const furtherOutCells = entry.furtherOut.map((f) => f.cell);
    expect(furtherOutCells).not.toContain('array::counting');
    expect(furtherOutCells).not.toContain(entry.next.top);
  });

  it('has one entry per active cell, keyed by fromCell', async () => {
    getActiveCells.mockResolvedValue([
      { cell: 'array::counting', role: 'primary', activated_at: 't0' },
      { cell: 'array::backtracking', role: 'secondary', activated_at: 't1' },
    ]);

    const state = await getCellTraversalState();

    expect(state.roadAhead.map((r) => r.fromCell).sort()).toEqual(['array::backtracking', 'array::counting'].sort());
  });
});

describe('projectedSecondary', () => {
  it('is null when 2 cells are already active -- nothing to project, it is real', async () => {
    getActiveCells.mockResolvedValue([
      { cell: 'array::counting', role: 'primary', activated_at: 't0' },
      { cell: 'array::backtracking', role: 'secondary', activated_at: 't1' },
    ]);

    const state = await getCellTraversalState();

    expect(state.projectedSecondary).toBeNull();
  });

  it('projects the same top-ranked adjacent cell advanceActiveCells would actually pick, with real attempts/accuracy numbers', async () => {
    getAllCellProgress.mockResolvedValue([
      { cell: 'array::counting', total_attempts: 2, recent_results: [true, false] },
    ]);

    const state = await getCellTraversalState();

    expect(state.projectedSecondary.fromCell).toBe('array::counting');
    expect(state.projectedSecondary.projectedCell).toBeTruthy();
    expect(state.projectedSecondary.attempts).toBe(2);
    expect(state.projectedSecondary.accuracy).toBe(0.5);
    expect(state.projectedSecondary.attemptsNeeded).toBe(1); // needs 3 total, has 2
    expect(state.projectedSecondary.accuracyMet).toBe(false); // below 0.70 anyway
    expect(state.projectedSecondary.readyToPromote).toBe(false);
  });

  it('is ready to promote once both the attempt floor and accuracy threshold are actually met', async () => {
    getAllCellProgress.mockResolvedValue([
      { cell: 'array::counting', total_attempts: 4, recent_results: [true, true, true, false] },
    ]);

    const state = await getCellTraversalState();

    expect(state.projectedSecondary.attempts).toBe(4);
    expect(state.projectedSecondary.accuracy).toBeCloseTo(0.75);
    expect(state.projectedSecondary.attemptsNeeded).toBe(0);
    expect(state.projectedSecondary.accuracyMet).toBe(true);
    expect(state.projectedSecondary.readyToPromote).toBe(true);
  });

  it('treats a never-attempted active cell as 0 attempts / 0 accuracy rather than throwing', async () => {
    const state = await getCellTraversalState();

    expect(state.projectedSecondary.attempts).toBe(0);
    expect(state.projectedSecondary.accuracy).toBe(0);
    expect(state.projectedSecondary.attemptsNeeded).toBe(3);
    expect(state.projectedSecondary.readyToPromote).toBe(false);
  });
});

describe('buildCellPath', () => {
  // Real problems: id 242 = "Valid Anagram" (array::counting), id 11 = "Container With Most Water" (array::two pointers).
  it('returns cells in chronological first-attempt order', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' },
      { leetcode_id: 242, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    const path = await buildCellPath();

    expect(path).toEqual([
      { cell: 'array::counting', firstAttemptDate: '2026-01-01T00:00:00.000Z' },
      { cell: 'array::two pointers', firstAttemptDate: '2026-01-02T00:00:00.000Z' },
    ]);
  });

  it('lists a cell only once, at its first attempt, even with many later attempts', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 242, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 242, success: true, attempt_date: '2026-01-05T00:00:00.000Z' },
    ]);

    const path = await buildCellPath();

    expect(path).toEqual([{ cell: 'array::counting', firstAttemptDate: '2026-01-01T00:00:00.000Z' }]);
  });

  it('excludes attempts with no attempt_date or no creditable classification', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 242, success: true, attempt_date: null },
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
      { leetcode_id: 242, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' }, // different cell
      { leetcode_id: 242, success: true, attempt_date: '2026-01-03T00:00:00.000Z' },
    ]);

    const log = await getCellAttemptLog('array::counting');

    expect(log).toEqual([
      {
        id: 242,
        title: 'Valid Anagram',
        difficulty: 'Easy',
        success: true,
        attemptDate: '2026-01-03T00:00:00.000Z',
      },
      {
        id: 242,
        title: 'Valid Anagram',
        difficulty: 'Easy',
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
  // Real problems: id 242 = "Valid Anagram" (array::counting), id 11 = "Container With Most Water" (array::two pointers).
  it('aggregates a DS node across every cell on that axis, not just one cell', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 242, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' },
    ]);

    const log = await getNodeAttemptLog('array', 'ds');

    expect(log.map((entry) => entry.id)).toEqual([11, 242]);
  });

  it('scopes a technique node to only its own cells, not sibling techniques on the same DS', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 242, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' },
    ]);

    const countingLog = await getNodeAttemptLog('counting', 'technique');
    expect(countingLog.map((entry) => entry.id)).toEqual([242]);

    const twoPointersLog = await getNodeAttemptLog('two pointers', 'technique');
    expect(twoPointersLog.map((entry) => entry.id)).toEqual([11]);
  });

  it('returns an empty list for a node with no attempts', async () => {
    getAllAttempts.mockResolvedValue([{ leetcode_id: 242, success: true, attempt_date: '2026-01-01T00:00:00.000Z' }]);
    expect(await getNodeAttemptLog('trie', 'ds')).toEqual([]);
  });

  it('annotates each entry with pairedWith -- "none" for a direct-use problem on a queried DS axis', async () => {
    // Real problem: leetcode_id 1 = "Two Sum" (hash table::none, a direct-use cell).
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 1, success: true, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    const log = await getNodeAttemptLog('hash table', 'ds');
    expect(log).toEqual([expect.objectContaining({ id: 1, pairedWith: 'none' })]);
  });

  it('annotates each entry with pairedWith -- "none" for a direct-use problem on a queried technique axis', async () => {
    // Real problem: leetcode_id 9 = "Palindrome Number" (none::math, a direct-use cell).
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 9, success: true, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    const log = await getNodeAttemptLog('math', 'technique');
    expect(log).toEqual([expect.objectContaining({ id: 9, pairedWith: 'none' })]);
  });

  it('annotates a paired (non-direct) entry with the real counterpart node, not "none"', async () => {
    // Real problem: leetcode_id 11 = "Container With Most Water" (array::two pointers).
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 11, success: true, attempt_date: '2026-01-02T00:00:00.000Z' },
    ]);

    const log = await getNodeAttemptLog('array', 'ds');
    expect(log).toEqual([expect.objectContaining({ id: 11, pairedWith: 'two pointers' })]);
  });

  it('includes a compound problem in a secondary node\'s log even though that node is not its primary_technique', async () => {
    // Real problem: leetcode_id 2 = "Add Two Numbers", cell linked list::simulation,
    // but its optimal chain's techniques are [simulation, math] -- math mastery is
    // credited (tag_mastery.js's buildCreditNodes) even though math isn't primary.
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 2, success: true, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    const mathLog = await getNodeAttemptLog('math', 'technique');
    expect(mathLog.map((entry) => entry.id)).toEqual([2]);

    const simulationLog = await getNodeAttemptLog('simulation', 'technique');
    expect(simulationLog.map((entry) => entry.id)).toEqual([2]);
  });
});

describe('getAttemptedProblemStatus', () => {
  it('marks a problem solved when at least one attempt succeeded, even if others failed', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 1, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
      { leetcode_id: 1, success: true, attempt_date: '2026-01-02T00:00:00.000Z' },
    ]);

    expect(await getAttemptedProblemStatus()).toEqual({ '1': true });
  });

  it('marks a problem attempted-but-not-solved when every attempt failed', async () => {
    getAllAttempts.mockResolvedValue([
      { leetcode_id: 1, success: false, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    expect(await getAttemptedProblemStatus()).toEqual({ '1': false });
  });

  it('omits problems with no attempts entirely -- no key at all, not false', async () => {
    getAllAttempts.mockResolvedValue([]);

    expect(await getAttemptedProblemStatus()).toEqual({});
  });

  it('falls back to problem_id when leetcode_id is absent', async () => {
    getAllAttempts.mockResolvedValue([
      { problem_id: 'uuid-abc', success: true, attempt_date: '2026-01-01T00:00:00.000Z' },
    ]);

    expect(await getAttemptedProblemStatus()).toEqual({ 'uuid-abc': true });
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
  it('exposes getCellTraversalState, realignActiveCellPointer, setNextCellOverride, clearNextCellOverride, getCellAttemptLog, getNodeAttemptLog, and getAttemptedProblemStatus', () => {
    expect(typeof CellTraversalService.getCellTraversalState).toBe('function');
    expect(typeof CellTraversalService.realignActiveCellPointer).toBe('function');
    expect(typeof CellTraversalService.setNextCellOverride).toBe('function');
    expect(typeof CellTraversalService.clearNextCellOverride).toBe('function');
    expect(typeof CellTraversalService.getCellAttemptLog).toBe('function');
    expect(typeof CellTraversalService.getNodeAttemptLog).toBe('function');
    expect(typeof CellTraversalService.getAttemptedProblemStatus).toBe('function');
  });
});
