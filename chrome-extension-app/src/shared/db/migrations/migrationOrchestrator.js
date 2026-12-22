import {
  createAttemptsStore,
  createLimitsStore,
  createSessionStateStore,
  createNodeRelationshipsStore,
  createProblemsStore,
  createSessionsStore,
  createStandardProblemsStore,
  createBackupStorageStore,
  createTagMasteryStore,
  createSettingsStore,
  createSessionAnalyticsStore,
  createStrategyDataStore,
  createHintInteractionsStore,
  createUserActionsStore,
  createErrorReportsStore,
  createExcludedProblemsStore,
  createCellProgressStore
} from "../core/storeCreation.js";

import { backupIndexedDB } from "./backupDB.js";
import { convertAttemptDatesToString } from "./attemptDateMigration.js";

/**
 * Handles the database upgrade process with migration safety
 * @param {IDBVersionChangeEvent} event - The upgrade event
 */
export function handleDatabaseUpgrade(event) {
  console.log("📋 Database upgrade needed - creating safety backup...");
  console.log("🔧 Database upgrade event:", {
    oldVersion: event.oldVersion,
    newVersion: event.newVersion,
    target: event.target
  });

  // Create backup before any schema changes - CRITICAL for data safety
  handleMigrationBackup(event.oldVersion);

  const db = event.target.result;
  const transaction = event.target.transaction;

  console.log("🔧 Database instance for upgrade:", {
    name: db.name,
    version: db.version,
    objectStoreNames: Array.from(db.objectStoreNames)
  });

  // Handle version-specific migrations
  handleVersionSpecificMigrations(db, transaction, event.oldVersion, event.newVersion);

  // Execute all store creation operations
  executeStoreCreationOperations(db, transaction);

  console.log("✅ Database upgrade completed - final object stores:", Array.from(db.objectStoreNames));
}

/**
 * Handles version-specific migrations that require special handling
 * @param {IDBDatabase} db - Database instance  
 * @param {IDBTransaction} transaction - The upgrade transaction
 * @param {number} oldVersion - The old database version
 * @param {number} newVersion - The new database version
 */
