import React from "react";
import { Card } from "@mantine/core";
import { NextCellOverridePicker } from "../cells/NextCellOverridePicker.jsx";
// Note: Using Chrome messaging for all service calls to comply with extension architecture
// All database access goes through background script

export function FocusAreasSelector() {
  return (
    <Card withBorder p="md">
      <NextCellOverridePicker />
    </Card>
  );
}
