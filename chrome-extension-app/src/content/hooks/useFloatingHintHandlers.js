import { useCallback } from 'react';

/**
 * Open/close handlers for the floating hint popover.
 *
 * No positioning work here: SmartPopover measures itself against the target and
 * anchors to the edge it grows away from, so there is nothing to pre-compute.
 */
export const useFloatingHintHandlers = ({
  opened,
  setOpened,
  onOpen,
  onClose,
  problemTags,
  totalRungs,
  revealedCount
}) => {
  const handlePopoverClose = useCallback(() => {
    setOpened(false);
    if (onClose) {
      onClose({
        problemTags,
        totalRungs,
        revealedCount,
        timestamp: new Date().toISOString(),
      });
    }
  }, [onClose, problemTags, totalRungs, revealedCount, setOpened]);

  const handleButtonClick = useCallback(() => {
    const newOpened = !opened;
    setOpened(newOpened);

    if (newOpened && onOpen) {
      onOpen({
        problemTags,
        totalRungs,
        revealedCount,
        timestamp: new Date().toISOString(),
      });
    }
  }, [opened, onOpen, problemTags, totalRungs, revealedCount, setOpened]);

  return {
    handlePopoverClose,
    handleButtonClick
  };
};