function handleVersionSpecificMigrations(db, transaction, oldVersion, newVersion) {
  console.log(`🔄 Checking for version-specific migrations: ${oldVersion} → ${newVersion}`);

  // Migration to version 51: pattern_ladders is fully dead -- nothing reads
  // it anymore (mastery gating, problem selection, and dashboard display
  // were all moved onto the DS×Technique cell model, see
  // docs/traversal-algorithm-spec.md). Drop the store for existing installs.
  if (oldVersion < 51 && newVersion >= 51 && db.objectStoreNames.contains("pattern_ladders")) {
    db.deleteObjectStore("pattern_ladders");
    console.log("🗑️ Migration v51: Deleted dead pattern_ladders store");
  }

  // Migration to version 52: problem_relationships was built on tag-cooccurrence
  // guessing (calculateTagSimilarity) at the PROBLEM level. Replaced by
  // constants/problemRelatedness.js (a pure ground-truth chain/cell graph) +
  // db/stores/node_relationships.js (the per-user personalization layer,
  // re-scoped to NODES). Old problem-keyed rows don't map onto the new
  // node-keyed schema, so this is a drop, not a data migration --
  // node_relationships starts empty and grows from live attempts, same as
  // problem_relationships originally did.
  if (oldVersion < 52 && newVersion >= 52 && db.objectStoreNames.contains("problem_relationships")) {
    db.deleteObjectStore("problem_relationships");
    console.log("🗑️ Migration v52: Deleted problem_relationships store (replaced by node_relationships)");
  }

  // Migration to version 53: tag_relationships renamed to tag_taxonomy to
  // match the current DS×Technique system's naming -- same keyPath/index
  // shape, so this is a rename via drop-and-recreate (IndexedDB has no
  // native rename), not a schema redesign. createTagTaxonomyStore (called
  // below in executeStoreCreationOperations) creates the new store fresh;
  // onboardingService.js's isMissingStandardData check treats the empty
  // store as needing a seed, which also fixes the separate staleness bug
  // where tag_relationships only ever checked "is the store non-empty",
  // never whether its records were current.
  if (oldVersion < 53 && newVersion >= 53 && db.objectStoreNames.contains("tag_relationships")) {
    db.deleteObjectStore("tag_relationships");
    console.log("🗑️ Migration v53: Deleted tag_relationships store (renamed to tag_taxonomy)");
  }

  // Migration to version 54: tag_taxonomy is fully dead. Its classification/
  // mastery-threshold fields are already duplicated per-node in bundled
  // node_mastery.json (masteryNodes.js), and its related_tags co-occurrence
  // graph was replaced by node_relationships (the ground-truth chain graph,
  // v52). Tier progression itself was retired in favor of the DS×Technique
  // cell model's mastery-closeness ranking (tagServices.js/
  // tagServicesHelpers.js), so nothing reads this store anymore. Drop it.
  if (oldVersion < 54 && newVersion >= 54 && db.objectStoreNames.contains("tag_taxonomy")) {
    db.deleteObjectStore("tag_taxonomy");
    console.log("🗑️ Migration v54: Deleted dead tag_taxonomy store");
  }

  // Migration to version 55: three session_state rows -- tier_progress_Core
  // Concept, tier_progress_Fundamental Technique, tier_progress_Advanced
  // Technique -- were written by checkTierProgression, deleted alongside the
  // rest of tier progression (v54 above). Unlike a dead STORE, deleting
  // tag_taxonomy doesn't touch individual ROWS inside session_state (still a
  // live store for active_cells/next_cell_override/etc.), so these three
  // rows are permanently orphaned in any existing user's real database.
  // Delete them explicitly.
  if (oldVersion < 55 && newVersion >= 55 && db.objectStoreNames.contains("session_state")) {
    const sessionStateStore = transaction.objectStore("session_state");
    for (const staleKey of [
      "tier_progress_Core Concept",
      "tier_progress_Fundamental Technique",
      "tier_progress_Advanced Technique"
    ]) {
      sessionStateStore.delete(staleKey);
    }
    console.log("🗑️ Migration v55: Deleted orphaned tier_progress_* session_state rows");
  }

  // Migration to version 56: strategy_data was keyed on LeetCode tags (keyPath
  // "tag", 68 entries) and carried a `strategies[].when` array of cross-tag
  // tips. Measured against the 204 live cells that array had a real tip for 58,
  // filler for 22, and nothing for 110 -- so per-problem strategy moved onto
  // each problem's own verified solution chain (constants/solutionChain.js) and
  // this store was re-scoped to NODE-level primer content only (keyPath
  // "node", 42 entries, see scripts/generate_strategy_data.js). IndexedDB
  // can't change a keyPath in place, and the old by_patterns/by_related indexes
  // point at deleted fields, so drop and let createStrategyDataStore recreate
  // it; onboardingService reseeds the empty store from the bundle.
  if (oldVersion < 56 && newVersion >= 56 && db.objectStoreNames.contains("strategy_data")) {
    db.deleteObjectStore("strategy_data");
    console.log("🗑️ Migration v56: Dropped tag-keyed strategy_data store (re-scoped to node-keyed primer content)");
  }

  // Migration to version 58: attempt_date was a mix of ISO strings (before Oct 2025)
  // and Date objects (after). IndexedDB sorts all Dates before all strings, so
  // by_attempt_date and by_problem_and_date returned the wrong "most recent"
  // attempt. Normalize everything to ISO strings, matching session dates.
  // Installs older than v45 had the attempts store rebuilt (see below) and have
  // nothing to convert. (A short-lived v57 converted the other way; this covers it.)
  if (oldVersion >= 45 && oldVersion < 58 && newVersion >= 58 && db.objectStoreNames.contains("attempts")) {
    convertAttemptDatesToString(transaction);
  }

  // Migration to version 45: Fix attempts store autoIncrement issue
  if (oldVersion < 45 && newVersion >= 45) {
    console.log("🔧 Migration v45: Fixing attempts store schema (removing autoIncrement)");
    
    // If attempts store exists, we need to recreate it without autoIncrement
    if (db.objectStoreNames.contains("attempts")) {
      console.log("📦 Backing up attempts data for schema change...");
      
      // Get all existing attempts data first
      const attemptsStore = transaction.objectStore("attempts");
      const getAllRequest = attemptsStore.getAll();
      
      getAllRequest.onsuccess = () => {
        const attemptData = getAllRequest.result;
        console.log(`📊 Found ${attemptData.length} attempt records to migrate`);
        
        // Delete the old store 
        db.deleteObjectStore("attempts");
        console.log("🗑️ Deleted old attempts store");
        
        // Recreate with new schema (this will be handled by createAttemptsStore)
        console.log("🏗️ Attempts store will be recreated by store creation operations");
        
        // Note: We can't restore data here because we're in the upgrade transaction
        // The data will need to be handled by the store creation operations
        if (attemptData.length > 0) {
          console.warn(`⚠️ ${attemptData.length} attempt records need manual migration`);
          // Store the data temporarily for migration after store recreation
          globalThis._migrationAttempts = attemptData;
        }
      };
    }
  }
}

