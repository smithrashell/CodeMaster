import React, { useState, useEffect, useRef } from "react";
import Portal from '../ui/Portal.jsx';

const TARGET_OFFSET = 8; // gap between the target and the popover
const VIEWPORT_MARGIN = 16; // breathing room at the viewport edge
const MIN_USABLE_SPACE = 200; // below this, a side isn't worth placing into

/**
 * Calculate optimal positioning for popover based on target and viewport.
 *
 * The popover is anchored to the edge it grows AWAY from — `top` for bottom
 * placement, `bottom` for top placement — so it sizes itself to its content
 * without this function needing to know its height in advance. The returned
 * maxHeight is the real distance to the viewport edge, so the popover only
 * scrolls once it has actually run out of screen, rather than at a fixed
 * guess. (It previously anchored by `top` in both directions, which forced
 * hardcoded height guesses of 250/300/350px just to place it.)
 */
const calculateOptimalPosition = (target, width, maxHeight) => {
  const targetRect = target.getBoundingClientRect();
  const viewport = {
    width: window.innerWidth,
    height: window.innerHeight,
  };

  // Usable space in each direction, already discounting the gap and margin.
  const spaceBelow =
    viewport.height - targetRect.bottom - TARGET_OFFSET - VIEWPORT_MARGIN;
  const spaceAbove = targetRect.top - TARGET_OFFSET - VIEWPORT_MARGIN;
  const spaceRight = viewport.width - targetRect.left;
  const spaceLeft = targetRect.right;

  // Determine optimal width based on available horizontal space
  let optimalWidth = Math.min(
    width,
    Math.max(280, spaceRight - 20, spaceLeft - 20)
  );

  // Prefer below; only flip above when below is cramped and above is roomier.
  const useBottom = spaceBelow >= MIN_USABLE_SPACE || spaceBelow >= spaceAbove;

  // Determine horizontal placement (start vs end)
  let useStart = spaceRight >= optimalWidth + 10;

  // If not enough space on the right, try left alignment
  if (!useStart && spaceLeft >= optimalWidth + 10) {
    useStart = false; // Use end positioning
  } else if (!useStart) {
    // Not enough space on either side, center it and reduce width further
    useStart = true;
    optimalWidth = Math.min(optimalWidth, viewport.width - 40);
  }

  const rawX = useStart ? targetRect.left : targetRect.right - optimalWidth;
  const x = Math.max(
    10,
    Math.min(rawX, viewport.width - optimalWidth - 10)
  );

  const anchor = useBottom
    ? { top: targetRect.bottom + TARGET_OFFSET }
    : { bottom: viewport.height - targetRect.top + TARGET_OFFSET };

  const availableHeight = Math.max(
    MIN_USABLE_SPACE,
    useBottom ? spaceBelow : spaceAbove
  );

  return {
    x,
    anchor,
    placement: `${useBottom ? "bottom" : "top"}-${useStart ? "start" : "end"}`,
    optimalWidth,
    // The caller's maxHeight is an optional upper bound, never a floor.
    availableHeight: maxHeight
      ? Math.min(maxHeight, availableHeight)
      : availableHeight,
  };
};

/**
 * Get arrow styles based on placement and width
 */
const getArrowStyles = (placement, actualWidth) => {
  const baseArrowStyle = {
    position: "absolute",
    width: 0,
    height: 0,
    border: "6px solid transparent",
  };

  const baseBorderStyle = {
    position: "absolute",
    width: 0,
    height: 0,
    border: "7px solid transparent",
  };

  if (placement.startsWith("bottom")) {
    return {
      arrow: {
        ...baseArrowStyle,
        top: -12,
        borderBottomColor: "white",
        borderTopWidth: 0,
        left: placement.endsWith("start") ? 16 : actualWidth - 28,
      },
      border: {
        ...baseBorderStyle,
        top: -14,
        borderBottomColor: "#e9ecef",
        borderTopWidth: 0,
        left: placement.endsWith("start") ? 15 : actualWidth - 30,
      },
    };
  }

  return {
    arrow: {
      ...baseArrowStyle,
      bottom: -12,
      borderTopColor: "white",
      borderBottomWidth: 0,
      left: placement.endsWith("start") ? 16 : actualWidth - 28,
    },
    border: {
      ...baseBorderStyle,
      bottom: -14,
      borderTopColor: "#e9ecef",
      borderBottomWidth: 0,
      left: placement.endsWith("start") ? 15 : actualWidth - 30,
    },
  };
};

/**
 * Get popover container styles with theme-aware scrollbar
 */
