import { useMemo } from "react";
import StrategyService from "../../content/services/strategyService";

/**
 * useStrategy — hint ladder and node primers for the current problem.
 *
 * Both come from bundled constants (the problem's verified solution chain and
 * the node primer map), so this is pure derivation: no fetch, no loading state,
 * and no "is the data seeded yet" gate to race against. The previous version
 * blocked every hint render on an async isStrategyDataLoaded round trip to the
 * background script just to read static text.
 *
 * @param {Object} [params]
 * @param {Object} [params.problem] - Needs one of: leetcode_id, id, problem_id, slug
 * @param {string[]} [params.tags] - Raw tags off the page (fallback + primers)
 */
export const useStrategy = ({ problem = null, tags = [] } = {}) => {
  // Identity keys so memoization survives the new array/object literals callers
  // re-create every render (the old hook needed a JSON.stringify guard in an
  // effect for exactly this reason).
  const tagKey = tags.join("|");
  const problemKey =
    problem?.leetcode_id ?? problem?.id ?? problem?.problem_id ?? problem?.slug ?? null;

  const ladder = useMemo(
    () => StrategyService.getHintLadder(problem, tags),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on identity, not on the freshly-allocated problem/tags
    [problemKey, tagKey]
  );

  const primers = useMemo(
    () => StrategyService.getNodePrimers(tags),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on identity, not on the freshly-allocated tags array
    [tagKey]
  );

  return {
    ladder,
    rungs: ladder?.rungs || [],
    totalRungs: ladder?.totalRungs || 0,
    // 'chain' = this problem's verified solution; 'primer' = tag-resolved cues
    // for a problem outside the classified corpus.
    source: ladder?.source || null,
    hasLadder: !!ladder,
    primers,
    hasPrimers: primers.length > 0
  };
};

export default useStrategy;
