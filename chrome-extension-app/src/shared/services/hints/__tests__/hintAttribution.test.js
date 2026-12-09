/**
 * hintAttribution — resolving a hint interaction to the cell and chain nodes it
 * was spent on, and the reliance rollups built on top.
 *
 * No mocks: the DS×Technique classification is the real bundled data, so
 * attribution is exercised through the same lookup mastery crediting uses.
 */

import {
  attributeHintToCell,
  calculateCellHintReliance,
  calculateNodeHintReliance,
} from '../hintAttribution.js';
import { getProblemChain } from '../../../constants/masteryNodes.js';

// hash table::none (chain ["hash table"]) and hash table::sliding window
// (chain ["hash table", "string"] x ["sliding window"]).
const TWO_SUM = 1;
const LONGEST_SUBSTRING = 3;

describe('attributeHintToCell', () => {
  it('resolves a classified problem to its cell and primary axes', () => {
    const attribution = attributeHintToCell(TWO_SUM);

    expect(attribution.cell).toBe('hash table::none');
    expect(attribution.primary_ds).toBe('hash table');
    expect(attribution.problem_difficulty).toBe('Easy');
  });

  it('fans out to every node in the solution chain, not just the primary pair', () => {
    const chain = getProblemChain({ leetcode_id: LONGEST_SUBSTRING });
    const attribution = attributeHintToCell(LONGEST_SUBSTRING);

    expect(attribution.chain_nodes).toEqual([...chain.ds, ...chain.techniques]);
    expect(attribution.chain_nodes.length).toBeGreaterThan(1);
  });

  it('accepts the leetcode id as a string, which is how it can arrive off a URL', () => {
    expect(attributeHintToCell(String(TWO_SUM)).cell).toBe('hash table::none');
  });

  it('attributes nothing for the "unknown" sentinel the save path defaults to', () => {
    const attribution = attributeHintToCell('unknown');

    expect(attribution.cell).toBeNull();
    expect(attribution.chain_nodes).toEqual([]);
  });

  it('attributes nothing for a missing id', () => {
    expect(attributeHintToCell(null).cell).toBeNull();
    expect(attributeHintToCell(undefined).cell).toBeNull();
  });

  it('attributes nothing for a problem outside the classified corpus', () => {
    const attribution = attributeHintToCell(99999999);

    expect(attribution.cell).toBeNull();
    expect(attribution.problem_difficulty).toBeNull();
  });
});

describe('calculateCellHintReliance', () => {
  const hint = (cell, { rung, problemId = 1 } = {}) => ({
    cell,
    problem_id: problemId,
    ...(rung === undefined ? {} : { rung_level: rung }),
  });

  it('counts hints and distinct problems per cell', () => {
    const reliance = calculateCellHintReliance([
      hint('array::two pointers', { problemId: 1 }),
      hint('array::two pointers', { problemId: 1 }),
      hint('array::two pointers', { problemId: 2 }),
    ]);

    expect(reliance[0].interactions).toBe(3);
    expect(reliance[0].problems).toBe(2);
  });

  it('tracks how deep down the ladder the learner went', () => {
    const reliance = calculateCellHintReliance([
      hint('array::two pointers', { rung: 1 }),
      hint('array::two pointers', { rung: 4 }),
      hint('array::two pointers', { rung: 2 }),
    ]);

    // Reaching rung 4 (approach) is being handed the answer; rung 1 is a nudge.
    expect(reliance[0].deepestRung).toBe(4);
    expect(reliance[0].avgRungDepth).toBeCloseTo(7 / 3);
  });

  it('counts primer views toward volume but not toward depth', () => {
    // Primer views are not ladder rungs and carry no rung_level.
    const reliance = calculateCellHintReliance([
      hint('array::two pointers'),
      hint('array::two pointers'),
    ]);

    expect(reliance[0].interactions).toBe(2);
    expect(reliance[0].deepestRung).toBe(0);
    expect(reliance[0].avgRungDepth).toBeNull();
  });

  it('sorts heaviest-reliance cell first', () => {
    const reliance = calculateCellHintReliance([
      hint('array::sorting'),
      hint('array::two pointers'),
      hint('array::two pointers'),
    ]);

    expect(reliance[0].cell).toBe('array::two pointers');
  });

  it('skips unattributed interactions rather than bucketing them as unknown', () => {
    expect(calculateCellHintReliance([{ problem_id: 1 }, hint('array::sorting')])).toHaveLength(1);
  });

  it('returns an empty list for no interactions', () => {
    expect(calculateCellHintReliance()).toEqual([]);
  });
});

describe('calculateNodeHintReliance', () => {
  it('credits every chain node a hint was spent on', () => {
    const reliance = calculateNodeHintReliance([
      { chain_nodes: ['hash table', 'string', 'sliding window'], problem_id: 3 },
      { chain_nodes: ['hash table'], problem_id: 1 },
    ]);

    const byNode = Object.fromEntries(reliance.map((e) => [e.node, e]));
    expect(byNode['hash table'].interactions).toBe(2);
    expect(byNode['hash table'].problems).toBe(2);
    expect(byNode['sliding window'].interactions).toBe(1);
  });

  it('sorts heaviest-reliance node first', () => {
    const reliance = calculateNodeHintReliance([
      { chain_nodes: ['array', 'sorting'], problem_id: 1 },
      { chain_nodes: ['array'], problem_id: 2 },
    ]);

    expect(reliance[0].node).toBe('array');
  });

  it('ignores interactions with no chain', () => {
    expect(calculateNodeHintReliance([{ problem_id: 1 }])).toEqual([]);
    expect(calculateNodeHintReliance()).toEqual([]);
  });
});
