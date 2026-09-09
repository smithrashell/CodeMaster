import logger from "../../../shared/utils/logging/logger.js";
import React, { useState, useCallback } from "react";
import { useStrategy } from "../../../shared/hooks/useStrategy";
import ChromeAPIErrorHandler from "../../../shared/services/chrome/chromeAPIErrorHandler.js";
import { getInterviewModeConfig } from "./revealBudget.js";

/**
 * Node primer shown before the problem is attempted. Deliberately node-level:
 * this surface must never touch the problem's own solution chain, because
 * showing which nodes the answer uses before the learner starts IS the answer.
 *
 * The recognition cue leads, ahead of the how-to strategy, because recognizing
 * that a problem is hash-table-shaped is the association the cell system exists
 * to build. It sits behind a toggle rather than always-on only because stacking
 * both texts blew the card up — collapsed, it costs one click.
 */
const StrategyHintContent = ({ strategy }) => {
  const [showTrigger, setShowTrigger] = useState(false);

  if (!strategy) {
    return (
      <div className="tag-strategy-hint expanded">
        <div className="tag-strategy-hint-content">
          <div className="tag-strategy-hint-empty">
            No strategy information available for this tag
          </div>
        </div>
      </div>
    );
  }

  return (
    <div id="tour-strategy-dropdown" className="tag-strategy-hint expanded">
      <div className="tag-strategy-hint-content">
        <div className="tag-strategy-hint-header">
          <span className="tag-strategy-hint-title">
            {strategy.node.charAt(0).toUpperCase() + strategy.node.slice(1)}{" "}
            Strategy
          </span>
        </div>

        {strategy.trigger && (
          <>
            <button
              type="button"
              className="tag-strategy-hint-trigger-toggle"
              onClick={() => setShowTrigger(!showTrigger)}
              aria-expanded={showTrigger}
              title={showTrigger ? "Hide when to reach for this" : "Show when to reach for this"}
            >
              <span>Reach for it when</span>
              <span aria-hidden="true">{showTrigger ? "▲" : "▼"}</span>
            </button>
            {showTrigger && (
              <div className="tag-strategy-hint-trigger">{strategy.trigger}</div>
            )}
          </>
        )}

        {strategy.strategy && (
          <div className="tag-strategy-hint-body">{strategy.strategy}</div>
        )}
      </div>
    </div>
  );
};

const TagButton = ({
  tag,
  isExpanded,
  primersAvailable,
  primersEncouraged,
  sessionType,
  onTagClick,
  canExpandMore
}) => {
  // Disable if primers not available, OR if limit reached and not already expanded
  const isDisabled = !primersAvailable || (!canExpandMore && !isExpanded);
  const isLimitReached = primersAvailable && !canExpandMore && !isExpanded;

  return (
    <button
      className={`tag-strategy-button ${
        isExpanded
          ? "tag-strategy-button-expanded tag-strategy-no-hover"
          : ""
      } ${isDisabled ? "tag-strategy-disabled" : ""}`}
      onClick={() => onTagClick(tag)}
      type="button"
      aria-expanded={isExpanded}
      aria-label={!primersAvailable
        ? `${tag} - primers disabled in interview mode`
        : isLimitReached
          ? `${tag} - primer limit reached`
          : `Toggle primer for ${tag}`}
      disabled={isDisabled}
      title={!primersAvailable
        ? `Primers are not available in ${sessionType} mode`
        : isLimitReached
          ? "Primer limit reached"
          : `Click to view the ${tag} primer`}
      style={{
        ...(isExpanded
          ? {
              backgroundColor: "var(--cm-dropdown-bg)",
              color: "var(--cm-text)",
              borderRadius: "10px 10px 0px 0px",
              margin: "0px",
              border: "none",
            }
          : {}),
        ...(isDisabled
          ? {
              opacity: 0.6,
              cursor: "not-allowed",
              backgroundColor: "var(--cm-disabled-bg, #f5f5f5)",
              color: "var(--cm-disabled-text, #999)"
            }
          : {})
      }}
    >
      {tag.charAt(0).toUpperCase() + tag.slice(1)}
      {!primersAvailable && !primersEncouraged && (
        <span style={{ marginLeft: "4px", fontSize: "10px" }}>🚫</span>
      )}
    </button>
  );
};

