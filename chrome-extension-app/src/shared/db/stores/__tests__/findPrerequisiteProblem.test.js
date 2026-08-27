/**
 * findPrerequisiteProblem — scaffold ranking.
 *
 * Runs against the REAL bundled classification data (problemRelatedness.js /
 * masteryNodes.js are pure lookups over standard_problems_classified.json), so
 * these assert the behaviour a learner actually gets, not a fixture's.
 */

// --- Mocks (must be declared before any imports) ---

jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

jest.mock('../node_relationships.js', () => ({
  getUserRecentAttempts: jest.fn().mockResolvedValue([]),
  getAllNodeRelationshipStrengths: jest.fn().mockResolvedValue(new Map()),
}));

jest.mock('../excludedProblems.js', () => ({
  getExcludedIds: jest.fn().mockResolvedValue(new Set()),
}));

jest.mock('../tag_mastery.js', () => ({
  getAllTagMastery: jest.fn().mockResolvedValue([]),
  getTagMastery: jest.fn().mockResolvedValue([]),
}));

jest.mock('../problems.js', () => ({
  getProblemsWithHighFailures: jest.fn().mockResolvedValue([]),
}));

jest.mock('../sessions.js', () => ({
  getSessionPerformance: jest.fn().mockResolvedValue(null),
}));

// Returns the id back as a minimal "full problem" so the assertions can read it.
jest.mock('../standard_problems.js', () => ({
  fetchProblemById: jest.fn((id) => Promise.resolve({ id, leetcode_id: id })),
}));

// --- Imports ---

import { findPrerequisiteProblem } from '../relatedProblemSelection.js';
import { getExcludedIds } from '../excludedProblems.js';
import { getChainNodeSet } from '../../../constants/problemRelatedness.js';
import { getProblemMetadata, getProblemChain, getProblemClassification } from '../../../constants/masteryNodes.js';

// Real ids, verified against the bundled data.
const THREE_SUM = 15;          // Medium, [array, sorting, two pointers]
const TRAPPING_RAIN_WATER = 42; // Hard,   [array, two pointers]

const chainOf = (id) => [...getChainNodeSet({ id })];
const isProperSubsetOfSkipped = (id, skippedId) => {
  const skipped = getChainNodeSet({ id: skippedId });
  const chain = getChainNodeSet({ id });
  return chain.size > 0 && chain.size < skipped.size && [...chain].every((n) => skipped.has(n));
};

beforeEach(() => {
  jest.clearAllMocks();
  getExcludedIds.mockResolvedValue(new Set());
});

