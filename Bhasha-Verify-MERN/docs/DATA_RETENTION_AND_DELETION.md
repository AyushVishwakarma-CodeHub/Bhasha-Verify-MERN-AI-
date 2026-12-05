# Data Retention & DPDP Account Deletion Workflow

## 1. Purpose
Bhasha-Verify aligns with India's Digital Personal Data Protection (DPDP) Act, 2023 by providing authenticated users a verifiable right to erasure without corrupting cybersecurity scan metrics or administrative audit integrity.

## 2. Deletion Request Lifecycle (Isolated from `scans`)

1. **Submission (`POST /api/user/request-delete`)**:
   - Requires a valid authenticated JWT (`requireAuth`); ownership is derived strictly from `req.user._id`.
   - Inserts a document into the dedicated `deletionRequests` collection (`status: 'pending'`, `requestedAt: Date`).
   - Updates `users.accountStatus` to `'deletion_requested'`.
   - **Isolation Guarantee**: No synthetic alert row is ever written to `scans`. User analytics and threat counts remain unaffected.
   - Partial unique index on `deletionRequests` (`{ userId: 1 }` where `status === 'pending'`) prevents duplicate pending requests (`409`).

2. **Administrative Review (`GET /api/admin/deletion-requests`)**:
   - Strictly protected by `requireAuth` + `requireAdmin` (verified DB-backed `role: 'admin'`).
   - Lists pending, completed, or rejected requests with user metadata.

3. **Execution (`POST /api/admin/delete-user`)**:
   - Protected by `requireAuth` + `requireAdmin`.
   - Enforces **Last Active Administrator Protection**: refuses deletion (`409 LAST_ADMIN_PROTECTED`) if the target user is the sole remaining active `admin`.
   - Permanently deletes all `Scan` records belonging to `targetUserId`.
   - Updates pending `DeletionRequest` documents to `status: 'completed'` with `resolvedAt` and `resolvedBy` (audit trail).
   - Permanently deletes the `User` document from `users`.

## 3. Retention Rules
- **Audio Files**: Transcribed and discarded immediately after processing (no persistent raw audio retention).
- **Refresh Tokens**: Stored only as SHA-256 hashes, capped per user, automatically pruned past 7-day expiry, and immediately revoked upon logout or reuse detection.
- **Research Experiment Logs (`experimentLogs`)**: Strictly separated from `scans` and contain no personal user identifiers.

