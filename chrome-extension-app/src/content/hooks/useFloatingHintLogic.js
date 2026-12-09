/**
 * useFloatingHintLogic — ordered reveal of the hint ladder.
 *
 * Rungs escalate (structure -> technique -> cost -> approach), so they unlock
 * in order rather than expanding independently: you can't read the approach
 * without passing the cheaper hints first, which is what keeps the spoiler last
 * and makes "hints used" mean something. State is therefore a single
 * revealedCount, not a set of expanded ids.
 */
import { useCallback } from 'react';
import { HintInteractionService } from '../../shared/services/hints/hintInteractionService';

export const useFloatingHintLogic = ({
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
}) => {
  const nextRung = rungs[revealedCount] || null;
  const canReveal =
    !!nextRung && (interviewRestrictions.hintsAvailable !== false);

  const revealNextRung = useCallback(async () => {
    const rung = rungs[revealedCount];
    if (!rung) return;
    if (!interviewRestrictions.hintsAvailable) return;

    setRevealedCount((prev) => prev + 1);
    if (interviewRestrictions.isInterviewMode) {
      setHintsUsed((prevUsed) => prevUsed + 1);
    }

    const interaction = {
      problem_id: problemId || 'unknown',
      hint_id: `rung-${rung.kind}-${rung.level}`,
      hint_type: rung.kind,
      // Node ids off the rung — these fields were always node ids, they were
      // just named primary_tag/related_tag.
      primary_node: rung.nodes?.[0] || null,
      related_node: rung.nodes?.[1] || null,
      content: rung.text,
      problem_tags: problemTags || [],
      action: 'reveal',
      rung_level: rung.level,
      rung_total: ladder?.totalRungs ?? rungs.length,
      ladder_source: ladder?.source || null,
      timestamp: new Date().toISOString(),
      session_context: {
        popoverOpen: opened,
        totalRungs: rungs.length,
        revealedAfter: revealedCount + 1,
        componentType: 'FloatingHintButton'
      }
    };

    try {
      await HintInteractionService.saveHintInteraction(interaction, {
        totalHints: rungs.length
      });
    } catch (error) {
      console.warn('Failed to save hint interaction:', error);
    }

    if (onHintClick) onHintClick(interaction);
  }, [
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
  ]);

  return {
    revealedRungs: rungs.slice(0, revealedCount),
    nextRung,
    canReveal,
    revealNextRung
  };
};
