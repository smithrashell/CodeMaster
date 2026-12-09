import { dbHelper } from "../index.js";

/**
 * Opens the main database instead of separate backup database
 * @returns {Promise<IDBDatabase>} - The opened main IndexedDB instance.
 */
export async function openBackupDB() {
  console.log("📌 Using main database for backup operations...");
  return await dbHelper.openDB();
}

/**
 * Fetch all records from an IndexedDB store
 */
function fetchAllFromStore(db, storeName) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readonly");
    const store = transaction.objectStore(storeName);
    const request = store.getAll();

    request.onsuccess = () => {
      console.log(
        `✅ Fetched ${request.result.length} records from ${storeName}`
      );
      resolve(request.result);
    };
    request.onerror = (event) => {
      console.error(
        `❌ Error fetching data from ${storeName}:`,
        event.target.error
      );
      reject(event.target.error);
    };
  });
}

/**
 * Saves the backup data to IndexedDB `backup_storage`
 */

async function saveBackupToIndexedDB(backupData) {
  try {
    console.log("📌 Saving backup to main database backup_storage store...");
    const db = await dbHelper.openDB();
    const transaction = db.transaction(["backup_storage"], "readwrite");
    const backupStore = transaction.objectStore("backup_storage");

    await new Promise((resolve, reject) => {
      const request = backupStore.put({
        backupId: "latestBackup", // Use backupId to match main database schema
        timestamp: new Date().toISOString(),
        data: backupData,
      });
      request.onsuccess = () => {
        console.log("✅ Backup saved successfully to main database.");
        resolve();
      };
      request.onerror = () => {
        console.error("❌ Error saving backup:", request.error);
        reject(request.error);
      };
    });

    // 🔹 **Immediately Read Back & Log**
    console.log("📌 Verifying backup after save...");
    const verifyTransaction = db.transaction(
      ["backup_storage"],
      "readonly"
    );
    const verifyStore = verifyTransaction.objectStore("backup_storage");

    const verifyRequest = verifyStore.get("latestBackup");
    verifyRequest.onsuccess = (event) => {
      console.log("✅ Verified Backup Contents:", event.target.result);
    };
    verifyRequest.onerror = () => {
      console.error("❌ Error verifying backup:", verifyRequest.error);
    };
  } catch (error) {
    console.error("❌ Error saving backup to main database:", error);
    throw error;
  }
}

/**
 * Builds the in-memory backup object for the given stores (or every store
 * in the db if omitted) without persisting anything -- shared by
 * backupIndexedDB (which saves to backup_storage) and createDownloadableBackup
 * (which doesn't, since a user-initiated export shouldn't silently clobber
 * the internal pre-migration safety snapshot backupIndexedDB maintains).
 */
async function buildBackupData(db, storeNames) {
  const allStoreNames = Array.from(db.objectStoreNames);
  const targetStoreNames = storeNames && storeNames.length > 0
    ? storeNames.filter((name) => allStoreNames.includes(name))
    : allStoreNames;

  const dbBackup = {
    dbName: db.name,
    version: db.version,
    timestamp: new Date().toISOString(),
    stores: {},
  };

  for (const storeName of targetStoreNames) {
    console.log(`📌 Fetching data from store: ${storeName}`);
    const records = await fetchAllFromStore(db, storeName);
    console.log(`✅ Retrieved ${records.length} records from ${storeName}`);
    dbBackup.stores[storeName] = { data: records };
  }

  return dbBackup;
}

/**
 * Creates a backup and saves it in `backup_storage`.
 * @param {string[]} [storeNames] - subset of stores to include; omit for every store (existing default behavior, used by the pre-migration safety backup)
 */
export async function backupIndexedDB(storeNames) {
  try {
    console.log("📌 backupIndexedDB() function STARTED.");

    const db = await dbHelper.openDB();
    if (!db) {
      console.error("❌ Failed to open IndexedDB.");
      return;
    }

    const dbBackup = await buildBackupData(db, storeNames);

    if (Object.keys(dbBackup.stores).length === 0) {
      console.error("❌ No stores found in IndexedDB.");
      return;
    }

    console.log("📌 Saving backup to IndexedDB...");
    await saveBackupToIndexedDB(dbBackup);
    console.log("✅ Backup successfully stored in 'backup_storage'.");

    return { message: "✅ Backup successful." };
  } catch (error) {
    console.error("❌ Error during IndexedDB backup:", error);
    throw error;
  }
}

