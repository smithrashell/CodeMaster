import React from "react";
import { Text } from "@mantine/core";

/** "What this shows" caption above the grid, and a "how to read it" tip below -- follows this codebase's ProductivityCharts.jsx convention. */
export const GridCaption = () => (
  <Text size="xs" mb="sm">
    Every Data Structure x Technique combination you can be practicing. Color shows status, square size shows how many problems exist there -- click any cell for details.
  </Text>
);

export const GridTip = () => (
  <Text size="xs" mt="sm">
    💡 The bordered cell is what you&apos;re practicing right now. Hover a row or column to scan it; click any cell to see its stats below.
  </Text>
);
