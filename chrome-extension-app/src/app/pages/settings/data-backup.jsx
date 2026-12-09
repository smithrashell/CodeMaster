import React from "react";
import { Container, Title, Stack } from "@mantine/core";
import { BackupRestoreSection } from "../../components/settings/BackupRestoreSection.jsx";

export function DataBackup() {
  return (
    <Container size="md" p="xl">
      <Title order={2} mb="xl" style={{ color: "var(--cm-text)" }}>
        Data Backup
      </Title>

      <Stack gap="lg">
        <BackupRestoreSection />
      </Stack>
    </Container>
  );
}