const getPopoverStyles = (position, actualWidth, maxHeight, colors = {}) => ({
  position: "fixed",
  left: position.x,
  // `top` for bottom placement, `bottom` for top placement — see
  // calculateOptimalPosition. Height stays unset so the box fits its content.
  ...position.anchor,
  width: actualWidth,
  maxHeight: maxHeight,
  backgroundColor: colors.expandedBg || "white",
  border: `1px solid ${colors.borderColor || "#e9ecef"}`,
  borderRadius: "8px",
  boxShadow: "0 4px 12px rgba(0, 0, 0, 0.15)",
  zIndex: 1000,
  overflowY: "auto",
  animation: "popoverFadeIn 0.15s ease-out",
  // Custom scrollbar styling
  scrollbarWidth: "thin",
  scrollbarColor: `${colors.borderColor || "#cccccc"} ${colors.expandedBg || "transparent"}`,
});

/** Keeps the popover anchored to its target across resize and scroll. */
const usePopoverPlacement = ({ opened, target, width, maxHeight }) => {
  const [placement, setPlacement] = useState({
    position: { x: 0, anchor: { top: 0 }, placement: "bottom-start" },
    actualWidth: width,
    availableHeight: maxHeight,
  });

  useEffect(() => {
    if (!opened || !target) return undefined;

    const update = () => {
      const result = calculateOptimalPosition(target, width, maxHeight);
      setPlacement({
        position: {
          x: result.x,
          anchor: result.anchor,
          placement: result.placement,
        },
        actualWidth: result.optimalWidth,
        availableHeight: result.availableHeight,
      });
    };

    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update);

    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
    };
  }, [opened, target, width, maxHeight]);

  return placement;
};

/** Closes the popover on an outside click or Escape. */
const useDismiss = ({ opened, onClose, target, popoverRef }) => {
  useEffect(() => {
    if (!opened) return undefined;

    const handleClickOutside = (event) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target) &&
        target &&
        !target.contains(event.target)
      ) {
        onClose();
      }
    };

    const handleEscape = (event) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [opened, onClose, target, popoverRef]);
};

/**
 * SmartPopover - Intelligent popover that never gets cut off at screen edges
 * Calculates optimal positioning based on available viewport space
 */
const SmartPopover = ({
  opened,
  onClose,
  target,
  children,
  width = 350,
  // Optional upper bound. Left unset, the popover grows with its content until
  // it reaches the viewport edge, and only then scrolls.
  maxHeight = null,
  colors = {},
}) => {
  const popoverRef = useRef(null);
  const { position, actualWidth, availableHeight } = usePopoverPlacement({
    opened,
    target,
    width,
    maxHeight,
  });

  useDismiss({ opened, onClose, target, popoverRef });

  if (!opened) return null;

  const arrowStyles = getArrowStyles(position.placement, actualWidth);
  const popoverStyles = getPopoverStyles(
    position,
    actualWidth,
    availableHeight,
    colors
  );

  return (
    <Portal>
      <div id="smart-popover-hints" ref={popoverRef} style={popoverStyles}>
        {/* Arrow pointing to target */}
        <div style={arrowStyles.arrow} />
        <div style={arrowStyles.border} />
        {children}
      </div>

      {/* CSS animation and theme-aware scrollbar */}
      <style>{`
        @keyframes popoverFadeIn {
          from {
            opacity: 0;
            transform: scale(0.95) translateY(-5px);
          }
          to {
            opacity: 1;
            transform: scale(1) translateY(0);
          }
        }
        
        /* Custom scrollbar for webkit browsers */
        div[style*="overflow-y: auto"]::-webkit-scrollbar {
          width: 6px;
        }
        
        div[style*="overflow-y: auto"]::-webkit-scrollbar-track {
          background: ${colors.expandedBg || "transparent"};
          border-radius: 3px;
        }
        
        div[style*="overflow-y: auto"]::-webkit-scrollbar-thumb {
          background: ${colors.borderColor || "#cccccc"};
          border-radius: 3px;
          opacity: 0.7;
        }
        
        div[style*="overflow-y: auto"]::-webkit-scrollbar-thumb:hover {
          background: ${colors.textColor || "#999999"};
          opacity: 1;
        }
        
        /* For Firefox */
        div[style*="overflow-y: auto"] {
          scrollbar-width: thin;
          scrollbar-color: ${colors.borderColor || "#cccccc"} ${colors.expandedBg || "transparent"};
        }
      `}</style>
    </Portal>
  );
};

export default SmartPopover;