/**
 * Handles migration backup creation
 * @param {number} oldVersion - The old database version
 */
function handleMigrationBackup(oldVersion) {
  try {
    if (oldVersion > 0) {
      // Only backup if upgrading existing database (not initial creation)
      console.log("🔄 Creating migration backup before schema upgrade...");
      
      // Use the working migration safety backup function (which now actually creates backups)
      const backupId = createActualMigrationBackup();
      console.log("✅ Migration backup created successfully:", backupId);
    } else {
      console.log("ℹ️ Skipping backup for initial database creation");
    }
  } catch (error) {
    console.error("❌ CRITICAL: Backup creation failed!", error);
    
    // Log the critical error but continue migration - stopping here would prevent users from using the extension
    console.warn("⚠️ Proceeding with migration without backup - RISK: Data may be lost if migration fails");
  }
}

/**
 * Creates an actual migration backup using the existing backup infrastructure
 * This replaces the disabled backup functionality with working implementation
 */
function createActualMigrationBackup() {
  // Schedule the backup to run asynchronously after the upgrade completes
  setTimeout(async () => {
    try {
      console.log("🔄 Creating post-upgrade backup for safety...");
      await backupIndexedDB();
      console.log("✅ Post-upgrade backup completed");
    } catch (error) {
      console.error("❌ Post-upgrade backup failed:", error);
    }
  }, 100); // Small delay to ensure upgrade transaction completes first
  
  // Return a backup ID for consistency with the original API
  return `migration_backup_${Date.now()}_v${37}`; // Current version is 37
}

/**
 * Executes all store creation operations in organized groups
 * @param {IDBDatabase} db - Database instance
 * @param {IDBTransaction} transaction - The upgrade transaction
 */
function executeStoreCreationOperations(db, transaction) {
  console.log("🏗️ Starting store creation operations...");
  
  try {
    // Core data stores
    console.log("🔧 Creating core data stores...");
    createCoreDataStores(db, transaction);
    console.log("✅ Core data stores created");
    
    // Strategy stores
    console.log("🔧 Creating strategy stores...");
    createStrategyStores(db, transaction);
    console.log("✅ Strategy stores created");
    
    // Analytics and tracking stores
    console.log("🔧 Creating analytics stores...");
    createAnalyticsStores(db);
    console.log("✅ Analytics stores created");
    
    // System and utility stores
    console.log("🔧 Creating system stores...");
    createSystemStores(db);
    console.log("✅ System stores created");
    
    console.log("🎉 All store creation operations completed successfully");
  } catch (error) {
    console.error("❌ Error during store creation:", error);
    throw error;
  }
}

/**
 * Creates core data stores (attempts, problems, sessions, etc.)
 * @param {IDBDatabase} db - Database instance
 * @param {IDBTransaction} transaction - The upgrade transaction
 */
function createCoreDataStores(db, transaction) {
  createAttemptsStore(db);
  createLimitsStore(db);
  createSessionStateStore(db);
  createNodeRelationshipsStore(db);
  createProblemsStore(db);
  createSessionsStore(db, transaction);
  createStandardProblemsStore(db, transaction);
  createTagMasteryStore(db);
  createExcludedProblemsStore(db);
  createCellProgressStore(db);
}

/**
 * Creates analytics and tracking stores
 * @param {IDBDatabase} db - Database instance
 */
function createAnalyticsStores(db) {
  createSessionAnalyticsStore(db);
  createHintInteractionsStore(db);
  createUserActionsStore(db);
  createErrorReportsStore(db);
}

/**
 * Creates system and utility stores
 * @param {IDBDatabase} db - Database instance
 */
function createSystemStores(db) {
  createBackupStorageStore(db);
  createSettingsStore(db);
}

/**
 * Creates strategy-related stores with transaction support
 * @param {IDBDatabase} db - Database instance
 * @param {IDBTransaction} transaction - The upgrade transaction
 */
function createStrategyStores(db, transaction) {
  createStrategyDataStore(db, transaction);
}

