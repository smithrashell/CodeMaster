/**
 * Single source of truth for the IndexedDB schema version.
 *
 * Both the production helper (db/index.js) and createDbHelper's default read
 * this. They used to hard-code separate numbers, and the factory's default
 * (47) fell behind: a CodeMaster_test database created by an older build then
 * never upgraded, so stores added since (e.g. node_relationships, v52) were
 * missing and the in-extension tests failed with "object stores was not found".
 *
 * Bump this (not a literal elsewhere) when the schema changes.
 */
// 🆙 Normalized attempt_date to an ISO string on every attempt so the attempts indexes sort consistently
export const DB_VERSION = 58;
