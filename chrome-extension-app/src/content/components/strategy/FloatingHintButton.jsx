import React, {
  useMemo,
  useEffect,
} from "react";
import SmartPopover from './SmartPopover.jsx';
import { useFloatingHintState } from '../../hooks/useFloatingHintState.js';
import { useHintThemeColors } from '../../hooks/useHintThemeColors.js';
import { useStrategy } from '../../../shared/hooks/useStrategy.js';
import { useFloatingHintLogic } from '../../hooks/useFloatingHintLogic.js';
import { useFloatingHintHandlers } from '../../hooks/useFloatingHintHandlers.js';
import FloatingHintButtonCore from './FloatingHintButtonCore.jsx';
import FloatingHintPopoverContent from './FloatingHintPopoverContent.jsx';
import { calculateInterviewRestrictions, getButtonStyles } from './floatingHintHelpers.js';

/**
 * FloatingHintButton - Compact floating button that shows strategy hints in a popover
 * Better UX than inline panel - doesn't take up space until needed
 */
function FloatingHintButton({
  problemTags = [],
  problemId = null,
  onOpen,
  onClose,
  onHintClick,
  interviewConfig = null,
  sessionType = null,
  uiMode = 'full-support',
  forceOpen = false,
}) {
  const {
    opened,
    setOpened,
    revealedCount,
    setRevealedCount,
    hintsUsed,
    setHintsUsed,
    buttonRef
  } = useFloatingHintState(problemId);

  // Handle external force open trigger
  useEffect(() => {
    if (forceOpen && !opened) {
      setOpened(true);
      if (onOpen) onOpen();
    }
  }, [forceOpen, opened, setOpened, onOpen]);

  const colors = useHintThemeColors();

  // The ladder is derived from this problem's own verified solution chain,
  // falling back to tag-resolved node cues when it isn't in the classified set.
  const problem = useMemo(() => ({ leetcode_id: problemId }), [problemId]);
  const { ladder, rungs, totalRungs, source } = useStrategy({
    problem,
    tags: problemTags
  });

  // Calculate interview restrictions
  const interviewRestrictions = useMemo(() =>
    calculateInterviewRestrictions(interviewConfig, sessionType, hintsUsed),
    [interviewConfig, sessionType, hintsUsed]
  );

  const {
    revealedRungs,
    nextRung,
    canReveal,
    revealNextRung
  } = useFloatingHintLogic({
    ladder,
    rungs,
    revealedCount,
    setRevealedCount,
    interviewRestrictions,
    setHintsUsed,
    problemId,
    problemTags,
    opened,
    onHintClick
  });

  const {
    handlePopoverClose,
    handleButtonClick
  } = useFloatingHintHandlers({
    opened,
    setOpened,
    onOpen,
    onClose,
    problemTags,
    totalRungs,
    revealedCount
  });

  const buttonStyles = useMemo(() =>
    getButtonStyles(uiMode, interviewRestrictions),
    [uiMode, interviewRestrictions]
  );

  // The badge counts what's still available, not what exists — once a rung is
  // spent it is no longer a hint the learner can take.
  const remainingRungs = Math.max(0, totalRungs - revealedCount);

  // Don't render if no tags or if hints are completely disabled in interview mode
  if (problemTags.length === 0 || !interviewRestrictions.hintsAllowed) {
    return null;
  }

  return (
    <>
      <FloatingHintButtonCore
        buttonRef={buttonRef}
        handleButtonClick={handleButtonClick}
        buttonStyles={buttonStyles}
        interviewRestrictions={interviewRestrictions}
        totalHints={remainingRungs}
        problemTags={problemTags}
        opened={opened}
      />

      <SmartPopover
        opened={opened}
        onClose={handlePopoverClose}
        target={buttonRef.current}
        width={uiMode === 'minimal-clean' ? 300 : 350}
        colors={colors}
      >
        <FloatingHintPopoverContent
          colors={colors}
          problemTags={problemTags}
          interviewRestrictions={interviewRestrictions}
          revealedRungs={revealedRungs}
          nextRung={nextRung}
          rungs={rungs}
          totalRungs={totalRungs}
          source={source}
          canReveal={canReveal}
          onReveal={revealNextRung}
        />
      </SmartPopover>
    </>
  );
}

export default FloatingHintButton;
