/**
 * FloatingHintPopoverContent - Extracted content for FloatingHintButton popover
 */
import React from "react";
import { Stack, Group } from '../ui/Layout.jsx';
import Text from '../ui/Text.jsx';
import Badge from '../ui/Badge.jsx';
import Alert from '../ui/Alert.jsx';
import { IconBulb } from "@tabler/icons-react";
import HintLadder from './HintLadder.jsx';
import { getAlertMessage, shouldShowAlert } from './floatingHintHelpers.js';

const PopoverHeader = ({ colors, interviewRestrictions, problemTags }) => (
  <Stack gap="xs" mb="md">
    <Group gap="xs">
      <IconBulb size={20} color="#ffd43b" />
      <Text fw={600} size="sm" c={colors.textColor} style={{ color: colors.textColor + " !important" }}>
        Strategy Hints
      </Text>
      {interviewRestrictions.isInterviewMode && (
        <Badge size="xs" color="orange" variant="light">
          Interview Mode
        </Badge>
      )}
    </Group>
    {problemTags.length > 0 && (
      <Group gap="xs" wrap={true}>
        {problemTags.map((tag) => (
          <Badge key={tag} size="xs" variant="light">
            {tag}
          </Badge>
        ))}
      </Group>
    )}
  </Stack>
);

const FloatingHintPopoverContent = ({
  colors,
  problemTags,
  interviewRestrictions,
  revealedRungs,
  nextRung,
  rungs,
  totalRungs,
  source,
  canReveal,
  onReveal
}) => (
  <div style={{
    padding: "16px",
    backgroundColor: colors.expandedBg || "#ffffff",
    color: colors.textColor || "#000000",
    border: `1px solid ${colors.borderColor || "#cccccc"}`,
    borderRadius: "8px"
  }}>
    <PopoverHeader
      colors={colors}
      interviewRestrictions={interviewRestrictions}
      problemTags={problemTags}
    />

    {shouldShowAlert(interviewRestrictions) && (
      <Alert
        color="orange"
        variant="light"
        mb="sm"
        styles={{ body: { fontSize: '12px' } }}
      >
        {getAlertMessage(interviewRestrictions)}
      </Alert>
    )}

    {totalRungs === 0 ? (
      <Text
        size="sm"
        c={colors.textColor}
        ta="center"
        p="md"
        style={{ opacity: 0.7, color: colors.textColor + " !important" }}
      >
        No strategy hints available.
      </Text>
    ) : (
      <HintLadder
        revealedRungs={revealedRungs}
        nextRung={nextRung}
        rungs={rungs}
        totalRungs={totalRungs}
        themeColors={colors}
        canReveal={canReveal}
        onReveal={onReveal}
        source={source}
      />
    )}
  </div>
);

export default FloatingHintPopoverContent;
