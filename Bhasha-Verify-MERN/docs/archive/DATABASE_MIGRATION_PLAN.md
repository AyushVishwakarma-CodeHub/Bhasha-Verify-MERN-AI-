# Bhasha-Verify Database Migration Plan (Phase 6B)

## 1. Purpose & Scope

This document defines the read-only assessment, architecture, validation gates, and cutover procedure for migrating legacy Aiven MySQL data (`database/schema.sql`) from the PHP Bhasha-Verify prototype into the production MERN MongoDB data store inside `Bhasha-Verify-MERN/`.

> [!IMPORTANT]
> Phase 6B is **strictly read-only** against existing databases. No live MySQL query execution, MongoDB production write, or cutover is performed until explicit Phase 6C authorization is granted.

---

## 2. Legacy MySQL Schema Inspection Findings

Based on static inspection of `database/schema.sql`, `models/UserModel.php`, `models/MessageModel.php`, `controllers/ScanController.php`, `services/RAGService.php`, and `index.php`:

1. **Existing Tables (`2` total)**:
   - `users`:
     - Primary Key: `id INT AUTO_INCREMENT`
     - Columns: `full_name VARCHAR(100) NOT NULL`, `email VARCHAR(150) NOT NULL UNIQUE`, `password_hash VARCHAR(255) NOT NULL`, `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
     - Explicit Indexes: `PRIMARY (id)`, `UNIQUE (email)`
   - `scans`:
     - Primary Key: `id INT AUTO_INCREMENT`
     - Foreign Key: `user_id INT NULL REFERENCES users(id) ON DELETE CASCADE`
     - Columns: `original_message TEXT NOT NULL`, `risk_level ENUM('Scam', 'Suspicious', 'Safe') NOT NULL`, `probability DECIMAL(5,2) NOT NULL`, `analysis_data JSON NOT NULL`, `source ENUM('text', 'audio') DEFAULT 'text'`, `scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
     - Explicit Indexes: `PRIMARY (id)`, implicit FK index on `user_id`; **missing** composite indexes on `(user_id, scanned_at)`, `risk_level`, `source`.

2. **Implicit / Overloaded Patterns Discovered in PHP Code**:
   - **Account Deletion Sentinels Inside `scans`**: `POST /api/user/request-delete` in legacy `index.php` inserts a synthetic scan row into `scans` whose `original_message` begins with `"SYSTEM ALERT: USER REQUESTED ACCOUNT DELETION. Please review and delete user ID: <id>"`, `risk_level = 'Scam'`, and `probability = 100`.
   - **WhatsApp Audio Transcripts Prefixed Inside `original_message`**: `POST /api/webhook/whatsapp` sets `source = 'audio'` and prepends `"AUDIO_TRANSCRIPT: "` to `original_message` while leaving `user_id = NULL`.
   - **Google SSO Dummy Password Hashes**: `UserModel::authenticateGoogleUser()` inserts a random 16-byte hex `PASSWORD_BCRYPT` hash for new Google SSO users with no column distinguishing Google accounts from local accounts.
   - **Hardcoded Admin Identity**: Admin access relied on an in-memory allowlist (`$ADMIN_EMAILS = ['ayushvishwakarmadto29@gmail.com']`) matched against an unauthenticated `?admin_email=` query parameter or POST body field rather than database roles.
   - **Unredacted Sensitive PII**: Raw user messages containing OTPs, phone numbers, Aadhaar digits, and bank/card numbers were stored directly in `scans.original_message`.
   - **Local IST Wall-Clock Strings**: `index.php` sets `date_default_timezone_set('Asia/Kolkata')` and PHP models write `date('Y-m-d H:i:s')` strings, meaning naive datetime exports represent `+05:30` IST rather than UTC.
   - **Unbacked Collections**: Legacy MySQL contains **no tables** for `DeletionRequest`, `OfficialTemplate` (hardcoded 3-item array in `RAGService.php`), `ExperimentLog`, or `WebhookEvent`.

---

## 3. Target MongoDB Collection Overview

Target Mongoose models reside in `Bhasha-Verify-MERN/server/src/models/`:

| Target Collection / Model | Legacy Source | Migration Strategy |
| --- | --- | --- |
| `users` (`User`) | `users` table | Migrate all valid user records; preserve `legacyMysqlId`; map bcrypt hashes; derive `accountStatus`; assign `role` only via explicit allowlist. |
| `scans` (`Scan`) | `scans` table (excluding deletion sentinels) | Migrate analytical scan rows; strip `'AUDIO_TRANSCRIPT: '` prefix into `transcription`; apply `redactSensitivePii()`; compute `messageHash`; map `analysis_data` JSON cleanly. |
| `deletionrequests` (`DeletionRequest`) | `scans` rows matching `SYSTEM ALERT: USER REQUESTED ACCOUNT DELETION*` | Extract sentinel rows **out of `scans`** and insert as normalized `pending` DPDP deletion requests referencing the migrated `User._id`. |
| `officialtemplates` (`OfficialTemplate`) | None in MySQL (legacy PHP hardcoded 3 sample patterns) | Do **not** migrate legacy mock array; seed from curated `ai-service/app/data/official_advisories.json` when synchronizing advisories. |
| `experimentlogs` (`ExperimentLog`) | None in MySQL | Starts empty (`0` rows migrated); populated exclusively by Phase 4 scientific evaluation workflows. |
| `webhookevents` (`WebhookEvent`) | None in MySQL | Starts empty (`0` rows migrated); transient 24h TTL idempotency cache for Twilio WhatsApp webhooks. |

---

## 4. Architecture & Execution Workflow

Migration tooling is implemented in:
- `Bhasha-Verify-MERN/server/src/migration/mysqlToMongoMapper.js` — Zod row validation, PII redaction, timezone parsing (`+05:30` -> UTC), sentinel routing, safe `analysis_data` JSON recovery.
- `Bhasha-Verify-MERN/server/src/migration/migrator.js` — Batch processor (`dryRun: true` default), non-destructive duplicate detection, idempotency via `legacyMysqlId` + natural keys, and `verifyMigrationIntegrity()`.
- `Bhasha-Verify-MERN/server/src/scripts/migrateMysqlToMongo.js` — CLI entrypoint requiring both `--execute` and `--confirm=CONFIRM_MYSQL_TO_MONGODB_MIGRATION` before any MongoDB write is permitted.

### High-Level Cutover Phases
1. **Maintenance / Read-Only Freeze**: Put legacy PHP API into maintenance read-only mode so no new `users` or `scans` rows are written during snapshot export.
2. **Encrypted Read-Only Export**: Export Aiven MySQL `users` and `scans` over TLS-verified read-only connection (`--single-transaction`) to an encrypted local staging snapshot JSON.
3. **Sync MongoDB Indexes**: Run `Model.syncIndexes()` against target Atlas cluster (note `autoIndex` is disabled in `NODE_ENV=production`).
4. **Dry-Run Validation**: Run `migrateMysqlToMongo.js` (default dry-run) against staging/production target to review valid, duplicate, rejected, sentinel, and malformed JSON counts.
5. **Explicit Confirmed Execution**: Execute batch migration with `--execute --confirm=CONFIRM_MYSQL_TO_MONGODB_MIGRATION` and capture structured JSON migration + integrity reports.
6. **Post-Migration Verification & Traffic Switch**: Run `verifyMigrationIntegrity()`, test representative login + scan history reads in MERN staging, then flip frontend/webhook DNS to MERN services while keeping MySQL read-only during fallback window.