const TagSectionHeader = ({ strategiesCount, isInterviewMode, primersAvailable, strategiesRemaining, maxStrategies }) => (
  <div className="problem-sidebar-section-header">
    <span className="problem-sidebar-section-title">
      Concepts{" "}
      {strategiesCount > 0 &&
        `(${strategiesCount} primer${strategiesCount === 1 ? "" : "s"})`}
      {isInterviewMode && !primersAvailable && (
        <span
          className="interview-constraint-indicator"
          style={{
            fontSize: "10px",
            color: "var(--cm-error, #f44336)",
            marginLeft: "5px",
            fontWeight: "normal"
          }}
        >
          • Strategies disabled in interview mode
        </span>
      )}
      {isInterviewMode && primersAvailable && maxStrategies !== null && (
        <span
          className="interview-constraint-indicator"
          style={{
            fontSize: "10px",
            color: strategiesRemaining === 0 ? "var(--cm-error, #f44336)" : "var(--cm-warning, #f59e0b)",
            marginLeft: "5px",
            fontWeight: "normal"
          }}
        >
          • {strategiesRemaining === 0 ? "Strategy limit reached" : `${strategiesRemaining} strateg${strategiesRemaining === 1 ? 'y' : 'ies'} remaining`}
        </span>
      )}
    </span>
  </div>
);

/**
 * Resolves the page's raw LeetCode tags to the DS/technique NODES that have
 * primer content, and returns only those.
 *
 * The grid used to render every raw tag, so any tag outside the node
 * vocabulary ("Ordered Set", "Number Theory", and friends) rendered a button
 * that opened onto "No strategy information available for this tag" — a dead
 * end presented as an option. Node ids are the same normalized lowercase
 * strings LeetCode tags use (see nodePrimers.js), so the mapping is a lookup,
 * not a translation.
 *
 * Deliberately still driven by the page's tags rather than the problem's own
 * solution chain: this surface renders BEFORE the learner attempts anything,
 * and the chain's DS/technique pair is literally rungs 1 and 2 of the hint
 * ladder. Showing it here would hand over the answer for free — see this
 * file's header and StrategyService.getNodePrimers.
 */
const useStrategyLoader = (problemTags) => {
  // Primers come from bundled constants, so there is nothing to wait on.
  const { primers } = useStrategy({ tags: problemTags });
  const strategies = primers.reduce((acc, primer) => {
    if (primer && primer.node) {
      acc[primer.node] = primer;
    }
    return acc;
  }, {});

  // Preserve the page's tag order for the nodes that did resolve, deduped —
  // two raw tags can normalize onto the same node.
  const seen = new Set();
  const nodes = (problemTags || []).reduce((acc, tag) => {
    const nodeId = String(tag).toLowerCase().trim();
    if (strategies[nodeId] && !seen.has(nodeId)) {
      seen.add(nodeId);
      acc.push(nodeId);
    }
    return acc;
  }, []);

  return { strategies, nodes };
};

const useScrollManagement = () => {
  const ensureProblemCardVisibility = useCallback((problemCardRect, buttonRect, scrollTop, sidebarContent, safeMargin) => {
    if (buttonRect.top < problemCardRect.bottom + safeMargin) {
      sidebarContent.scrollTo({ top: Math.max(0, problemCardRect.height + scrollTop + safeMargin), behavior: "smooth" });
      return true;
    }
    return false;
  }, []);

  const handleExpandedContainerScrolling = useCallback((expandedButton, actionButtons, hintRect) => {
    const container = expandedButton.closest(".tag-strategy-container");
    if (!container || !actionButtons) return false;
    const wouldOverflow = container.getBoundingClientRect().bottom + hintRect.height > actionButtons.getBoundingClientRect().top - 20;
    container.scrollIntoView({ behavior: "smooth", block: wouldOverflow ? "center" : "start", inline: "nearest" });
    return true;
  }, []);

  const handleFallbackScrolling = useCallback(({ buttonRect, sidebarRect, hintRect, scrollTop, sidebarContent, safeMargin }) => {
    const relPos = buttonRect.top - sidebarRect.top;
    const contentHeight = hintRect.height;
    if (relPos < 80 || relPos + contentHeight > sidebarRect.height - safeMargin) {
      const idealPos = Math.min(80, sidebarRect.height - contentHeight - safeMargin);
      sidebarContent.scrollTo({ top: Math.max(0, relPos + scrollTop - idealPos), behavior: "smooth" });
    }
  }, []);

  return {
    ensureProblemCardVisibility,
    handleExpandedContainerScrolling,
    handleFallbackScrolling
  };
};

