import React from "react";
import { Group, Box, Text } from "@mantine/core";
import { CELL_STATUS_VISUALS, CELL_STATUS_ORDER } from "./cellStatusVisuals.js";

/** The grid's status key -- one swatch per status, each carrying the same icon shown on the cell itself. */
export function GridLegend() {
  return (
    <Group gap="md">
      {CELL_STATUS_ORDER.map((status) => {
        const visual = CELL_STATUS_VISUALS[status];
        const Icon = visual.icon;
        return (
          <Group gap={6} key={status}>
            <Box
              style={{
                width: 16,
                height: 16,
                borderRadius: 3,
                backgroundColor: visual.fill ?? visual.shellBackground,
                opacity: visual.fill ? 1 : (visual.shellOpacity ?? 1),
                border: visual.shellBorder,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {Icon && <Icon size={11} color={visual.iconColor} />}
            </Box>
            <Text size="xs" c="dimmed">{visual.label}</Text>
          </Group>
        );
      })}
    </Group>
  );
}