describe('findPrerequisiteProblem — scaffold ranking', () => {
  it('returns a problem that drops a concept rather than one with an identical chain', async () => {
    const result = await findPrerequisiteProblem(THREE_SUM);

    expect(result).not.toBeNull();
    // The old overlap-maximising score returned Assign Cookies here, whose
    // chain is identical to 3Sum's -- a synonym, not a step down.
    expect(chainOf(result.id).length).toBeLessThan(chainOf(THREE_SUM).length);
    expect(isProperSubsetOfSkipped(result.id, THREE_SUM)).toBe(true);
  });

  it('takes the smallest real step down, not the largest', async () => {
    const result = await findPrerequisiteProblem(THREE_SUM);

    // 3Sum chains 3 nodes. Dropping to 2 keeps the core technique; dropping
    // all the way to [array] would technically be a subset but is no longer a
    // prerequisite for 3Sum.
    expect(chainOf(result.id)).toHaveLength(chainOf(THREE_SUM).length - 1);
  });

  it('prefers a strictly easier problem when the step down is otherwise equal', async () => {
    const result = await findPrerequisiteProblem(THREE_SUM);
    const skippedDifficulty = getProblemMetadata({ id: THREE_SUM })?.difficulty;
    const resultDifficulty = getProblemMetadata({ id: result.id })?.difficulty;

    expect(skippedDifficulty).toBe('Medium');
    expect(resultDifficulty).toBe('Easy');
  });

  it('does not hand back another Hard problem when a Hard one was skipped', async () => {
    const result = await findPrerequisiteProblem(TRAPPING_RAIN_WATER);

    expect(result).not.toBeNull();
    // The flat +0.2 bonus used to leave Easy and Medium tied for a Hard skip,
    // and `<=` let Hard through entirely.
    expect(getProblemMetadata({ id: result.id })?.difficulty).not.toBe('Hard');
  });

  it('keeps the technique axis when the skipped chain is already minimal', async () => {
    // Trapping Rain Water is [array, two pointers]. Its only proper subsets
    // are single nodes, and [array] alone is not an easier two-pointer
    // problem. The scaffold here has to be a same-chain, easier one.
    const result = await findPrerequisiteProblem(TRAPPING_RAIN_WATER);
    const techniques = getProblemChain({ id: result.id })?.techniques ?? [];

    expect(techniques.length).toBeGreaterThan(0);
    expect(chainOf(result.id)).toEqual(expect.arrayContaining(['two pointers']));
  });

  it('is deterministic across repeated calls', async () => {
    const first = await findPrerequisiteProblem(THREE_SUM);
    const second = await findPrerequisiteProblem(THREE_SUM);

    // 1,591 candidates used to tie on score, so the winner fell out of node
    // index iteration order rather than the ranking.
    expect(first.id).toBe(second.id);
  });

  it('never returns a problem already in the session', async () => {
    const unconstrained = await findPrerequisiteProblem(THREE_SUM);
    const constrained = await findPrerequisiteProblem(THREE_SUM, [unconstrained.id]);

    expect(constrained.id).not.toBe(unconstrained.id);
  });

  it('never returns a problem that is excluded or backing off', async () => {
    const unconstrained = await findPrerequisiteProblem(THREE_SUM);
    getExcludedIds.mockResolvedValue(new Set([unconstrained.id]));

    const constrained = await findPrerequisiteProblem(THREE_SUM);

    expect(constrained.id).not.toBe(unconstrained.id);
  });

  it('returns null for a problem with no resolvable chain', async () => {
    expect(await findPrerequisiteProblem(99999999)).toBeNull();
    expect(await findPrerequisiteProblem(null)).toBeNull();
  });

  it('defaults to scaffold mode', async () => {
    const explicit = await findPrerequisiteProblem(THREE_SUM, [], { mode: 'scaffold' });
    const implicit = await findPrerequisiteProblem(THREE_SUM);

    expect(implicit.id).toBe(explicit.id);
  });
});

describe('findPrerequisiteProblem — restatement ranking', () => {
  it('keeps the whole chain instead of dropping a concept', async () => {
    // "Don't understand" means the concept isn't landing, not that it's out of
    // reach. Dropping a concept would change the subject rather than clarify it.
    const result = await findPrerequisiteProblem(THREE_SUM, [], { mode: 'restate' });

    expect(result).not.toBeNull();
    expect(chainOf(result.id).sort()).toEqual(chainOf(THREE_SUM).sort());
  });

  it('stays in the focus cell', async () => {
    const result = await findPrerequisiteProblem(THREE_SUM, [], { mode: 'restate' });

    expect(getProblemClassification({ id: result.id })?.cell)
      .toBe(getProblemClassification({ id: THREE_SUM })?.cell);
  });

  it('still prefers an easier problem, honouring the UI promise', async () => {
    const result = await findPrerequisiteProblem(THREE_SUM, [], { mode: 'restate' });

    expect(getProblemMetadata({ id: result.id })?.difficulty).toBe('Easy');
    expect(getProblemMetadata({ id: THREE_SUM })?.difficulty).toBe('Medium');
  });

  it('picks a different problem than scaffold mode does', async () => {
    const scaffold = await findPrerequisiteProblem(THREE_SUM, [], { mode: 'scaffold' });
    const restate = await findPrerequisiteProblem(THREE_SUM, [], { mode: 'restate' });

    expect(restate.id).not.toBe(scaffold.id);
    // The whole point: one sheds a concept, the other keeps them all.
    expect(chainOf(scaffold.id).length).toBeLessThan(chainOf(restate.id).length);
  });
});
