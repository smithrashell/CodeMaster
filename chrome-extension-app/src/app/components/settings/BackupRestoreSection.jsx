import React, { useState } from "react";
import { Card, Title, Text, Stack, Group, Button, Checkbox, Alert, Modal, Loader } from "@mantine/core";
import { IconDownload, IconUpload, IconDatabase, IconAlertTriangle } from "@tabler/icons-react";
import { useBackupRestoreSection } from "./BackupRestoreHelpers.jsx";

function RestoreConfirmModal({ opened, onClose, onConfirm, restoring, storesInFile }) {
  return (
    <Modal opened={opened} onClose={onClose} title="Restore from Backup" size="sm">
      <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />} mb="md">
        This will overwrite your current data
      </Alert>
      <Text size="sm" mb="sm">
        This replaces all current data in the following stores with the contents of the uploaded backup:
      </Text>
      <Text size="sm" fw={500} mb="lg">
        {storesInFile.length > 0 ? storesInFile.join(", ") : "(none of your selected stores are present in this file)"}
      </Text>
      <Group justify="flex-end">
        <Button variant="light" onClick={onClose} disabled={restoring}>Cancel</Button>
        <Button color="red" onClick={onConfirm} loading={restoring} disabled={storesInFile.length === 0}>
          Restore
        </Button>
      </Group>
    </Modal>
  );
}

export function BackupRestoreSection() {
  const {
    storeNames, selectedStores, toggleStore, loading, loadError,
    downloading, download,
    restoring, pendingRestoreFile, storesInPendingFile, fileInputRef, handleFileSelected, confirmRestore, cancelRestore,
  } = useBackupRestoreSection();
  const [statusMessage, setStatusMessage] = useState(null);

  const runAndReport = async (action) => {
    setStatusMessage(null);
    const result = await action();
    if (result) setStatusMessage(result);
  };

  return (
    <Card withBorder radius="md" p="lg">
      <Group mb="md">
        <IconDatabase size={20} />
        <Title order={4}>Data Backup &amp; Restore</Title>
      </Group>

      <Text size="sm" c="dimmed" mb="md">
        Select which data to include, then download a backup file or restore from one you downloaded earlier.
      </Text>

      {(statusMessage || loadError) && (
        <Alert color={statusMessage?.type === "success" ? "green" : "red"} mb="md">
          {statusMessage?.text || loadError}
        </Alert>
      )}

      {loading ? (
        <Loader size="sm" mb="md" />
      ) : (
        <Stack gap="xs" mb="md">
          {storeNames.map((name) => (
            <Checkbox key={name} label={name} checked={selectedStores.includes(name)} onChange={() => toggleStore(name)} />
          ))}
        </Stack>
      )}

      <Group>
        <Button
          leftSection={<IconDownload size={16} />}
          onClick={() => runAndReport(download)}
          loading={downloading}
          disabled={loading || selectedStores.length === 0}
        >
          Download Backup
        </Button>

        <Button
          variant="light"
          leftSection={<IconUpload size={16} />}
          onClick={() => fileInputRef.current?.click()}
          disabled={loading}
        >
          Upload &amp; Restore
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          style={{ display: "none" }}
          onChange={(e) => runAndReport(() => handleFileSelected(e))}
        />
      </Group>

      <RestoreConfirmModal
        opened={!!pendingRestoreFile}
        onClose={cancelRestore}
        onConfirm={() => runAndReport(confirmRestore)}
        restoring={restoring}
        storesInFile={storesInPendingFile}
      />
    </Card>
  );
}
