import { findClosestInProgressNode, nodeBottleneck, countPassedGates, computeNodeFilterCounts, filterNodeIdsByBucket, collectActiveFocusNodes } from '../nodeMasteryStats.js';

function gate(ok, value, required, applicable = true) {
  return { ok, value, required, applicable };
}

describe('findClosestInProgressNode', () => {
  it('picks the in-progress node with the smallest remaining count across any single gate', () => {
    const nodeGates = {
      array: {
        mastered: false,
        gates: {
          volume: gate(false, 22, 25), // 3 to go
          unique: gate(true, 15, 15),
          accuracy: gate(true, 0.8, 0.7),
          breadth: gate(false, 2, 3), // 1 to go -- smallest gap
        },
      },
      graph: {
        mastered: false,
        gates: {
          volume: gate(false, 5, 25), // 20 to go
          unique: gate(false, 3, 15),
          accuracy: gate(false, 0.5, 0.7),
          breadth: gate(false, 0, 3),
        },
      },
    };

    expect(findClosestInProgressNode(nodeGates)).toMatchObject({ nodeId: 'array', gateKey: 'breadth', remaining: 1, unit: 'nodes' });
  });

  it('skips mastered nodes', () => {
    const nodeGates = {
      array: { mastered: true, gates: { volume: gate(true, 25, 25), unique: gate(true, 15, 15), accuracy: gate(true, 0.9, 0.7), breadth: gate(true, 6, 6) } },
    };
    expect(findClosestInProgressNode(nodeGates)).toBeNull();
  });

  it('skips never-attempted nodes (volume value 0), even though their gap is technically small in ratio', () => {
    const nodeGates = {
      trie: { mastered: false, gates: { volume: gate(false, 0, 25), unique: gate(false, 0, 15), accuracy: gate(false, 0, 0.7), breadth: gate(false, 0, 3) } },
    };
    expect(findClosestInProgressNode(nodeGates)).toBeNull();
  });

  it('expresses an accuracy gap in percentage points, not a raw fraction', () => {
    const nodeGates = {
      dfs: { mastered: false, gates: { volume: gate(true, 25, 25), unique: gate(true, 15, 15), accuracy: gate(false, 0.63, 0.70), breadth: gate(true, 3, 3) } },
    };
    expect(findClosestInProgressNode(nodeGates)).toMatchObject({ nodeId: 'dfs', gateKey: 'accuracy', remaining: 7, unit: 'pts' });
  });

  it('returns null when there are no in-progress nodes at all', () => {
    expect(findClosestInProgressNode({})).toBeNull();
  });
});

describe('nodeBottleneck', () => {
  it('is "mastered" for a mastered node', () => {
    const node = { mastered: true, gates: { volume: gate(true, 25, 25), unique: gate(true, 15, 15), accuracy: gate(true, 0.9, 0.7), breadth: gate(true, 6, 6) } };
    expect(nodeBottleneck(node)).toEqual({ level: 'mastered' });
  });

  it('is "not-started" for a node with zero attempts', () => {
    const node = { mastered: false, gates: { volume: gate(false, 0, 25), unique: gate(false, 0, 15), accuracy: gate(false, 0, 0.7), breadth: gate(false, 0, 3) } };
    expect(nodeBottleneck(node)).toEqual({ level: 'not-started' });
  });

  it('is "not-started" for a missing/undefined node gate', () => {
    expect(nodeBottleneck(undefined)).toEqual({ level: 'not-started' });
  });

  it('is "close" and names the largest-remaining gate when at most 2 gates are open', () => {
    const node = {
      mastered: false,
      gates: {
        volume: gate(false, 22, 25), // 3 to go -- bottleneck
        unique: gate(true, 15, 15),
        accuracy: gate(true, 0.8, 0.7),
        breadth: gate(false, 2, 3), // 1 to go
      },
    };
    expect(nodeBottleneck(node)).toMatchObject({ level: 'close', gateKey: 'volume', remaining: 3, unit: 'attempts' });
  });

  it('is "far" with an openCount when more than 2 gates are open', () => {
    const node = { mastered: false, gates: { volume: gate(false, 5, 25), unique: gate(false, 3, 15), accuracy: gate(false, 0.5, 0.7), breadth: gate(false, 0, 3) } };
    expect(nodeBottleneck(node)).toMatchObject({ level: 'far', openCount: 4 });
  });

  it('names a bottleneck gate in the "far" case too, so the row still has one gate to meter', () => {
    const node = { mastered: false, gates: { volume: gate(false, 5, 25), unique: gate(false, 3, 15), accuracy: gate(false, 0.5, 0.7), breadth: gate(false, 0, 3) } };
    expect(nodeBottleneck(node)).toMatchObject({ gateKey: 'volume', remaining: 20, unit: 'attempts' });
  });

  it('reports openCount on a "close" node as well, so the two levels stay comparable', () => {
    const node = {
      mastered: false,
      gates: { volume: gate(false, 22, 25), unique: gate(true, 15, 15), accuracy: gate(true, 0.8, 0.7), breadth: gate(false, 2, 3) },
    };
    expect(nodeBottleneck(node)).toMatchObject({ level: 'close', openCount: 2 });
  });
});

