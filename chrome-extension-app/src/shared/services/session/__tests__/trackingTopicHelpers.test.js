/**
 * Tests for trackingTopicHelpers.js - when a tracking session has changed topic.
 */

// Classification stub keyed by leetcode_id, so the tests don't depend on the
// bundled classification data.
jest.mock('../../../constants/masteryNodes.js', () => {
  const table = {
    1: { primary_ds: 'array', primary_technique: 'hash map' },
    2: { primary_ds: 'array', primary_technique: 'two pointers' },
    3: { primary_ds: 'array', primary_technique: 'sliding window' },
    10: { primary_ds: 'tree', primary_technique: 'depth-first search' },
    11: { primary_ds: 'tree', primary_technique: 'breadth-first search' },
    20: { primary_ds: 'graph', primary_technique: 'union find' },
    21: { primary_ds: 'graph', primary_technique: 'depth-first search' },
    31: { primary_ds: 'stack', primary_technique: 'monotonic stack' },
    30: { primary_ds: 'none', primary_technique: 'none' },
  };
  return {
    getProblemClassification: jest.fn((p) => table[p?.leetcode_id] || null),
  };
});

import { shouldSplitOnTopic, TOPIC_WINDOW } from '../trackingTopicHelpers.js';

const attemptsOf = (...ids) => ids.map((leetcode_id) => ({ leetcode_id }));

describe('shouldSplitOnTopic', () => {
  it('never splits an empty session', () => {
    expect(shouldSplitOnTopic([], { leetcode_id: 10 })).toBe(false);
    expect(shouldSplitOnTopic(undefined, { leetcode_id: 10 })).toBe(false);
  });

  it('keeps a problem that shares the DS with the recent window', () => {
    // array::hash map, array::two pointers -> array::sliding window shares "array"
    expect(shouldSplitOnTopic(attemptsOf(1, 2), { leetcode_id: 3 })).toBe(false);
  });

  it('keeps a problem that shares only the technique', () => {
    // Window is tree::dfs plus an off-topic stack problem; graph::dfs shares only "depth-first search".
    expect(shouldSplitOnTopic(attemptsOf(10, 10, 31), { leetcode_id: 21 })).toBe(false);
  });

  it('does not split on a single stray problem', () => {
    // Session is all array; one tree problem arrives. Last attempt was on-topic.
    expect(shouldSplitOnTopic(attemptsOf(1, 2, 3), { leetcode_id: 10 })).toBe(false);
  });

  it('splits after two consecutive off-topic problems', () => {
    // array, array, array, then a stray tree attempt got attached (off-topic),
    // and now an unrelated graph problem arrives.
    expect(shouldSplitOnTopic(attemptsOf(1, 2, 3, 10), { leetcode_id: 20 })).toBe(true);
  });

  it('does not split when the returning problem relates to the earlier topic', () => {
    // ... stray tree attempt, then back to array: related to the window.
    expect(shouldSplitOnTopic(attemptsOf(1, 2, 3, 10), { leetcode_id: 2 })).toBe(false);
  });

  it('keeps a second problem on the new topic once the first stray is in the window', () => {
    // array x3, stray tree, then another tree problem: shares DS with the stray.
    expect(shouldSplitOnTopic(attemptsOf(1, 2, 3, 10), { leetcode_id: 11 })).toBe(false);
  });

  it('measures against only the last TOPIC_WINDOW attempts, not the whole session', () => {
    // The first array attempt has aged out of the last-3 window [10, 20, 31], so an
    // incoming array problem no longer relates to it. Against the whole session it
    // would, and the session would never split.
    expect(TOPIC_WINDOW).toBe(3);
    expect(shouldSplitOnTopic(attemptsOf(1, 10, 20, 31), { leetcode_id: 1 })).toBe(true);
    // ...but while the array attempt is still inside the window, it relates.
    expect(shouldSplitOnTopic(attemptsOf(1, 10, 20), { leetcode_id: 1 })).toBe(false);
  });

  it('never splits on unclassified problems', () => {
    expect(shouldSplitOnTopic(attemptsOf(1, 2, 3, 10), { leetcode_id: 999 })).toBe(false);
    expect(shouldSplitOnTopic(attemptsOf(1, 2, 3, 10), null)).toBe(false);
  });

  it('never splits when nothing in the window is classifiable', () => {
    expect(shouldSplitOnTopic(attemptsOf(999, 998), { leetcode_id: 20 })).toBe(false);
  });

  it('treats the "none" sentinel as no topic', () => {
    expect(shouldSplitOnTopic(attemptsOf(1, 2, 3, 10), { leetcode_id: 30 })).toBe(false);
  });
});