/**
 * Builds a backup for selected stores (or all, if omitted) WITHOUT saving
 * it to backup_storage -- for user-initiated downloads via the Settings
 * page, which should return data to hand off as a file rather than mutate
 * the internal migration-safety snapshot.
 * @param {string[]} [storeNames]
 * @returns {Promise<Object>} the same shape backupIndexedDB persists: {dbName, version, timestamp, stores}
 */
export async function createDownloadableBackup(storeNames) {
  const db = await dbHelper.openDB();
  return buildBackupData(db, storeNames);
}

/**
 * Returns the real store names available to back up, excluding
 * backup_storage itself (backing up your backups is circular and not a
 * meaningful choice to expose in a user-facing store selector).
 * @returns {Promise<string[]>}
 */
export async function getBackupableStoreNames() {
  const db = await dbHelper.openDB();
  return Array.from(db.objectStoreNames).filter((name) => name !== "backup_storage");
}

/**
 * Restores selected stores (or every store present in the backup, if
 * storeNames is omitted) from a backup object: clears each target store,
 * then repopulates it from the backup's records, all in one transaction
 * (all-or-nothing across stores). Accepts backup data directly -- e.g.
 * parsed from a user-uploaded file -- rather than reading from
 * backup_storage, so this also works for backups created on a different
 * install.
 * @param {{stores: Object<string, {data: Object[]}>}} backupData
 * @param {string[]} [storeNames] - subset to restore; defaults to every store present in backupData.stores
 * @returns {Promise<{restored: string[]}>}
 */
export async function restoreIndexedDB(backupData, storeNames) {
  if (!backupData || !backupData.stores || typeof backupData.stores !== "object") {
    throw new Error("Invalid backup data: missing stores");
  }

  const db = await dbHelper.openDB();
  const availableStoreNames = Object.keys(backupData.stores);
  const requestedStoreNames = storeNames && storeNames.length > 0 ? storeNames : availableStoreNames;
  const validStoreNames = requestedStoreNames.filter(
    (name) => availableStoreNames.includes(name) && db.objectStoreNames.contains(name)
  );

  if (validStoreNames.length === 0) {
    throw new Error("No matching stores found to restore");
  }

  const transaction = db.transaction(validStoreNames, "readwrite");

  for (const storeName of validStoreNames) {
    const store = transaction.objectStore(storeName);
    const records = backupData.stores[storeName].data || [];

    await new Promise((resolve, reject) => {
      const clearRequest = store.clear();
      clearRequest.onsuccess = () => resolve();
      clearRequest.onerror = () => reject(clearRequest.error);
    });

    for (const record of records) {
      await new Promise((resolve, reject) => {
        const putRequest = store.put(record);
        putRequest.onsuccess = () => resolve();
        putRequest.onerror = () => reject(putRequest.error);
      });
    }

    console.log(`✅ Restored ${records.length} records to ${storeName}`);
  }

  await new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(new Error("Restore transaction aborted"));
  });

  return { restored: validStoreNames };
}

/**
 * Retrieves the latest backup from IndexedDB.
 * @returns {Promise<Object>} - Backup data if found.
 */
export async function getBackupFile() {
  try {
    console.log("📌 Retrieving backup from main database...");

    const db = await dbHelper.openDB();
    const transaction = db.transaction(["backup_storage"], "readonly");
    const store = transaction.objectStore("backup_storage");

    return new Promise((resolve, reject) => {
      const request = store.get("latestBackup");

      request.onsuccess = (event) => {
        const result = event.target.result;
        if (!result) {
          console.warn("❌ No backup found in main database backup_storage store.");
          resolve(null); // Prevent errors from propagating
        } else {
          console.log("✅ Retrieved backup from main database:", result);
          resolve(result.data);
        }
      };

      request.onerror = (event) => {
        console.error("❌ Error retrieving backup from main database:", event.target.error);
        reject(event.target.error);
      };
    });
  } catch (error) {
    console.error("❌ Error retrieving backup:", error);
    throw error;
  }
}
