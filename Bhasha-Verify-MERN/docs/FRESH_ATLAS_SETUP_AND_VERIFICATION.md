# Bhasha-Verify MERN: Fresh MongoDB Atlas Setup & Verification Plan (Plan A)

> [!IMPORTANT]
> Plan A initializes a clean MongoDB Atlas database (`bhasha_verify`) exclusively for the MERN + AI platform without importing legacy MySQL data. Legacy root PHP/React files remain completely untouched.

---

## 1. MongoDB Atlas Connectivity & Network Access Configuration

Empirical read-only diagnostics (`dns.resolveSrv`, IPv4 lookup, and strict `node:tls` handshake on port `27017`) showed:
- Atlas SRV records (`cluster0.6kf7zxg.mongodb.net`) and primary shard IPv4 (`159.41.192.98:27017`) resolve cleanly.
- Strict TLS (`rejectUnauthorized: true`) reaches the Atlas proxy on port `27017` and receives `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` (`SSL alert number 80`), matching Atlas's IP Access List rejection behavior.

### Required MongoDB Atlas Network Access Steps
1. Open **MongoDB Atlas** $\rightarrow$ **Security** $\rightarrow$ **Network Access**.
2. Add your current workstation public IPv4 address (`117.251.86.156/32`, observed at diagnostic time; verify if ISP rotates it) via **+ Add IP Address**.
3. For hosted backend deployment (Render / Railway), configure either static outbound IP allowlisting or Atlas VPC peering (avoid leaving `0.0.0.0/0` open permanently without strict database user scoping + credential rotation).
4. In Atlas **Database Deployment**, confirm `Cluster0` is **Active** (not auto-paused).
5. Rotate the Atlas database password shared previously in chat and update `Bhasha-Verify-MERN/server/.env` (`MONGODB_URI`, `MONGODB_TLS=true`). Never commit `.env` or disable `tlsAllowInvalidCertificates` / `tlsAllowInvalidHostnames`.

---

## 2. Fresh Database Initialization (`initAtlasDatabase.js`)

Application collections and indexes cover all 6 Mongoose models (`server/src/models/`):
1. **`users` (`User`)**: unique `email`, sparse `googleId`, compound `{ role: 1, accountStatus: 1 }`
2. **`scans` (`Scan`)**: `{ messageHash: 1 }`, `{ userId: 1, scannedAt: -1 }`, `{ detectionResult: 1, scannedAt: -1 }`, `{ source: 1, scannedAt: -1 }`
3. **`deletionrequests` (`DeletionRequest`)**: partial unique `{ userId: 1 }` (`status: 'pending'`), `{ status: 1, requestedAt: -1 }`
4. **`webhookevents` (`WebhookEvent`)**: unique `messageSid`, 24h TTL `{ createdAt: 1 }` (`expireAfterSeconds: 86400`)
5. **`experimentlogs` (`ExperimentLog`)**: `{ experimentId: 1, recordedAt: -1 }`, `{ detectionMethod: 1, datasetVersion: 1 }`
6. **`officialtemplates` (`OfficialTemplate`)**: `{ sourceOrganization: 1, category: 1 }`, `{ isActive: 1, language: 1 }`

### Safe Repeatable Commands (Run in `Bhasha-Verify-MERN/server/` After IP Whitelist Fix)
1. **Read-only inspection (`0` writes)**:
   ```bash
   node src/scripts/initAtlasDatabase.js
   ```
2. **Initialize collections & synchronize indexes (idempotent, non-destructive)**:
   ```bash
   node src/scripts/initAtlasDatabase.js --apply --confirm=CONFIRM_FRESH_ATLAS_INIT
   ```

---

## 3. Secure One-Time Admin Provisioning (`provisionAdmin.js`)

Public `POST /api/auth/register` always creates `role: 'user'`. Administrator elevation is restricted strictly to `server/src/scripts/provisionAdmin.js` (`dryRun = true` by default; validates Zod email, `fullName` 2–120 chars, `password` $\ge$ 12 chars with letter + number; masks email in JSON output).

### Procedure (Do Not Run Until Approved)
Set temporary shell env variables (do **not** hardcode in files or shell history if avoidable; clear after execution):
1. **Dry-run check first**:
   ```bash
   ADMIN_EMAIL=your-admin@example.com ADMIN_NAME="Platform Admin" ADMIN_PASSWORD="StrongAdminPassword123!" node src/scripts/provisionAdmin.js
   ```
