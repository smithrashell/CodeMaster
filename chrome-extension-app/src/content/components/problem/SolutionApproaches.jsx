import React, { useMemo, useState } from "react";
import StrategyService from "../../services/strategyService.js";
import ChromeAPIErrorHandler from "../../../shared/services/chrome/chromeAPIErrorHandler.js";
import logger from "../../../shared/utils/logging/logger.js";
import { getInterviewModeConfig } from "./revealBudget.js";

/**
 * SolutionApproaches — a problem's verified solution chain: the optimal
 * approach and every alternative the classification recorded, each with its own
 * complexity trade-off.
 *
 * **After solving** everything here is free, immediate and unrecorded — the
 * answer is no longer an answer once you have it. That applies OUTSIDE an
 * interview only: `hasSolved` is lifetime, and interview mixes are mostly
 * mastered cells, so honouring it inside an interview would waive the
 * restriction for nearly every problem in the session.
 *
 * **Before solving** the gate is the PILL, not the section. The two halves of
 * this component leak very different amounts, and they map cleanly onto the
 * hint ladder (solutionChain.js):
 *
 *   collapsed pill  role + complexity          = rung 3 (cost)
 *   expanded detail nodes + rationale          = rungs 1, 2 and 4
 *
 * Rung 3 is the one the ladder itself calls the most useful place to stop — it
 * says "your nested loop isn't it" without saying what is — so the collapsed
 * grid is shown for free and knowing how many approaches exist costs nothing.
 * Opening a pill hands over the structure, the technique AND the rationale at
 * once, so THAT spends from the problem's shared reveal budget
 * (revealBudget.js) and records a hint interaction at full ladder depth.
 * Per-approach, so re-opening one you already paid for is free.
 *
 * An earlier version put a separate "Reveal approaches" button in front of the
 * whole section. That was redundant — the details were already behind a click
 * — and it gated the wrong thing, hiding the cheap complexity cue behind the
 * same door as the full spoiler.
 *
 * Gating is what lets any of this be offered pre-solve. Hint use is
 * deliberately never scored against mastery, so withholding the chain from
 * someone who is stuck buys nothing: they grind blind or leave. The mode that
 * is explicitly a test of what transferred is where seeing the answer should
 * cost something — full-interview allows no reveals, so the section is absent
 * for the whole session there. The hint ladder
 * (FloatingHintButton) exposes the same chain progressively under the same
 * rules; this is the whole-comparison view, including the alternatives the
 * ladder never reaches.
 *
 * Deliberately built on TagStrategyGrid's classes (tag-strategy-simple-grid /
 * tag-strategy-button / tag-strategy-hint) rather than its own styling: the two
 * sit next to each other in the same sidebar and behave identically — a grid of
 * pills where the selected one becomes a tab joined to the panel below it. The
 * only addition is stacking the complexity under the role inside the pill, so
 * the trade-off between approaches is readable without opening anything.
 */

const ApproachPill = ({ approach, isOptimal, isSelected, onSelect, isLocked, costsAHint }) => {
  const cost = [approach.time, approach.space].filter(Boolean).join(" · ");

  const title = isLocked
    ? "Reveal limit reached"
    : isSelected
      ? "Hide this approach"
      : costsAHint
        ? "Show this approach — counts as a hint"
        : "Show this approach";

  return (
    <button
      type="button"
      className={`tag-strategy-button solution-approach-button ${
        isSelected ? "tag-strategy-button-expanded tag-strategy-no-hover" : ""
      } ${isLocked ? "tag-strategy-disabled" : ""}`}
      onClick={onSelect}
      aria-expanded={isSelected}
      disabled={isLocked}
      title={title}
      style={
        isLocked
          ? { opacity: 0.6, cursor: "not-allowed", backgroundColor: "var(--cm-disabled-bg, #f5f5f5)", color: "var(--cm-disabled-text, #999)" }
          : {}
      }
    >
      <span className="solution-approach-role">
        {isOptimal ? "Optimal" : "Alternative"}
      </span>
      {cost && <span className="solution-approach-cost">{cost}</span>}
    </button>
  );
};

const ApproachDetail = ({ approach, isOptimal }) => {
  const nodes = [...(approach.ds || []), ...(approach.techniques || [])];

  return (
    <div className="tag-strategy-hint expanded">
      <div className="tag-strategy-hint-content">
        <div className="tag-strategy-hint-header">
          <span className="tag-strategy-hint-title">
            {isOptimal ? "Optimal approach" : "Alternative approach"}
          </span>
        </div>

        {nodes.length > 0 && (
          <div className="solution-approach-nodes">
            {nodes.map((node) => (
              <span key={node} className="tag-strategy-hint-pattern">
                {node}
              </span>
            ))}
          </div>
        )}

        {approach.rationale && (
          <div className="tag-strategy-hint-body">{approach.rationale}</div>
        )}
      </div>
    </div>
  );
};

// The sidebar grid is two columns, so the detail panel renders after the last
// pill in the selected pill's row — same placement rule as TagStrategyGrid.
const getRowIndex = (index) => Math.floor(index / 2);

