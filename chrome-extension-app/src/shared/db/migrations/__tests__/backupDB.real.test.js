/**
 * Tests for backupDB.js
 *
 * Tests openBackupDB, backupIndexedDB, and getBackupFile using
 * fake-indexeddb via testDbHelper.
 */

jest.mock('../../index.js', () => ({
  dbHelper: { openDB: jest.fn() },
}));

import { dbHelper } from '../../index.js';
import { createTestDb, closeTestDb, seedStore, readAll } from '../../../../../test/testDbHelper.js';
import {
  openBackupDB,
  backupIndexedDB,
  getBackupFile,
  createDownloadableBackup,
  getBackupableStoreNames,
  restoreIndexedDB,
} from '../backupDB.js';

let testDb;

beforeEach(async () => {
  testDb = await createTestDb();
  dbHelper.openDB.mockImplementation(() => Promise.resolve(testDb.db));
});

afterEach(() => closeTestDb(testDb));

// ---------------------------------------------------------------------------
// openBackupDB
// ---------------------------------------------------------------------------
describe('openBackupDB', () => {
  it('should return the main database via dbHelper.openDB', async () => {
    const db = await openBackupDB();
    expect(db).toBe(testDb.db);
    expect(dbHelper.openDB).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// backupIndexedDB
// ---------------------------------------------------------------------------
describe('backupIndexedDB', () => {
  it('should create a backup containing all stores and their data', async () => {
    // Seed some data
    await seedStore(testDb.db, 'problems', [
      { problem_id: 'p1', title: 'Two Sum', leetcode_id: 1 },
      { problem_id: 'p2', title: 'Add Two Numbers', leetcode_id: 2 },
    ]);
    await seedStore(testDb.db, 'sessions', [
      { id: 's1', date: '2024-01-01', status: 'completed' },
    ]);

    const result = await backupIndexedDB();

    expect(result).toEqual({ message: expect.stringContaining('Backup successful') });

    // Verify backup was written to backup_storage
    const backups = await readAll(testDb.db, 'backup_storage');
    expect(backups.length).toBe(1);
    expect(backups[0].backupId).toBe('latestBackup');
    expect(backups[0].data).toBeDefined();
    expect(backups[0].data.stores).toBeDefined();

    // Verify the backed-up data includes our seeded stores
    const backupData = backups[0].data;
    expect(backupData.stores.problems.data).toHaveLength(2);
    expect(backupData.stores.sessions.data).toHaveLength(1);
  });

  it('should return undefined when db is null', async () => {
    dbHelper.openDB.mockResolvedValue(null);

    const result = await backupIndexedDB();
    expect(result).toBeUndefined();
  });

  it('should include db metadata in backup', async () => {
    await backupIndexedDB();

    const backups = await readAll(testDb.db, 'backup_storage');
    const backupData = backups[0].data;
    expect(backupData.dbName).toBeDefined();
    expect(backupData.version).toBeDefined();
    expect(backupData.timestamp).toBeDefined();
  });

  it('should work with empty stores', async () => {
    const result = await backupIndexedDB();
    expect(result).toEqual({ message: expect.stringContaining('Backup successful') });

    const backups = await readAll(testDb.db, 'backup_storage');
    const backupData = backups[0].data;
    // All stores should be present with empty data arrays
    expect(backupData.stores.problems.data).toHaveLength(0);
    expect(backupData.stores.sessions.data).toHaveLength(0);
  });

  it('should overwrite previous backups since backupId is always latestBackup', async () => {
    // First backup
    await backupIndexedDB();

    // Add more data
    await seedStore(testDb.db, 'problems', [
      { problem_id: 'p3', title: 'Three Sum', leetcode_id: 3 },
    ]);

    // Second backup
    await backupIndexedDB();

    const backups = await readAll(testDb.db, 'backup_storage');
    // Should still be 1 because backupId is always 'latestBackup'
    expect(backups.length).toBe(1);
    // Should contain the new data (plus old)
    expect(backups[0].data.stores.problems.data.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// getBackupFile
// ---------------------------------------------------------------------------
describe('getBackupFile', () => {
  it('should return null when no backup exists', async () => {
    const result = await getBackupFile();
    expect(result).toBeNull();
  });

  it('should return backup data after a backup has been created', async () => {
    await seedStore(testDb.db, 'problems', [
      { problem_id: 'p1', title: 'Two Sum', leetcode_id: 1 },
    ]);

    await backupIndexedDB();

    const backupData = await getBackupFile();
    expect(backupData).toBeDefined();
    expect(backupData.stores).toBeDefined();
    expect(backupData.stores.problems.data).toHaveLength(1);
    expect(backupData.stores.problems.data[0].title).toBe('Two Sum');
  });

  it('should return data with timestamp and db name', async () => {
    await backupIndexedDB();

    const backupData = await getBackupFile();
    expect(backupData.timestamp).toBeDefined();
    expect(backupData.dbName).toBeDefined();
    expect(backupData.version).toBeDefined();
  });

  it('should throw when dbHelper.openDB fails', async () => {
    dbHelper.openDB.mockRejectedValue(new Error('DB connection failed'));

    await expect(getBackupFile()).rejects.toThrow('DB connection failed');
  });
});

// ---------------------------------------------------------------------------
// backupIndexedDB with a storeNames filter
// ---------------------------------------------------------------------------
describe('backupIndexedDB with storeNames filter', () => {
  it('only backs up the requested stores when storeNames is given', async () => {
    await seedStore(testDb.db, 'problems', [{ problem_id: 'p1', leetcode_id: 1, title: 'Two Sum' }]);
    await seedStore(testDb.db, 'sessions', [{ id: 's1', date: '2024-01-01' }]);

    await backupIndexedDB(['problems']);

    const backups = await readAll(testDb.db, 'backup_storage');
    const backupData = backups[0].data;
    expect(Object.keys(backupData.stores)).toEqual(['problems']);
    expect(backupData.stores.sessions).toBeUndefined();
  });

  it('ignores unknown store names in the filter', async () => {
    await backupIndexedDB(['problems', 'not-a-real-store']);

    const backups = await readAll(testDb.db, 'backup_storage');
    expect(Object.keys(backups[0].data.stores)).toEqual(['problems']);
  });

  it('backs up all stores when storeNames is omitted (unchanged default behavior)', async () => {
    await backupIndexedDB();

    const backups = await readAll(testDb.db, 'backup_storage');
    expect(Object.keys(backups[0].data.stores).length).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------
// createDownloadableBackup
// ---------------------------------------------------------------------------
describe('createDownloadableBackup', () => {
  it('returns backup data without writing to backup_storage', async () => {
    await seedStore(testDb.db, 'problems', [{ problem_id: 'p1', leetcode_id: 1, title: 'Two Sum' }]);

    const backup = await createDownloadableBackup(['problems']);

    expect(backup.stores.problems.data).toHaveLength(1);
    const backups = await readAll(testDb.db, 'backup_storage');
    expect(backups).toHaveLength(0);
  });

  it('does not clobber an existing internal safety backup', async () => {
    await seedStore(testDb.db, 'problems', [{ problem_id: 'p1', leetcode_id: 1 }]);
    await backupIndexedDB(); // internal safety snapshot

    await seedStore(testDb.db, 'sessions', [{ id: 's1', date: '2024-01-01' }]);
    await createDownloadableBackup(['sessions']); // user-initiated download

    const backups = await readAll(testDb.db, 'backup_storage');
    expect(backups).toHaveLength(1); // unchanged -- still just the internal snapshot
    expect(backups[0].data.stores.problems).toBeDefined();
  });

  it('includes every store when storeNames is omitted', async () => {
    const backup = await createDownloadableBackup();
    expect(Object.keys(backup.stores).length).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------
// getBackupableStoreNames
// ---------------------------------------------------------------------------
describe('getBackupableStoreNames', () => {
  it('returns real store names, excluding backup_storage itself', async () => {
    const names = await getBackupableStoreNames();

    expect(names).toContain('problems');
    expect(names).toContain('sessions');
    expect(names).not.toContain('backup_storage');
  });
});

// ---------------------------------------------------------------------------
// restoreIndexedDB
// ---------------------------------------------------------------------------
describe('restoreIndexedDB', () => {
  it('clears and repopulates the selected stores from backup data', async () => {
    await seedStore(testDb.db, 'problems', [{ problem_id: 'stale', leetcode_id: 999 }]);

    const backupData = {
      stores: {
        problems: { data: [{ problem_id: 'p1', leetcode_id: 1, title: 'Two Sum' }] },
      },
    };

    const result = await restoreIndexedDB(backupData, ['problems']);

    expect(result.restored).toEqual(['problems']);
    const problems = await readAll(testDb.db, 'problems');
    expect(problems).toHaveLength(1);
    expect(problems[0].leetcode_id).toBe(1);
  });

  it('restores every store present in the backup when storeNames is omitted', async () => {
    const backupData = {
      stores: {
        problems: { data: [{ problem_id: 'p1', leetcode_id: 1 }] },
        sessions: { data: [{ id: 's1', date: '2024-01-01' }] },
      },
    };

    const result = await restoreIndexedDB(backupData);

    expect(result.restored.sort()).toEqual(['problems', 'sessions']);
    expect(await readAll(testDb.db, 'problems')).toHaveLength(1);
    expect(await readAll(testDb.db, 'sessions')).toHaveLength(1);
  });

  it('only restores stores present in BOTH the backup and the requested storeNames', async () => {
    await seedStore(testDb.db, 'sessions', [{ id: 'existing', date: '2024-01-01' }]);

    const backupData = { stores: { problems: { data: [{ problem_id: 'p1', leetcode_id: 1 }] } } };

    const result = await restoreIndexedDB(backupData, ['problems', 'sessions']);

    // sessions was requested but isn't in the backup -- left untouched, not cleared
    expect(result.restored).toEqual(['problems']);
    const sessions = await readAll(testDb.db, 'sessions');
    expect(sessions).toHaveLength(1);
    expect(sessions[0].id).toBe('existing');
  });

  it('ignores store names in the backup that no longer exist in the real schema', async () => {
    const backupData = { stores: { 'not-a-real-store': { data: [{ id: 1 }] } } };

    await expect(restoreIndexedDB(backupData)).rejects.toThrow('No matching stores found to restore');
  });

  it('throws on invalid backup data', async () => {
    await expect(restoreIndexedDB(null)).rejects.toThrow('Invalid backup data');
    await expect(restoreIndexedDB({})).rejects.toThrow('Invalid backup data');
    await expect(restoreIndexedDB({ stores: 'not-an-object' })).rejects.toThrow('Invalid backup data');
  });

  it('handles a store with an empty data array (clears without erroring)', async () => {
    await seedStore(testDb.db, 'problems', [{ problem_id: 'stale', leetcode_id: 999 }]);

    const backupData = { stores: { problems: { data: [] } } };
    const result = await restoreIndexedDB(backupData, ['problems']);

    expect(result.restored).toEqual(['problems']);
    expect(await readAll(testDb.db, 'problems')).toHaveLength(0);
  });

  it('round-trips through createDownloadableBackup and restoreIndexedDB', async () => {
    await seedStore(testDb.db, 'problems', [{ problem_id: 'p1', leetcode_id: 1, title: 'Two Sum' }]);

    const backup = await createDownloadableBackup(['problems']);
    await seedStore(testDb.db, 'problems', [{ problem_id: 'p2', leetcode_id: 2, title: 'Extra' }]); // simulate drift
    await restoreIndexedDB(backup, ['problems']);

    const problems = await readAll(testDb.db, 'problems');
    expect(problems).toHaveLength(1);
    expect(problems[0].leetcode_id).toBe(1);
  });
});
