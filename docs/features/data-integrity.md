# Data Integrity

**Status: not wired in.** The extension has a set of schemas and a validator for its IndexedDB records, but nothing in the running extension calls them. There is no integrity dashboard. This page describes what exists so nobody assumes it protects user data.

## What exists

`src/shared/utils/dataIntegrity/`

| File | What it holds |
|---|---|
| `DataIntegritySchemas.js` | One class that maps a store name to its schema (`getStoreSchema`, `getAllSchemas`, `getStoreNames`) and to its referential constraints |
| `schemas/CoreStoreSchemas.js` | Schemas for `problems`, `attempts`, `sessions`, `tag_mastery`, `standard_problems`, `cell_progress`, `settings`, `session_state` |
| `schemas/SystemStoreSchemas.js`, `AnalyticsSchemas.js`, `RelationshipSchemas.js` | `limits`, `backup_storage`, `session_analytics`, `strategy_data`, `node_relationships` |
| `schemas/ReferentialConstraints.js` | Foreign-key style rules, for example `attempts.problem_id` must match a `problems.leetcode_id` |
| `SchemaValidator.js` (+ `Core`, `Helpers`) | `validateData(storeName, record)` and `validateBatch(storeName, records)`, returning errors and warnings, plus performance counters |

`src/shared/services/dataIntegrity/` has two helper files for an orchestrated check (schema pass, referential pass, business-logic pass, storage health). It is the front half of a service that was never finished.

## Why it does nothing today

- **No callers.** Searching `src/` outside tests finds no import of the validator, the schemas or the check helpers.
- **Broken imports.** `SchemaValidator.js` imports `../../services/ErrorReportService.js` and `../logger.js`, and `integrityCheckHelpers.js` imports `./ReferentialIntegrityService.js`. None of those paths exist (the real ones are `shared/services/monitoring/ErrorReportService.js` and `shared/utils/logging/logger.js`, and the referential service is gone). The validator unit tests pass only because they `jest.mock` the missing paths. Importing the validator from real code would fail the build.
- **Missing pieces.** There is no `DataIntegrityDashboard`, no `components/monitoring/` folder, no repair logic, and no message the dashboard could send.

The schemas themselves are kept in step with the data model. The last change added the FSRS fields to the `problems` schema, and it is the schemas that have value if you decide to finish this.

## What actually protects data today

- **Schema versioning and migrations** in `shared/db/` (`DB_VERSION`, `storeCreation.js`). See [Database schema](../architecture/database-schema.md).
- **Backup before risky changes.** The FSRS migration backs up first. Users can back up and restore from Settings (messages in the [message reference](../api/messages-api.md)).
- **Atomic session creation**, so there is never more than one in-progress session per type. See [Session management](../architecture/session-management.md).
- **Storage health summary** in Settings (`StorageHealthSummary.jsx`, built on `shared/utils/storage/storageHealth.js`). It reports storage usage, not record validity.

## If you want to finish it

1. Fix the three import paths and delete the `jest.mock` workarounds in `SchemaValidator.real.test.js`.
2. Write the missing referential service, or drop the referential pass.
3. Add a handler in `dashboardHandlers.js` that runs a check and returns a report, and document it in the message reference.
4. Decide whether it is read-only reporting or may repair, and start with reporting.

Or delete the folder. Nothing depends on it.

---

**Related:** [Database API](../api/database-api.md) · [Database schema](../architecture/database-schema.md)