2. **Execute one-time creation / promotion**:
   ```bash
   ADMIN_EMAIL=your-admin@example.com ADMIN_NAME="Platform Admin" ADMIN_PASSWORD="StrongAdminPassword123!" node src/scripts/provisionAdmin.js --execute --confirm=CONFIRM_PROVISION_ADMIN
   ```

---

## 4. Proposed Removal List (Pending Explicit Review — Not Deleted Yet)

Switching to Plan A renders MySQL migration tooling unnecessary. Below is the complete inventory proposed for cleanup upon your approval:

1. **Migration Runtime Modules (`Bhasha-Verify-MERN/server/src/migration/`)**:
   - `server/src/migration/mysqlToMongoMapper.js`
   - `server/src/migration/mysqlExporter.js`
   - `server/src/migration/migrator.js`
2. **Migration CLI Scripts (`Bhasha-Verify-MERN/server/src/scripts/`)**:
   - `server/src/scripts/exportLegacyMysql.js`
   - `server/src/scripts/migrateMysqlToMongo.js`
3. **Migration Tests (`Bhasha-Verify-MERN/server/tests/`)**:
   - `server/tests/phase6b_migration.test.js`
   - `server/tests/phase6c_readiness.test.js`
4. **Optional Transitive/Untracked Dependency (`mysql2`)**:
   - `server/node_modules/mysql2` (installed locally via `--no-save`; `npm prune` or `npm uninstall --no-save mysql2` cleans it cleanly)
5. **Schema & Config References**:
   - `legacyMysqlId` field & partial unique index in `server/src/models/User.js` and `server/src/models/Scan.js`
   - MySQL export env comments in `server/.env.example` and migration patterns in `.gitignore`
6. **Migration Documentation (`Bhasha-Verify-MERN/docs/`)** *(can either be removed or moved to an archive note)*:
   - `docs/DATABASE_MIGRATION_PLAN.md`
   - `docs/MYSQL_TO_MONGODB_MAPPING.md`
   - `docs/MIGRATION_SAFETY_AND_RECOVERY.md`
   - `docs/CONTROLLED_MIGRATION_RUNBOOK.md`

---

## 5. End-to-End Verification Plan (After Atlas IP Fix, Init & Admin Setup)

| Area | Verification Steps | Pass Criteria |
| --- | --- | --- |
| **User Registration & Login** | `POST /api/auth/register` + `POST /api/auth/login` + `GET /api/auth/me` | `role: 'user'` enforced; bcrypt hash never serialized; duplicate email returns `409` |
| **Google OAuth** | `POST /api/auth/google` with verified Google ID token | Auto-provisions `authProvider: 'google'`, binds `googleId`, sets session cookies |
| **JWT Refresh & CSRF** | `POST /api/auth/refresh` & `/logout` with/without `X-CSRF-Token` + `Origin` | Missing CSRF blocked (`403`); valid refresh rotates `refresh_token`; token reuse revokes family (`401`) |
| **Text & Audio Scanning** | `POST /api/scans/text` & `/api/scans/audio` (WAV/MP3 upload) | PII redacted (`piiRedacted: true`); heuristic/LLM/URL signals fused cleanly; unavailable engines marked transparently |
| **Scan History & Ownership** | `GET /api/scans?page=1&limit=20`, `GET /api/scans/:id` | Paginated results for owner (`200`); cross-user access blocked (`403`) |
| **Admin Dashboard & Analytics** | `GET /api/analytics?scope=global`, `GET /api/admin/users` as user vs admin | Standard users blocked (`403`); admin views global stats & users (`200`) |
| **Account Deletion Requests** | User calls `POST /api/user/request-delete`; admin lists & deletes via `/api/admin/delete-user` | Duplicate pending request blocked by partial index (`409`); deletion removes user + scans transactionally |
| **Python AI Service Integration** | `GET /health`, `POST /analyze/heuristics`, `/analyze/ml`, `/analyze/rag`, `/transcribe` | `X-Internal-Secret` mismatch rejected (`401`); live Node $\leftrightarrow$ FastAPI scan works cleanly |
| **MongoDB Indexes & Isolation** | `node src/scripts/initAtlasDatabase.js` inspect mode | All 6 collections present with exact expected unique, compound, partial, and 24h TTL indexes |

