// Background script helper functions
// eslint-disable-next-line no-restricted-imports
import { dbHelper } from "../shared/db/index.js";
import { TagService } from "../shared/services/attempts/tagServices.js";
import { StorageService } from "../shared/services/storage/storageService.js";
import { onboardUserIfNeeded } from "../shared/services/focus/onboardingService.js";
import { updateProblemsWithAttemptStats, previewFsrsMigration, traceFsrsProblem } from "../shared/utils/leitner/leitnerSystem.js";
import { backupIndexedDB } from "../shared/db/migrations/backupDB.js";
import { previewNodeRelationships, rebuildNodeRelationships } from "../shared/db/stores/nodeRelationshipsRebuild.js";
import { getAllNodeIds, getNodeConfig } from "../shared/constants/masteryNodes.js";

// Timeout wrapper utility
export const withTimeout = (promise, timeoutMs, operationName = 'Operation') => {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${operationName} timed out after ${timeoutMs}ms`)), timeoutMs)
    )
  ]);
};

// Stub: cleanupStalledSessions - automatic cleanup removed per Issue #193
export const cleanupStalledSessions = () => {
  console.log('✅ Session cleanup: Manual only (automatic cleanup disabled per Issue #193)');
  return { cleaned: 0, actions: [] };
};

// Strategy Map data aggregation function
export const getStrategyMapData = async () => {
  try {
    const currentTierData = await TagService.getCurrentTier();

    const db = await dbHelper.openDB();
    const tagMastery = await new Promise((resolve, reject) => {
      const tx = db.transaction("tag_mastery", "readonly");
      const store = tx.objectStore("tag_mastery");
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    // Grouped by classification (bundled node_mastery.json data, not a DB
    // read) purely for display -- the DS×Technique cell model owns
    // progression now, this is no longer a gating tier.
    const tierData = {};
    const classifications = ["Core Concept", "Fundamental Technique", "Advanced Technique"];

    classifications.forEach((classification) => {
      const nodeTags = getAllNodeIds()
        .filter((id) => getNodeConfig(id)?.classification === classification)
        .map((id) => {
          const masteryInfo = tagMastery.find((m) => m.tag === id) || {};
          const successRate =
            masteryInfo.total_attempts > 0
              ? masteryInfo.successful_attempts / masteryInfo.total_attempts
              : 0;

          return {
            tag: id,
            mastery: successRate,
            unlocked: successRate > 0 || classification === "Core Concept",
            attempts: masteryInfo.total_attempts || 0,
            successful: masteryInfo.successful_attempts || 0,
          };
        });

      tierData[classification] = nodeTags;
    });

    return {
      focusTags: currentTierData.focusTags || [],
      tierData,
      masteryData: tagMastery,
    };
  } catch (error) {
    console.error("❌ Error getting Strategy Map data:", error);
    throw error;
  }
};

// Initialize database and onboarding during extension installation
export const initializeInstallationOnboarding = async function() {
  try {
    console.log("🎯 Installation onboarding: Starting database initialization...");

    try {
      await chrome.action.setBadgeText({ text: '...' });
      await chrome.action.setBadgeBackgroundColor({ color: '#FFA500' });
      await chrome.action.setTitle({ title: 'CodeMaster - Setting up database...' });
    } catch (badgeError) {
      console.warn("⚠️ Could not set initial loading badge:", badgeError);
    }

    const result = await onboardUserIfNeeded();

    if (result.success) {
      await StorageService.set('installation_onboarding_complete', {
        completed: true,
        timestamp: new Date().toISOString(),
        version: chrome.runtime.getManifest().version
      });

      try {
        await chrome.action.setBadgeText({ text: '' });
        await chrome.action.setTitle({ title: 'CodeMaster - Algorithm Learning Assistant' });
      } catch (badgeError) {
        console.warn("⚠️ Could not clear loading badge:", badgeError);
      }

      console.log("✅ Installation onboarding completed successfully");
      if (result.warning) {
        console.warn("⚠️ Installation onboarding completed with warnings:", result.message);
      }
    } else {
      console.error("❌ Installation onboarding failed:", result.message);

      try {
        await chrome.action.setBadgeText({ text: '!' });
        await chrome.action.setBadgeBackgroundColor({ color: '#FF0000' });
        await chrome.action.setTitle({ title: 'CodeMaster - Setup failed. Click to try again.' });
      } catch (badgeError) {
        console.warn("⚠️ Could not set error badge:", badgeError);
      }
    }

  } catch (error) {
    console.error("❌ Error during installation onboarding:", error);

    await StorageService.set('installation_onboarding_complete', {
      completed: true,
      timestamp: new Date().toISOString(),
      version: chrome.runtime.getManifest().version,
      error: error.message
    });

    try {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setTitle({ title: 'CodeMaster - Algorithm Learning Assistant' });
    } catch (badgeError) {
      console.warn("⚠️ Could not clear badge after error:", badgeError);
    }

    console.warn("⚠️ Installation onboarding marked complete despite error to avoid blocking extension");
  }
};

// Initialize the complete consistency system
export const initializeConsistencySystem = function() {
  try {
    console.log("🔧 Initializing system (automatic cleanup disabled per Issue #193)...");
    console.log("🚀 Starting installation-time onboarding...");
    initializeInstallationOnboarding();
    console.log("✅ System initialization complete");
  } catch (error) {
    console.error("❌ Error initializing system:", error);
    console.warn("⚠️ Some features may not work properly");
  }
};

// Background script health monitoring
export const createBackgroundScriptHealth = (activeRequests, requestQueue, isProcessingRef) => ({
  startTime: Date.now(),
  requestCount: 0,
  timeoutCount: 0,

  recordRequest() {
    this.requestCount++;
  },

  recordTimeout(duration) {
    this.timeoutCount++;
    console.warn(`⏰ Request timeout recorded: ${duration}ms (total timeouts: ${this.timeoutCount})`);
  },

  emergencyReset() {
    this.startTime = Date.now();
    this.requestCount = 0;
    this.timeoutCount = 0;
    console.info("🔄 Background script health monitor reset");
  },

  getHealthReport() {
    const uptime = Date.now() - this.startTime;
    return {
      uptime,
      requestCount: this.requestCount,
      timeoutCount: this.timeoutCount,
      activeRequests: Object.keys(activeRequests).length,
      queueLength: requestQueue.length,
      isProcessing: isProcessingRef.value
    };
  }
});

const FSRS_MIGRATION_KEY = 'fsrs_migration_v1';

// One-time replay of every problem's attempt history through FSRS. Backs up the
// problems store first. Not run at startup: run previewFsrsMigration() from the
// service worker console, check the numbers, then run runFsrsMigration().
export const runFsrsMigration = async () => {
  const migrationStatus = await StorageService.get(FSRS_MIGRATION_KEY);
  if (migrationStatus?.completed) {
    console.log("✅ FSRS migration already completed, skipping");
    return { skipped: true };
  }

  console.log("🔄 Starting FSRS migration (backing up problems first)...");
  await backupIndexedDB(['problems']);
  await updateProblemsWithAttemptStats();
  await StorageService.set(FSRS_MIGRATION_KEY, {
    completed: true,
    timestamp: new Date().toISOString()
  });
  console.log("✅ FSRS migration completed");
  return { skipped: false };
};

// Runs on extension install/update. Users updating from the pre-FSRS build carry
// the old scheduler's unitless stability, so replay their history once. A fresh
// install has nothing to replay and is marked done so a later update can't
// re-run it. Never throws: a failed migration must not break startup, and the
// flag stays unset so the next update retries.
export const migrateFsrsOnInstallOrUpdate = async (reason) => {
  try {
    if (reason === 'install') {
      await StorageService.set(FSRS_MIGRATION_KEY, {
        completed: true,
        timestamp: new Date().toISOString(),
        fresh_install: true
      });
      return { skipped: true };
    }
    if (reason === 'update') return await runFsrsMigration();
    return { skipped: true };
  } catch (error) {
    console.error("❌ FSRS migration failed (will retry on next update):", error);
    return { skipped: true, error: error.message };
  }
};

// Console access from the service worker: previewFsrsMigration() and
// traceFsrsProblem(leetcodeId) are read-only.
export const registerFsrsMigrationTools = () => {
  globalThis.previewFsrsMigration = previewFsrsMigration;
  globalThis.traceFsrsProblem = traceFsrsProblem;
  globalThis.runFsrsMigration = runFsrsMigration;
};

// Console access from the service worker: previewNodeRelationships() is
// read-only; rebuildNodeRelationships() replaces the stored strengths.
export const registerNodeRelationshipTools = () => {
  globalThis.previewNodeRelationships = previewNodeRelationships;
  globalThis.rebuildNodeRelationships = rebuildNodeRelationships;
};

// Setup development testing functions
export const setupDevTestFunctions = (services) => {
  if (process.env.NODE_ENV !== 'production') {
    globalThis.testSimple = function() {
      console.log('✅ Simple test function works!');
      return { success: true, message: 'Simple test completed' };
    };

    globalThis.testAsync = function() {
      console.log('✅ Async test function works!');
      return { success: true, message: 'Async test completed' };
    };

    // Expose core services globally for testing access
    Object.entries(services).forEach(([name, service]) => {
      globalThis[name] = service;
    });

    console.log('🧪 Test functions available:', {
      testSimple: typeof globalThis.testSimple,
      testAsync: typeof globalThis.testAsync
    });
  }
};
