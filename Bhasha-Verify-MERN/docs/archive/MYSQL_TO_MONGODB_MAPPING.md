# MySQL to MongoDB Field Mapping Specification

## 1. ID Conversion & Relationship Strategy

- Legacy MySQL integer primary keys (`INT AUTO_INCREMENT`) are **never** converted into synthetic 24-hex ObjectIds.
- Every migrated `User` and `Scan` receives a genuine MongoDB `ObjectId` (`_id`) and preserves its origin key in `legacyMysqlId` (`Number`, `select: false`).
- During batch migration (`migrator.js`):
  1. `users` are processed first to build an in-memory lookup map (`legacyUserId -> { mongoId, email }`), resolving against both newly prepared users and pre-existing MongoDB `User` documents matched by `email` or `legacyMysqlId`.
  2. `scans` (`user_id !== null`) resolve `userId` via `legacyUserId`. Non-null `user_id` values missing from `users` are **rejected as orphan FK errors** and logged without failing the entire batch. Anonymous/WhatsApp scans with `user_id === null` preserve `userId: null`.
  3. Deletion sentinel scans (`SYSTEM ALERT: USER REQUESTED ACCOUNT DELETION...`) resolve both `userId` (`ObjectId`) and `userEmail` from the mapped user map before creating `DeletionRequest` documents.

---

## 2. Collection-by-Collection Field Mapping

### A. `users` (MySQL) -> `User` (MongoDB)

| MySQL Column | Type | MongoDB Field | Type / Rule | Transformation & Edge Case Handling |
| --- | --- | --- | --- | --- |
| *(generated)* | — | `_id` | `ObjectId` | Newly generated ObjectId |
| `id` | `INT` | `legacyMysqlId` | `Number` (`select: false`) | Stored for idempotent re-runs & traceability |
| `full_name` | `VARCHAR(100)` | `fullName` | `String` (2..120 chars) | `.trim()`; row rejected if `< 2` chars |
| `email` | `VARCHAR(150)` | `email` | `String` (`unique`, lowercase) | `.trim().toLowerCase()`; Zod email validated |
| `password_hash` | `VARCHAR(255)` | `passwordHash` | `String` (`select: false`) | Validated against `/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/`. Plaintext or non-bcrypt strings **strictly rejected**. |
| *(PHP hardcoded)* | — | `role` | `'user' \| 'admin'` | Defaults to `'user'`; `'admin'` assigned **only** if email is explicitly passed in `--admin-emails` allowlist during migration |
| *(absent in MySQL)* | — | `authProvider` | `'local' \| 'google'` | Defaults to `'local'`. Note: legacy Google users had a random bcrypt hash stored; when they sign in via Google OAuth in MERN, `authenticateGoogleUser()` links their `googleId` automatically. |
| *(absent in MySQL)* | — | `googleId` | `String \| null` (`sparse`) | `null` initially |
| *(derived)* | — | `accountStatus` | `'active' \| 'deletion_requested' \| 'suspended'` | Set to `'deletion_requested'` if a deletion sentinel row exists in `scans` for `user.id`, else `'active'` |
| *(absent in MySQL)* | — | `refreshTokens` | `[RefreshTokenSubDoc]` | `[]` (legacy app was stateless; users re-authenticate cleanly) |
| `created_at` | `TIMESTAMP` | `createdAt`, `updatedAt` | `Date` (UTC) | Naive `'YYYY-MM-DD HH:MM:SS'` parsed with configurable `sourceTimezoneOffset` (`+05:30` default from PHP `Asia/Kolkata`) |

### B. `scans` (MySQL, excluding deletion sentinels) -> `Scan` (MongoDB)

