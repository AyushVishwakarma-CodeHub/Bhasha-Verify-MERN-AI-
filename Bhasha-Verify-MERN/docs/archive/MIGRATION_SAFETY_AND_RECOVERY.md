# Migration Safety, Data Integrity & Recovery Guide

## 1. Built-In Safety Guardrails

1. **Dry-Run Default**: `runMysqlToMongoMigration()` defaults `dryRun = true`. It connects only to validate and simulate batch execution (`0` documents inserted).
2. **Dual Confirmation Gate**: Setting `dryRun = false` in code or `--execute` in CLI still throws immediately unless `confirmExecution === 'CONFIRM_MYSQL_TO_MONGODB_MIGRATION'` is explicitly provided.
3. **Read-Only Source Protection**: The migration pipeline accepts an immutable snapshot or read-only DB reader (`SET SESSION TRANSACTION READ ONLY`), issues zero `INSERT`/`UPDATE`/`DELETE` SQL statements, and never modifies MySQL tables.
4. **Zero Overwrite Guarantee**: Before inserting any `User`, `Scan`, or `DeletionRequest`, `migrator.js` checks MongoDB for existing `legacyMysqlId` or natural keys (`email` for `User`, pending `{ userId, status: 'pending' }` for `DeletionRequest`). Pre-existing MongoDB documents are skipped and logged as `skipped_existing_destination`.
5. **PII-Safe Logging**: Migration audit logs mask email addresses (`a***h@example.com`), omit `passwordHash`, omit raw messages, and omit database credentials. Legacy scan texts run through `redactSensitivePii()` before insertion.

---

## 2. Data Integrity Verification Checklist

`verifyMigrationIntegrity(sourceSnapshot)` runs the following deterministic checks against MongoDB:

1. **Record Count Reconciliation**:
   - Compares `sourceCounts.users` vs `migratedUsers + skippedDuplicates + rejectedInvalid`.
   - Separates `sourceCounts.standardScans` from `sourceCounts.deletionSentinels` and compares against `migratedScans` and `pendingDeletionRequests`.
2. **Unique Email Invariant**: Aggregates `User` by lowercase `email` ensuring zero duplicates (`duplicateEmails === 0`).
3. **Scan Ownership Referential Integrity**: Uses `$lookup` on non-null `Scan.userId` ensuring `0` dangling references (`orphanUserOwnedScans === 0`).
4. **Sentinel & Prefix Cleanup**: Verifies `0` legacy `SYSTEM ALERT: USER REQUESTED ACCOUNT DELETION*` rows and `0` uncleaned `AUDIO_TRANSCRIPT:` prefixes remain in `Scan`.
5. **Sensitive Data Handling**: Audits `unredactedLegacyScans` (`piiRedacted === false`) to confirm PII redaction policy compliance.
6. **Timestamp & Malformed JSON Telemetry**: Reports malformed `analysis_data` blobs recovered gracefully and rejects invalid timestamps cleanly before insert.

---

## 3. Idempotency & Failure Recovery Procedure

### Re-Running After Partial Failure
Because MongoDB `User` and `Scan` documents store `legacyMysqlId` and `migrator.js` checks destination state before inserting each batch:
- If Batch *k* fails midway (e.g., transient MongoDB network error or disk limit), earlier committed batches (*0..k-1*) are already safely recorded.
- Resolving the infrastructure fault and re-running the exact same migration command skips all previously inserted `legacyMysqlId` rows cleanly (`skippedDuplicates`) and inserts only remaining records without duplicating users, scans, or deletion requests.

### Rollback Procedure (If Post-Cutover Verification Fails)
Because legacy MySQL remains **unmodified and read-only** throughout migration:
1. Halt MERN write traffic / revert DNS or API routing back to legacy service if cutover has already occurred (within the fallback window before new MERN-native writes diverge).
2. To cleanly remove migrated legacy records from MongoDB without touching newly created native MERN accounts (`legacyMysqlId: null`):
   - Delete migrated scans: `db.scans.deleteMany({ legacyMysqlId: { $ne: null } })`
   - Delete migrated deletion requests created during the failed cutover window (filtering by `reason: /^Migrated legacy DPDP/` and `requestedAt`).
   - Delete migrated users: `db.users.deleteMany({ legacyMysqlId: { $ne: null } })`
3. Inspect `errors[]` from the migration report, fix data anomalies or config flags (such as `sourceTimezoneOffset` or `--admin-emails`), and re-run `--dry-run` before retrying.

---

## 4. Exact Pre-Cutover & Production Migration Steps (Phase 6C Prerequisites)

1. Install MySQL read client (`mysql2`) inside an audited Phase 6C change if streaming directly from Aiven MySQL, **or** export read-only JSON/SQL snapshots via TLS (`mysqldump --single-transaction --ssl-mode=VERIFY_IDENTITY`).
2. Sync MongoDB schema indexes on the target cluster (`await Promise.all([User.syncIndexes(), Scan.syncIndexes(), DeletionRequest.syncIndexes()])`).
3. Run dry-run audit against the exported snapshot:
   ```bash
   node src/scripts/migrateMysqlToMongo.js --source=/secure/path/legacy_export.json --admin-emails=ayushvishwakarmadto29@gmail.com
   ```
4. Inspect JSON `summary`, `errors`, and `integrityReport`; resolve any malformed or orphan-record decisions with the project owner.
5. Execute live migration with explicit confirmation:
   ```bash
   node src/scripts/migrateMysqlToMongo.js --source=/secure/path/legacy_export.json --admin-emails=ayushvishwakarmadto29@gmail.com --execute --confirm=CONFIRM_MYSQL_TO_MONGODB_MIGRATION
   ```
6. Confirm `integrityReport.passed === true`, verify authentication for sample local & Google accounts, keep Aiven MySQL in read-only archival backup state until retention sign-off, and shred local temporary export files securely.

