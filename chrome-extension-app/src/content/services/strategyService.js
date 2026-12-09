import {
  getHintLadder,
  getNodePrimers,
  getSolutionComparison
} from "../../shared/constants/solutionChain.js";
import { getStrategyForNode } from "../../shared/constants/nodePrimers.js";
import logger from "../../shared/utils/logging/logger.js";

/**
 * StrategyService — content-side facade over the hint content.
 *
 * Every rung a learner sees is a field a human already wrote about that exact
 * problem, read off its verified solution chain
 * (standard_problems_classified.json -> solutions[0]) via solutionChain.js.
 * The previous implementation instead stitched hints out of per-TAG text and a
 * cross-tag `strategies[].when` table, which had a real tip for 58 of the 204
 * live cells, filler for 22, and nothing for 110.
 *
 * Both sources are bundled constants, so this is all synchronous: no Chrome
 * messaging round trips, no IndexedDB read, no load gate to race against.
 * (See CLAUDE.md "Chrome Extension Performance" -- the old path spent three
 * message round trips per problem to fetch static text.)
 */
export class StrategyService {
  /**
   * The escalating hint ladder for a problem: structure -> technique -> cost
   * -> approach, with rungs collapsed and renumbered where the data is absent.
   * Falls back to tag-resolved node cues when the problem isn't classified.
   * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
   * @param {string[]} [tags] - Raw tags off the page, used only for the fallback
   * @returns {{source: 'chain'|'primer', rungs: Array<Object>, totalRungs: number}|null}
   */
  static getHintLadder(problem, tags = []) {
    try {
      return getHintLadder(problem, tags);
    } catch (error) {
      logger.error("❌ Error building hint ladder:", error);
      return null;
    }
  }

  /**
   * Node-level primer content for a set of tags -- the pre-problem view.
   * Never includes the problem's own chain: showing which nodes the answer
   * uses before the learner starts is the answer.
   * @param {string[]} tags
   * @returns {Array<Object>}
   */
  static getNodePrimers(tags = []) {
    try {
      return getNodePrimers(tags);
    } catch (error) {
      logger.error("❌ Error getting node primers:", error);
      return [];
    }
  }

  /**
   * Optimal solution plus alternatives -- the post-solve view.
   * @param {Object} problem - Needs one of: leetcode_id, id, problem_id, slug
   * @returns {{problem, optimal, alternatives}|null}
   */
  static getSolutionComparison(problem) {
    try {
      return getSolutionComparison(problem);
    } catch (error) {
      logger.error("❌ Error getting solution comparison:", error);
      return null;
    }
  }

  /**
   * Primer content for a single node id (or any tag string).
   * @param {string} nodeId
   * @returns {Object|null}
   */
  static getStrategyForNode(nodeId) {
    return getStrategyForNode(nodeId);
  }
}

export default StrategyService;
