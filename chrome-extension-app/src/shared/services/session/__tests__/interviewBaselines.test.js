/**
 * interviewBaselines — per-node pace/accuracy reference points built from the
 * learner's own NON-interview attempt history.
 *
 * The bundled classification data (standard_problems_classified.json) is real
 * here, so the chain fan-out being tested is the same one tag_mastery credits
 * through. Only the DB reads are mocked.
 */

jest.mock('../../../db/stores/attempts.js', () => ({
  getAllAttempts: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../../db/stores/sessions.js', () => ({
  getAllSessions: jest.fn().mockResolvedValue([]),
}));

import {
  MIN_BASELINE_ATTEMPTS,
  collectInterviewSessionIds,
  buildNodeBaselines,
  resolveExpectedSeconds,
  getNodeBaselines,
} from '../interviewBaselines.js';
import { getProblemChain } from '../../../constants/masteryNodes.js';
import { getAllAttempts } from '../../../db/stores/attempts.js';
import { getAllSessions } from '../../../db/stores/sessions.js';

// Two Sum (1) is hash table::none — chain ["hash table"], a single node.
// Add Two Numbers (2) is linked list::[simulation, math], a real compound
// chain, which is what makes fan-out and max-of-chain testable on real data.
const TWO_SUM = 1;
const ADD_TWO_NUMBERS = 2;

const attempt = (leetcodeId, { seconds, success = true, sessionId = 'std' } = {}) => ({
  leetcode_id: leetcodeId,
  session_id: sessionId,
  time_spent: seconds,
  success,
});

describe('collectInterviewSessionIds', () => {
  it('collects only sessions that ran under an interview mode', () => {
    const ids = collectInterviewSessionIds([
      { id: 'a', session_type: 'standard' },
      { id: 'b', session_type: 'interview-like' },
      { id: 'c', session_type: 'full-interview' },
      { id: 'd' },
    ]);

    expect([...ids].sort()).toEqual(['b', 'c']);
  });

  it('treats sessions with no session_type as standard, not as unknown', () => {
    // History predating interview modes carries no session_type at all.
    // Excluding it would leave almost every node below MIN_BASELINE_ATTEMPTS.
    expect(collectInterviewSessionIds([{ id: 'legacy' }]).size).toBe(0);
  });

  it('handles an empty list', () => {
    expect(collectInterviewSessionIds().size).toBe(0);
  });
});

describe('buildNodeBaselines', () => {
  it('averages seconds per node across non-interview attempts', () => {
    const baselines = buildNodeBaselines([
      attempt(TWO_SUM, { seconds: 100 }),
      attempt(TWO_SUM, { seconds: 200 }),
    ]);

    expect(baselines.get('hash table').avgSeconds).toBe(150);
    expect(baselines.get('hash table').attempts).toBe(2);
  });

  it('credits every node in the solution chain, not just the primary pair', () => {
    const chain = getProblemChain({ leetcode_id: ADD_TWO_NUMBERS });
    const baselines = buildNodeBaselines([attempt(ADD_TWO_NUMBERS, { seconds: 300 })]);

    // Whatever the bundled chain says, each of its nodes gets the attempt.
    [...chain.ds, ...chain.techniques].forEach((nodeId) => {
      expect(baselines.get(nodeId).attempts).toBe(1);
      expect(baselines.get(nodeId).avgSeconds).toBe(300);
    });
    expect(chain.ds.length + chain.techniques.length).toBeGreaterThan(1);
  });

  it('excludes interview attempts, so the baseline stays a NON-interview reference', () => {
    const baselines = buildNodeBaselines(
      [
        attempt(TWO_SUM, { seconds: 100, sessionId: 'std' }),
        attempt(TWO_SUM, { seconds: 900, sessionId: 'interview' }),
      ],
      new Set(['interview'])
    );

    expect(baselines.get('hash table').attempts).toBe(1);
    expect(baselines.get('hash table').avgSeconds).toBe(100);
  });

  it('skips attempts with no recorded time rather than counting them as instant', () => {
    const baselines = buildNodeBaselines([
      attempt(TWO_SUM, { seconds: 0 }),
      attempt(TWO_SUM, { seconds: undefined }),
      attempt(TWO_SUM, { seconds: 120 }),
    ]);

    expect(baselines.get('hash table').attempts).toBe(1);
    expect(baselines.get('hash table').avgSeconds).toBe(120);
  });

  it('skips problems that resolve to no classification at all', () => {
    expect(buildNodeBaselines([attempt(99999999, { seconds: 100 })]).size).toBe(0);
  });

  it('tracks success rate alongside timing', () => {
    const baselines = buildNodeBaselines([
      attempt(TWO_SUM, { seconds: 100, success: true }),
      attempt(TWO_SUM, { seconds: 100, success: false }),
      attempt(TWO_SUM, { seconds: 100, success: true }),
    ]);

    expect(baselines.get('hash table').successRate).toBeCloseTo(2 / 3);
  });

  it('returns an empty map for no attempts', () => {
    expect(buildNodeBaselines().size).toBe(0);
  });
});

describe('resolveExpectedSeconds', () => {
  const baselineFor = (entries) =>
    new Map(entries.map(([node, avgSeconds, attempts = MIN_BASELINE_ATTEMPTS]) =>
      [node, { attempts, avgSeconds }]));

  it('returns null until a node clears the minimum sample', () => {
    const thin = baselineFor([['hash table', 200, MIN_BASELINE_ATTEMPTS - 1]]);
    expect(resolveExpectedSeconds({ leetcode_id: TWO_SUM }, thin)).toBeNull();

    const enough = baselineFor([['hash table', 200, MIN_BASELINE_ATTEMPTS]]);
    expect(resolveExpectedSeconds({ leetcode_id: TWO_SUM }, enough)).toBe(200);
  });

  it('takes the MAX across a compound chain, never the mean', () => {
    const chain = getProblemChain({ leetcode_id: ADD_TWO_NUMBERS });
    const nodes = [...chain.ds, ...chain.techniques];
    // Give the chain a wide spread: one slow node, the rest fast.
    const baselines = baselineFor(nodes.map((nodeId, i) => [nodeId, i === 0 ? 600 : 60]));

    // The mean would understate this compound problem and report every solve
    // of it as "slower than baseline".
    expect(resolveExpectedSeconds({ leetcode_id: ADD_TWO_NUMBERS }, baselines)).toBe(600);
  });

  it('uses whichever chain nodes DO have history when others do not', () => {
    const chain = getProblemChain({ leetcode_id: ADD_TWO_NUMBERS });
    const nodes = [...chain.ds, ...chain.techniques];
    const baselines = baselineFor([[nodes[0], 420]]);

    expect(resolveExpectedSeconds({ leetcode_id: ADD_TWO_NUMBERS }, baselines)).toBe(420);
  });

  it('returns null for an unclassified problem', () => {
    expect(resolveExpectedSeconds({ leetcode_id: 99999999 }, new Map())).toBeNull();
  });
});

describe('getNodeBaselines', () => {
  it('joins attempts to sessions and excludes the interview ones', async () => {
    getAllSessions.mockResolvedValue([
      { id: 'std', session_type: 'standard' },
      { id: 'iv', session_type: 'full-interview' },
    ]);
    getAllAttempts.mockResolvedValue([
      attempt(TWO_SUM, { seconds: 120, sessionId: 'std' }),
      attempt(TWO_SUM, { seconds: 999, sessionId: 'iv' }),
    ]);

    const baselines = await getNodeBaselines();

    expect(baselines.get('hash table').attempts).toBe(1);
    expect(baselines.get('hash table').avgSeconds).toBe(120);
  });
});