const createScrollingHandler = (scrollManagement) => () => {
  setTimeout(() => {
    const hint = document.querySelector(".tag-strategy-hint");
    const sidebar = document.querySelector(".cm-sidenav.problem-sidebar-view .cm-sidenav__content");
    const btn = document.querySelector(".tag-strategy-button-expanded");
    const problemCard = document.querySelector(".problem-sidebar-card");
    const actionBtns = document.querySelector(".problem-sidebar-actions");
    if (!hint || !sidebar || !btn) return;
    hint.classList.add("expanded");
    setTimeout(() => {
      const btnRect = btn.getBoundingClientRect();
      const sidebarRect = sidebar.getBoundingClientRect();
      const hintRect = hint.getBoundingClientRect();
      const pcRect = problemCard ? problemCard.getBoundingClientRect() : null;
      const { ensureProblemCardVisibility, handleExpandedContainerScrolling, handleFallbackScrolling } = scrollManagement;
      if (pcRect && ensureProblemCardVisibility(pcRect, btnRect, sidebar.scrollTop, sidebar, 20)) return;
      if (handleExpandedContainerScrolling(btn, actionBtns, hintRect)) return;
      handleFallbackScrolling({ buttonRect: btnRect, sidebarRect, hintRect, scrollTop: sidebar.scrollTop, sidebarContent: sidebar, safeMargin: 20 });
    }, 50);
  }, 100);
};

/**
 * Records a primer view.
 *
 * Keys are snake_case because that is what `saveHintInteraction` reads. They
 * used to be camelCase (`problemId`/`hintType`/`primaryTag`/`sessionContext`),
 * so every record this wrote landed as `problem_id: "unknown"`,
 * `hint_type: "general"`, `primary_node: undefined` — and because they all
 * shared the literal id "unknown", they collapsed into one bucket in the
 * `by_problem_id` index.
 */
const trackHintInteraction = async (node, problemId) => {
  const normalizedNode = node.toLowerCase().trim();
  logger.info(`🏷️ Tracking primer view: ${node}`, { problemId });

  // Validate problemId before sending
  if (!problemId) {
    logger.warn("🏷️ No problemId provided for hint interaction, skipping tracking");
    return;
  }

  try {
    await ChromeAPIErrorHandler.sendMessageWithRetry({
      type: "saveHintInteraction",
      interactionData: {
        problem_id: problemId,
        hint_type: "primer",
        primary_node: normalizedNode,
        content: `Viewed primer for ${node}`,
        action: "expand",
        session_context: {
          componentType: "TagStrategyGrid",
          expandedNode: normalizedNode
        }
      }
    });
  } catch (error) {
    logger.warn("Failed to track primer view:", error);
  }
};

const handleTagToggle = (expandedTag, normalizedTag, setExpandedTag, scrollingHandler) => {
  if (expandedTag === normalizedTag) {
    // Clean up expanded class when collapsing
    const hintElement = document.querySelector(".tag-strategy-hint");
    if (hintElement) {
      hintElement.classList.remove("expanded");
    }
    setExpandedTag(null);
  } else {
    setExpandedTag(normalizedTag);
    // Enhanced scrolling to ensure content visibility
    scrollingHandler();
  }
};

