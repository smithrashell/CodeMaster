import { useState, useRef, useEffect } from 'react';

/**
 * Local UI state for the floating hint button.
 *
 * `revealedCount` is how many ladder rungs the learner has unlocked. Rungs
 * escalate toward the full spoiler, so they unlock in order — one counter,
 * rather than the arbitrary set of independently-expanded cards this held when
 * hints were unordered tag blurbs. A new problem starts the ladder over.
 *
 * @param {number|string|null} problemId - Resets the ladder when it changes
 */
export const useFloatingHintState = (problemId = null) => {
  const [opened, setOpened] = useState(false);
  const [revealedCount, setRevealedCount] = useState(0);
  const [hintsUsed, setHintsUsed] = useState(0);
  const buttonRef = useRef(null);

  useEffect(() => {
    setRevealedCount(0);
  }, [problemId]);

  return {
    opened,
    setOpened,
    revealedCount,
    setRevealedCount,
    hintsUsed,
    setHintsUsed,
    buttonRef
  };
};
