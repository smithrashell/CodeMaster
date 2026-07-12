import React from "react";
import { Card } from "@mantine/core";
import { CellTraversalExplorer } from "../cells/CellTraversalExplorer.jsx";
// Note: Using Chrome messaging for all service calls to comply with extension architecture
// All database access goes through background script

export function FocusAreasSelector() {
  return (
    <Card withBorder p="md">
      <CellTraversalExplorer
        title="Focus Areas"
        tooltip="Shows the DS x Technique cell(s) you're actively practicing. Chosen automatically based on mastery, performance, and adjacency."
      />
    </Card>
  );
}