| MySQL Column | Type | MongoDB Field | Type / Rule | Transformation & Edge Case Handling |
| --- | --- | --- | --- | --- |
| *(generated)* | — | `_id` | `ObjectId` | Newly generated ObjectId |
| `id` | `INT` | `legacyMysqlId` | `Number` (`select: false`) | Idempotency tracking key |
| `user_id` | `INT NULL` | `userId` | `ObjectId \| null` | Resolved via `userMapByLegacyId`; `null` preserved for anonymous/WhatsApp scans; missing non-null FK rejected |
| `source` | `ENUM('text','audio')` | `source` | `String` | Preserves `'text'` / `'audio'` (`AUDIO_TRANSCRIPT:` detection extracts audio text) |
| `original_message` | `TEXT` | `originalMessage` | `String` (max 4000) | Strips `'AUDIO_TRANSCRIPT: '` prefix, then applies `redactSensitivePii()` (`[REDACTED_CARD]`, `[REDACTED_ID]`, `[REDACTED_PHONE]`, `[REDACTED_SECRET]`) unless `--retain-raw` is explicitly enabled |
| *(derived)* | — | `messageHash` | `String` (64-hex SHA-256) | Computed from normalized message prior to PII redaction for integrity verification |
| *(derived)* | — | `piiRedacted` | `Boolean` | `true` by default |
| *(derived)* | — | `transcription` | `String \| null` | Populated with redacted transcript when `source === 'audio'` or `AUDIO_TRANSCRIPT:` prefix existed |
| `risk_level` | `ENUM('Scam','Suspicious','Safe')` | `detectionResult` | `String` | Validated directly against allowed enum |
| `probability` | `DECIMAL(5,2)` | `riskScore` | `Number` (0..100) | Coerced and range-validated (`0 <= n <= 100`) |
| `analysis_data` | `JSON` | `engineBreakdown`, `explanations`, `detectedLanguage` | Structured subdocuments | Parsed defensively: malformed JSON increments counter and yields structured `not_operational`/`unavailable` breakdown instead of crashing; `ml` marked `not_operational` honestly; `ai.source === 'fallback'` sets `llm.status = 'unavailable'` |
| `scanned_at` | `TIMESTAMP` | `scannedAt` | `Date` (UTC) | Parsed with `sourceTimezoneOffset` (`+05:30` default) |

### C. Extracted Sentinel Rows (`scans` -> `DeletionRequest`)

Legacy PHP route `POST /api/user/request-delete` stored deletion requests as rows in `scans` starting with `"SYSTEM ALERT: USER REQUESTED ACCOUNT DELETION..."`.
- `user_id` -> `DeletionRequest.userId` (`ObjectId`)
- Matched `User.email` -> `DeletionRequest.userEmail`
- `scanned_at` -> `DeletionRequest.requestedAt`
- `status` -> `'pending'`, `resolvedAt: null`, `resolvedBy: null`
- Enforces `DeletionRequest` partial unique index `{ userId: 1 }` where `status: 'pending'` (secondary sentinel duplicates are skipped safely).

### D. Unbacked Target Collections

- **`OfficialTemplate`**: Not backed by any MySQL table (`RAGService.php` used 3 hardcoded mock objects). Populated separately from verified advisories (`ai-service/app/data/official_advisories.json`).
- **`ExperimentLog`**: Research metrics collection created in MERN Phase 4; no legacy equivalent exists.
- **`WebhookEvent`**: Short-lived (24h TTL) Twilio idempotency store; no legacy equivalent exists.

---

## 3. Password & Authentication Compatibility Verification

- Verified directly against installed `bcryptjs@3.0.2`: `bcrypt.compare(plainPassword, "$2y$10$...")` returns `true` for PHP `PASSWORD_BCRYPT` (`$2y$`) hashes as well as Node `$2a$`/`$2b$` hashes.
- **Security Rules Enforced**:
  - No plaintext password migration path exists (`BCRYPT_HASH_REGEX` is mandatory).
  - Existing MongoDB users matched by email are **never overwritten** (`passwordHash`, `role`, `googleId`, and `refreshTokens` in MongoDB remain authoritative).
  - Legacy Google SSO users who had random dummy bcrypt hashes cannot guess the random password; once logged in via MERN `/api/auth/google`, `authenticateGoogleUser()` verifies Google's ID token and populates `googleId` cleanly.

