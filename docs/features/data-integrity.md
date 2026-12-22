# Data Integrity

The extension has **no record validator**. Nothing checks a record against a schema when it is written or on startup. The data model is defined by the code that creates stores and writes records, and documented in [Database schema](../architecture/database-schema.md).

## History

Earlier versions carried a schema validator (`SchemaValidator`, per-store JSON schemas and referential rules) plus the start of an orchestrated integrity check. It was never called by the extension. Its schemas had drifted from the real data (for example integer LeetCode ids where records use UUIDs, ISO strings where records use `Date`, a 0 to 7 box range where boxes run 1 to 8, and `additionalProperties: false` on every record). Its tests passed only because they mocked import paths that did not exist. It was removed in 2.0.0 rather than kept as an unmaintained second copy of the schema.

## What protects data today

- **Schema versioning and migrations** in `shared/db/` (`DB_VERSION`, `storeCreation.js`, `migrations/`). Each upgrade runs once, in order.
- **Backup before risky changes.** The FSRS migration backs up first. Users can back up and restore from Settings (messages in the [message reference](../api/messages-api.md)).
- **Atomic session creation**, so there is never more than one in-progress session per type. See [Session management](../architecture/session-management.md).
- **Defensive writers.** Store helpers normalize what they write (for example `attempt_date` must be a `Date`, titles are lowercased) and strip obsolete fields.
- **Storage health summary** in Settings (`StorageHealthSummary.jsx`, built on `shared/utils/storage/storageHealth.js`). It reports storage usage, not record validity.

## If you want validation again

Start from the real writers, not from a schema written ahead of them. Validate in the store helpers at the write boundary, log and skip on failure rather than throwing, and add a read-only report message to the [message reference](../api/messages-api.md) before anything that repairs data.

---

**Related:** [Database schema](../architecture/database-schema.md) · [Database API](../api/database-api.md)
