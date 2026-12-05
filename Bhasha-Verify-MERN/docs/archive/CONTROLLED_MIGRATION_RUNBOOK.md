# Phase 6C Controlled Database Migration Runbook

## 1. Purpose & Execution State

This runbook governs the controlled migration of historical Bhasha-Verify Aiven MySQL data (`users`, `scans`, and legacy deletion alerts) into MongoDB Atlas inside `Bhasha-Verify-MERN/`.

> [!IMPORTANT]
> Phase 6C preparation is complete. Live Aiven MySQL export and MongoDB Atlas writes **must not run** until real `MYSQL_*`, `MIGRATION_EXPORT_PASSPHRASE`, and `MONGODB_URI` secrets are provided in `server/.env` (excluded from Git) and explicit approval is given to execute.

---

## 2. MongoDB Atlas Configuration Controls

- **Environment Variables**: Credentials are loaded exclusively via Zod-validated `loadEnv()` in `server/src/config/env.js`.
- **TLS & Credential Redaction (`server/src/config/db.js`)**:
  - Remote non-local MongoDB URIs enforce `tls: true`, `tlsAllowInvalidCertificates: false`, `tlsAllowInvalidHostnames: false`.
  - Setting `MONGODB_TLS=false` on a remote URI in `NODE_ENV=production` throws immediately.
  - `redactMongoUriCredentials()` strips `mongodb://user:pass@` / `mongodb+srv://user:pass@` userinfo before emitting connection error logs.
- **Git Exclusion (`Bhasha-Verify-MERN/.gitignore`)**: Excludes `.env`, `server/.env*`, `migration_exports/`, `server/migration_exports/`, `*.enc`, and `*.migration.json`.
- **Atlas Index Readiness**:
  - `User`: unique `email`, `{ role: 1, accountStatus: 1 }`, partial unique `legacyMysqlId` (`$type: 'number'`).
  - `Scan`: `{ userId: 1, scannedAt: -1 }`, `{ detectionResult: 1, scannedAt: -1 }`, `{ source: 1, scannedAt: -1 }`, partial unique `legacyMysqlId` (`$type: 'number'`).
  - `DeletionRequest`: partial unique `{ userId: 1 }` (`status: 'pending'`), `{ status: 1, requestedAt: -1 }`.

---

## 3. Read-Only Encrypted MySQL Export Procedure

Implemented in `server/src/migration/mysqlExporter.js` and `server/src/scripts/exportLegacyMysql.js`:

1. **TLS Enforcement**: `buildReadOnlyMysqlConfig()` validates MySQL host/port/db/user/password, loads optional `MYSQL_SSL_CA_PATH`, sets `ssl.rejectUnauthorized = true` (`TLSv1.2+`), and refuses `MYSQL_SSL_REJECT_UNAUTHORIZED=false`.
2. **Read-Only Transaction & SQL Allowlist**: `exportFromMysqlConnection()` enforces `SET SESSION TRANSACTION READ ONLY`, `START TRANSACTION READ ONLY`, strictly allowlisted `SELECT ... ORDER BY id ASC` queries on `users` and `scans`, and `COMMIT`.
3. **AES-256-GCM Encryption**: Snapshots are written strictly encrypted (`writeEncryptedExportFile()`, mode `0o600`) using `scrypt` KDF + 16-byte random salt + 12-byte IV + 16-byte GCM auth tag.

---

## 4. Exact Execution Workflow (Once Approved)

Run inside `Bhasha-Verify-MERN/server/`:

1. Install optional MySQL driver transiently when ready for export:
   ```bash
   npm install --no-save mysql2
   ```
2. Export Aiven MySQL read-only into an encrypted local artifact:
   ```bash
   node src/scripts/exportLegacyMysql.js --out=./migration_exports/legacy_mysql_export.json.enc
   ```
3. Sync target MongoDB Atlas indexes and verify index readiness (requires confirmation token):
   ```bash
   node -e "import('./src/config/env.js').then(async ({loadEnv}) => { const {connectDatabase, disconnectDatabase} = await import('./src/config/db.js'); const {syncMigrationIndexes} = await import('./src/migration/migrator.js'); await connectDatabase(loadEnv()); console.log(JSON.stringify(await syncMigrationIndexes('CONFIRM_MYSQL_TO_MONGODB_MIGRATION'), null, 2)); await disconnectDatabase(); })"
   ```
4. Execute **Dry-Run Validation** (writes 0 records; outputs full `dryRunReport` & `indexReadiness`):
   ```bash
   node src/scripts/migrateMysqlToMongo.js --source=./migration_exports/legacy_mysql_export.json.enc --admin-emails=ayushvishwakarmadto29@gmail.com
   ```
5. Review `dryRunReport` counts (`totalSourceUsers`, `totalSourceScans`, `deletionRequestsIdentified`, `eligibleForMigration`, `duplicateRecords`, `invalidRecords`, `orphanedScanReferences`, `expectedDestinationCounts`).
6. Execute **Live Migration** only after dry-run sign-off:
   ```bash
   node src/scripts/migrateMysqlToMongo.js --source=./migration_exports/legacy_mysql_export.json.enc --admin-emails=ayushvishwakarmadto29@gmail.com --sync-indexes --execute --confirm=CONFIRM_MYSQL_TO_MONGODB_MIGRATION
   ```
7. Confirm `integrityReport.passed === true` and delete `./migration_exports/legacy_mysql_export.json.enc` securely once post-cutover verification passes.