describe('countPassedGates', () => {
  it('counts cleared gates against the applicable total', () => {
    const node = { mastered: false, gates: { volume: gate(true, 44, 21), unique: gate(false, 12, 15), accuracy: gate(false, 0.65, 0.75), breadth: gate(true, 2, 2) } };
    expect(countPassedGates(node)).toEqual({ passed: 2, total: 4 });
  });

  it('is a full tally for a mastered node', () => {
    const node = { mastered: true, gates: { volume: gate(true, 25, 25), unique: gate(true, 15, 15), accuracy: gate(true, 0.9, 0.7), breadth: gate(true, 6, 6) } };
    expect(countPassedGates(node)).toEqual({ passed: 4, total: 4 });
  });

  it('excludes a non-applicable gate from BOTH sides, so the tally never reads as permanently unreachable', () => {
    const node = {
      mastered: false,
      gates: { volume: gate(true, 44, 21), unique: gate(true, 15, 15), accuracy: gate(false, 0.65, 0.75), breadth: gate(false, 0, 0, false) },
    };
    expect(countPassedGates(node)).toEqual({ passed: 2, total: 3 });
  });

  it('is an empty tally for a missing node gate rather than throwing', () => {
    expect(countPassedGates(undefined)).toEqual({ passed: 0, total: 0 });
  });
});

describe('computeNodeFilterCounts / filterNodeIdsByBucket', () => {
  const nodeGates = {
    array: { mastered: true, gates: { volume: gate(true, 25, 25), unique: gate(true, 15, 15), accuracy: gate(true, 0.9, 0.7), breadth: gate(true, 6, 6) } },
    tree: {
      mastered: false,
      gates: { volume: gate(false, 22, 25), unique: gate(true, 15, 15), accuracy: gate(true, 0.8, 0.7), breadth: gate(false, 2, 3) },
    },
    graph: { mastered: false, gates: { volume: gate(false, 5, 25), unique: gate(false, 3, 15), accuracy: gate(false, 0.5, 0.7), breadth: gate(false, 0, 3) } },
    trie: { mastered: false, gates: { volume: gate(false, 0, 25), unique: gate(false, 0, 15), accuracy: gate(false, 0, 0.7), breadth: gate(false, 0, 3) } },
  };
  const nodeIds = Object.keys(nodeGates);

  it('produces mutually exclusive counts that sum to the total', () => {
    const counts = computeNodeFilterCounts(nodeIds, nodeGates);
    expect(counts).toEqual({ all: 4, mastered: 1, closeToMastery: 1, inProgress: 1, notStarted: 1 });
    expect(counts.mastered + counts.closeToMastery + counts.inProgress + counts.notStarted).toBe(counts.all);
  });

  it('filters to exactly the ids matching each bucket', () => {
    expect(filterNodeIdsByBucket(nodeIds, nodeGates, 'mastered')).toEqual(['array']);
    expect(filterNodeIdsByBucket(nodeIds, nodeGates, 'closeToMastery')).toEqual(['tree']);
    expect(filterNodeIdsByBucket(nodeIds, nodeGates, 'inProgress')).toEqual(['graph']);
    expect(filterNodeIdsByBucket(nodeIds, nodeGates, 'notStarted')).toEqual(['trie']);
  });

  it('"all" is a no-op that returns every id unchanged', () => {
    expect(filterNodeIdsByBucket(nodeIds, nodeGates, 'all')).toEqual(nodeIds);
  });
});

function cellDetail(primaryDs, primaryTechnique) {
  return { cellStats: { primary_ds: primaryDs, primary_technique: primaryTechnique } };
}

describe('collectActiveFocusNodes', () => {
  it('returns both nodes of a normal paired cell', () => {
    const result = collectActiveFocusNodes([cellDetail('array', 'two pointers')]);
    expect(result).toEqual([
      { nodeId: 'array', nodeType: 'ds' },
      { nodeId: 'two pointers', nodeType: 'technique' },
    ]);
  });

  it('skips the "none" placeholder axis for a direct-use cell', () => {
    expect(collectActiveFocusNodes([cellDetail('array', 'none')])).toEqual([
      { nodeId: 'array', nodeType: 'ds' },
    ]);
    expect(collectActiveFocusNodes([cellDetail('none', 'recursion')])).toEqual([
      { nodeId: 'recursion', nodeType: 'technique' },
    ]);
  });

  it('dedupes a node shared by 2 concurrently active cells', () => {
    const result = collectActiveFocusNodes([
      cellDetail('array', 'two pointers'),
      cellDetail('array', 'greedy'),
    ]);
    expect(result).toEqual([
      { nodeId: 'array', nodeType: 'ds' },
      { nodeId: 'two pointers', nodeType: 'technique' },
      { nodeId: 'greedy', nodeType: 'technique' },
    ]);
  });

  it('skips a cell whose stats could not be resolved', () => {
    expect(collectActiveFocusNodes([{ cellStats: null }])).toEqual([]);
  });

  it('returns an empty list for no active cells', () => {
    expect(collectActiveFocusNodes([])).toEqual([]);
    expect(collectActiveFocusNodes(null)).toEqual([]);
  });
});
