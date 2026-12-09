import { useState, useEffect, useRef } from "react";
import { ChromeAPIErrorHandler } from "../../../shared/services/chrome/chromeAPIErrorHandler.js";
import logger from "../../../shared/utils/logging/logger.js";

export function triggerFileDownload(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function useStoreSelection() {
  const [storeNames, setStoreNames] = useState([]);
  const [selectedStores, setSelectedStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await ChromeAPIErrorHandler.sendMessageWithRetry({ type: "getBackupableStoreNames" });
        if (cancelled) return;
        const names = response?.storeNames || [];
        setStoreNames(names);
        setSelectedStores(names);
      } catch (error) {
        logger.error("Failed to load backupable store names:", error);
        if (!cancelled) setLoadError("Failed to load data stores.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const toggleStore = (name) => {
    setSelectedStores((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));
  };

  return { storeNames, selectedStores, toggleStore, loading, loadError };
}

function useBackupDownload(selectedStores) {
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      const response = await ChromeAPIErrorHandler.sendMessageWithRetry({
        type: "createSelectiveBackup",
        storeNames: selectedStores,
      });
      if (response?.status !== "success" || !response.backup) {
        throw new Error(response?.message || "Backup failed");
      }
      triggerFileDownload(response.backup, `codemaster-backup-${new Date().toISOString().slice(0, 10)}.json`);
      return { type: "success", text: `Backup downloaded (${selectedStores.length} stores).` };
    } catch (error) {
      logger.error("Backup download failed:", error);
      return { type: "error", text: "Backup download failed. Please try again." };
    } finally {
      setDownloading(false);
    }
  };

  return { downloading, download };
}

function useBackupRestore(selectedStores) {
  const [restoring, setRestoring] = useState(false);
  const [pendingRestoreFile, setPendingRestoreFile] = useState(null);
  const fileInputRef = useRef(null);

  const handleFileSelected = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return null;

    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed?.stores || typeof parsed.stores !== "object") {
        throw new Error("This file doesn't look like a CodeMaster backup.");
      }
      setPendingRestoreFile(parsed);
      return null;
    } catch (error) {
      logger.error("Failed to read backup file:", error);
      return { type: "error", text: "Couldn't read that file as a CodeMaster backup." };
    }
  };

  const confirmRestore = async () => {
    if (!pendingRestoreFile) return null;
    setRestoring(true);
    try {
      const storesInFile = Object.keys(pendingRestoreFile.stores);
      const storesToRestore = selectedStores.filter((name) => storesInFile.includes(name));

      const response = await ChromeAPIErrorHandler.sendMessageWithRetry({
        type: "restoreFromBackupFile",
        backupData: pendingRestoreFile,
        storeNames: storesToRestore,
      });

      if (response?.status !== "success") {
        throw new Error(response?.message || "Restore failed");
      }

      return {
        type: "success",
        text: `Restored ${response.restored?.length || 0} store(s). Reload the extension to see the changes.`,
      };
    } catch (error) {
      logger.error("Restore failed:", error);
      return { type: "error", text: "Restore failed. Data in any store that didn't finish was not modified." };
    } finally {
      setRestoring(false);
      setPendingRestoreFile(null);
    }
  };

  const storesInPendingFile = pendingRestoreFile
    ? Object.keys(pendingRestoreFile.stores).filter((n) => selectedStores.includes(n))
    : [];

  return {
    restoring,
    pendingRestoreFile,
    storesInPendingFile,
    fileInputRef,
    handleFileSelected,
    confirmRestore,
    cancelRestore: () => setPendingRestoreFile(null),
  };
}

export function useBackupRestoreSection() {
  const selection = useStoreSelection();
  const backupState = useBackupDownload(selection.selectedStores);
  const restoreState = useBackupRestore(selection.selectedStores);

  return { ...selection, ...backupState, ...restoreState };
}
