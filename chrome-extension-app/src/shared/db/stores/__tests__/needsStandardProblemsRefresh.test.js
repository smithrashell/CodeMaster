/**
 * Tests for standard_problems.js's needsStandardProblemsRefresh.
 *
 * Regression coverage: a stored record can have primary_ds set and a cell
 * that still matches the bundled data, yet be missing solutions[] entirely
 * (seeded by a build from before the ground-truth reclassification landed).
 * The refresh check must catch that case too, not just "no primary_ds" or
 * "cell changed" -- otherwise getProblemChain/getProblemClassification
 * silently degrade every compound problem to a single-pair one forever,
 * since a stale record's cell already matches and nothing ever re-seeds it.
 */
jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

jest.mock('../../../utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('../../../constants/standard_problems_classified.json', () => ([
  {
    id: 1,
    title: 'Two Sum',
    slug: 'two-sum',
    difficulty: 'Easy',
    primary_ds: 'hash table',
    primary_technique: 'none',
    cell: 'hash table::none',
    solutions: [{ rank: 1, ds: ['hash table'], techniques: [] }],
  },
  {
    id: 2,
    title: 'Valid Anagram',
    slug: 'valid-anagram',
    difficulty: 'Easy',
    primary_ds: 'array',
    primary_technique: 'counting',
    cell: 'array::counting',
    solutions: [{ rank: 1, ds: ['array'], techniques: ['counting'] }],
  },
]));

import { needsStandardProblemsRefresh } from '../standard_problems.js';

describe('needsStandardProblemsRefresh', () => {
  it('returns false for empty or missing existing records', () => {
    expect(needsStandardProblemsRefresh([])).toBe(false);
    expect(needsStandardProblemsRefresh(null)).toBe(false);
    expect(needsStandardProblemsRefresh(undefined)).toBe(false);
  });

  it('returns true when a record has no primary_ds at all (unclassified)', () => {
    const existing = [{ id: 1, title: 'Two Sum' }];
    expect(needsStandardProblemsRefresh(existing)).toBe(true);
  });

  it('returns true when a record is missing solutions, even if its cell already matches bundled data', () => {
    const existing = [
      { id: 1, primary_ds: 'hash table', primary_technique: 'none', cell: 'hash table::none' },
    ];
    expect(needsStandardProblemsRefresh(existing)).toBe(true);
  });

  it('returns true when a record has an empty solutions array', () => {
    const existing = [
      { id: 1, primary_ds: 'hash table', primary_technique: 'none', cell: 'hash table::none', solutions: [] },
    ];
    expect(needsStandardProblemsRefresh(existing)).toBe(true);
  });

  it('returns true when a record has solutions but its cell no longer matches the bundled reclassification', () => {
    const existing = [
      {
        id: 2,
        primary_ds: 'array',
        primary_technique: 'sorting',
        cell: 'array::sorting', // bundled data now says array::counting
        solutions: [{ rank: 1, ds: ['array'], techniques: ['sorting'] }],
      },
    ];
    expect(needsStandardProblemsRefresh(existing)).toBe(true);
  });

  it('returns false when every record has solutions and a matching cell', () => {
    const existing = [
      {
        id: 1,
        primary_ds: 'hash table',
        primary_technique: 'none',
        cell: 'hash table::none',
        solutions: [{ rank: 1, ds: ['hash table'], techniques: [] }],
      },
      {
        id: 2,
        primary_ds: 'array',
        primary_technique: 'counting',
        cell: 'array::counting',
        solutions: [{ rank: 1, ds: ['array'], techniques: ['counting'] }],
      },
    ];
    expect(needsStandardProblemsRefresh(existing)).toBe(false);
  });

  it('ignores records whose id is not present in the bundled data (no false positive)', () => {
    const existing = [
      {
        id: 999,
        primary_ds: 'array',
        primary_technique: 'counting',
        cell: 'array::counting',
        solutions: [{ rank: 1, ds: ['array'], techniques: ['counting'] }],
      },
    ];
    expect(needsStandardProblemsRefresh(existing)).toBe(false);
  });
});
