import React, { useMemo, useState } from "react";
import StrategyService from "../../services/strategyService.js";

/**
 * SolutionApproaches — the post-solve view of a problem's verified solution
 * chain: the optimal approach and every alternative the classification
 * recorded, each with its own complexity trade-off.
 *
 * Only rendered after a successful attempt, which is what makes it safe to show
 * in full — this is the one surface where spoiling the answer is the point.
 *
 * Deliberately built on TagStrategyGrid's classes (tag-strategy-simple-grid /
 * tag-strategy-button / tag-strategy-hint) rather than its own styling: the two
 * sit next to each other in the same sidebar and behave identically — a grid of
 * pills where the selected one becomes a tab joined to the panel below it. The
 * only addition is stacking the complexity under the role inside the pill, so
 * the trade-off between approaches is readable without opening anything.
 */

const ApproachPill = ({ approach, isOptimal, isSelected, onSelect }) => {
  const cost = [approach.time, approach.space].filter(Boolean).join(" · ");

  return (
    <button
      type="button"
      className={`tag-strategy-button solution-approach-button ${
        isSelected ? "tag-strategy-button-expanded tag-strategy-no-hover" : ""
      }`}
      onClick={onSelect}
      aria-expanded={isSelected}
      title={isSelected ? "Hide this approach" : "Show this approach"}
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

function SolutionApproaches({ problemId, hasSolved = false, className = "" }) {
  const [selectedIndex, setSelectedIndex] = useState(null);

  const approaches = useMemo(() => {
    if (!problemId) return [];
    const comparison = StrategyService.getSolutionComparison({ leetcode_id: problemId });
    if (!comparison) return [];
    return [comparison.optimal, ...comparison.alternatives];
  }, [problemId]);

  if (!hasSolved || approaches.length === 0) {
    return null;
  }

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
                onSelect={() =>
                  setSelectedIndex(selectedIndex === index ? null : index)
                }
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