const createTagClickHandler =({ expandedTag, setExpandedTag, interviewState, problemId, scrollManagement, onStrategyUsed }) => {
  return async (tag) => {
    const normalizedTag = tag.toLowerCase().trim();
    const isExpanding = expandedTag !== normalizedTag;

    // Check interview mode constraints
    if (isExpanding && !interviewState.primersAvailable) {
      logger.info(`🚫 Tag Strategy: Primers not available in ${interviewState.sessionType} mode`);
      return; // Block expansion in interview modes that don't allow primers
    }

    // Check strategy usage limit (only for NEW expansions, not re-expanding same tag)
    if (isExpanding && !interviewState.canExpandMore) {
      logger.info(`🚫 Tag Strategy: Strategy limit reached (${interviewState.maxStrategies} max)`);
      return; // Block expansion when limit reached
    }

    logger.info(`🏷️ Tag Strategy: ${isExpanding ? 'Expanded' : 'Collapsed'} "${tag}" strategy`);

    // Track interaction and increment usage counter when expanding a NEW strategy
    if (isExpanding) {
      await trackHintInteraction(tag, problemId);
      // Increment usage counter for interview mode tracking
      if (onStrategyUsed) {
        onStrategyUsed();
      }
    }

    // Create scrolling handler with access to scroll management functions
    const scrollingHandler = createScrollingHandler(scrollManagement);

    // Toggle expansion: if same tag clicked, collapse; if different tag, expand new one
    handleTagToggle(expandedTag, normalizedTag, setExpandedTag, scrollingHandler);
  };
};

const renderNoNodesMessage = (className) => {
  return (
    <div className={`problem-sidebar-section ${className}`}>
      <div className="problem-sidebar-section-header">
        <span className="problem-sidebar-section-title">Concepts</span>
      </div>
      <span className="problem-sidebar-no-tags">No primers available for this problem</span>
    </div>
  );
};

function TagStrategyGrid({
  problemTags,
  problemId,
  className = "",
  interviewConfig = null,
  sessionType = null,
  // The reveal budget is owned by ProblemDetail and shared with
  // SolutionApproaches — see revealBudget.js. Defaults keep this component
  // usable standalone.
  strategiesUsed = 0,
  onStrategyUsed = null
}) {
  const [expandedTag, setExpandedTag] = useState(null);

  const { isInterviewMode, primersAvailable, primersEncouraged, maxStrategies, strategiesRemaining, canExpandMore } = getInterviewModeConfig(sessionType, interviewConfig, strategiesUsed);

  const { strategies, nodes } = useStrategyLoader(problemTags);
  const {
    ensureProblemCardVisibility,
    handleExpandedContainerScrolling,
    handleFallbackScrolling
  } = useScrollManagement();

  if (isInterviewMode && !primersAvailable) {
    return null;
  }

  const handleTagClick = createTagClickHandler({
    expandedTag,
    setExpandedTag,
    interviewState: { primersAvailable, sessionType, canExpandMore, maxStrategies },
    problemId,
    scrollManagement: { ensureProblemCardVisibility, handleExpandedContainerScrolling, handleFallbackScrolling },
    onStrategyUsed
  });

  const getNodeRowIndex = (nodeIndex) => Math.floor(nodeIndex / 2);

  const getExpandedNodeRowIndex = () => {
    if (!expandedTag) return -1;
    const idx = nodes.indexOf(expandedTag);
    return idx !== -1 ? getNodeRowIndex(idx) : -1;
  };

  // Covers both "the page exposed no tags" and "none of its tags are nodes we
  // have primer content for" — from the learner's side those are the same
  // state, and neither should render a grid of dead buttons.
  if (nodes.length === 0) {
    return renderNoNodesMessage(className);
  }

  const expandedRowIndex = getExpandedNodeRowIndex();

  return (
    <div id="tour-tag-strategy-section" className={`problem-sidebar-section tag-strategy-container ${className}`}>
      <TagSectionHeader
        strategiesCount={nodes.length}
        isInterviewMode={isInterviewMode}
        primersAvailable={primersAvailable}
        strategiesRemaining={strategiesRemaining}
        maxStrategies={maxStrategies}
      />

      <div className="tag-strategy-simple-grid">
        {nodes.map((node, index) => {
          const isExpanded = expandedTag === node;
          const currentRowIndex = getNodeRowIndex(index);
          const isLastInRow = index % 2 === 1 || index === nodes.length - 1;
          const showHintAfterThisRow = isLastInRow && expandedRowIndex === currentRowIndex;

          return (
            <React.Fragment key={node}>
              <TagButton
                tag={node}
                isExpanded={isExpanded}
                primersAvailable={primersAvailable}
                primersEncouraged={primersEncouraged}
                sessionType={sessionType}
                onTagClick={handleTagClick}
                canExpandMore={canExpandMore}
              />

              {/* Show expanded primer after the row containing the expanded node */}
              {showHintAfterThisRow && expandedTag && (
                <StrategyHintContent strategy={strategies[expandedTag]} />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

export default TagStrategyGrid;