/**
 * Records opening one approach's detail before solving, as a hint interaction.
 *
 * Recorded, deliberately not scored — same rule the ladder rungs follow. It
 * carries `rung_level: rungTotal` because the detail panel contains the
 * approach's nodes AND its rationale, i.e. rungs 1, 2 and 4 at once: the
 * deepest the ladder goes. That is what makes it register correctly in
 * `calculateCellHintReliance`'s depth signal rather than looking like a cheap
 * nudge. The collapsed pill is not recorded, because it only shows complexity
 * (rung 3) — see this file's header.
 */
const trackApproachReveal = async (problemId, rungTotal, isOptimal) => {
  if (!problemId) return;

  try {
    await ChromeAPIErrorHandler.sendMessageWithRetry({
      type: "saveHintInteraction",
      interactionData: {
        problem_id: problemId,
        hint_type: "solution_approaches",
        hint_id: isOptimal ? "approach-optimal" : "approach-alternative",
        content: `Revealed the ${isOptimal ? "optimal" : "alternative"} approach before solving`,
        action: "reveal",
        rung_level: rungTotal,
        rung_total: rungTotal,
        ladder_source: "chain",
        session_context: { componentType: "SolutionApproaches", isOptimal }
      }
    });
  } catch (error) {
    logger.warn("Failed to track solution approach reveal:", error);
  }
};

function SolutionApproaches({
  problemId,
  hasSolved = false,
  className = "",
  interviewConfig = null,
  sessionType = null,
  strategiesUsed = 0,
  onStrategyUsed = null
}) {
  const [selectedIndex, setSelectedIndex] = useState(null);
  // Which approaches have had their detail opened before solving. Per-approach
  // rather than a single flag so re-opening one you already paid for is free.
  const [revealedIndices, setRevealedIndices] = useState(() => new Set());

  const approaches = useMemo(() => {
    if (!problemId) return [];
    const comparison = StrategyService.getSolutionComparison({ leetcode_id: problemId });
    if (!comparison) return [];
    return [comparison.optimal, ...comparison.alternatives];
  }, [problemId]);

  // Only needed to record how deep the reveal went; the ladder itself is shown
  // by FloatingHintButton, not here.
  const rungTotal = useMemo(
    () => StrategyService.getHintLadder({ leetcode_id: problemId })?.totalRungs ?? 0,
    [problemId]
  );

  const { isInterviewMode, primersAvailable, canExpandMore } = getInterviewModeConfig(
    sessionType, interviewConfig, strategiesUsed
  );

  // "Already solved, so this is free" holds only OUTSIDE an interview. hasSolved
  // is lifetime (getProblemAttemptStats), and interview mixes are 60% mastered
  // cells, so inside an interview it is true for most problems — which would
  // hand interview-like unlimited free reveals despite its budget of 2.
  const revealsAreFree = hasSolved && !isInterviewMode;

  if (approaches.length === 0) return null;

  // full-interview allows no reveals at all, so the section is absent there.
  //
  // A prior solve does NOT lift this, though it used to (`!hasSolved &&
  // !primersAvailable`). hasSolved comes from getProblemAttemptStats, which is
  // LIFETIME — and full-interview draws 60% of its problems from mastered
  // cells, i.e. problems the learner has solved before. So "solved ever" was
  // true for most of the session and handed over the whole chain, unlocked and
  // free, in the one mode that permits no reveals.
  //
  // Nothing is lost by ignoring it: the restriction is scoped to the session,
  // not the problem. SessionService clears currentInterviewMode back to
  // 'standard' on completion, so reviewing these approaches afterwards works
  // normally. Within the interview, being re-tested on something you solved
  // three weeks ago is the point — the answer is still an answer.
  if (!primersAvailable) return null;

  const selectAt = (index) => {
    if (selectedIndex === index) {
      setSelectedIndex(null);
      return;
    }

    setSelectedIndex(index);

    // Solving earns every detail outright; nothing is spent or recorded.
    if (revealsAreFree || revealedIndices.has(index)) return;

    setRevealedIndices((prev) => new Set(prev).add(index));
    if (onStrategyUsed) onStrategyUsed();
    trackApproachReveal(problemId, rungTotal, index === 0);
  };

  const selectedRowIndex = selectedIndex === null ? -1 : getRowIndex(selectedIndex);

  return (
    <div className={`problem-sidebar-section tag-strategy-container ${className}`}>
      <div className="problem-sidebar-section-header">
        <span className="problem-sidebar-section-title">
          Solution approaches ({approaches.length})
        </span>
      </div>

      <div className="tag-strategy-simple-grid">
        {approaches.map((approach, index) => {
          const isLastInRow = index % 2 === 1 || index === approaches.length - 1;
          const showDetailAfterThisRow =
            isLastInRow && selectedRowIndex === getRowIndex(index);

          return (
            <React.Fragment key={index}>
              <ApproachPill
                approach={approach}
                isOptimal={index === 0}
                isSelected={selectedIndex === index}
                onSelect={() => selectAt(index)}
                // Locked only when opening this one would need a reveal you no
                // longer have. Anything already opened stays openable.
                isLocked={!revealsAreFree && !revealedIndices.has(index) && !canExpandMore}
                costsAHint={!revealsAreFree && !revealedIndices.has(index)}
              />

              {showDetailAfterThisRow && (
                <ApproachDetail
                  approach={approaches[selectedIndex]}
                  isOptimal={selectedIndex === 0}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

export default SolutionApproaches;
