# DroidHub Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unspecified Firestore paths are denied by the top-level catch-all rule.
2. **Verified Admin Boundary**: Only the bootstrapped verified admin (`talallabeliwattaresort@gmail.com` with `email_verified == true`) or users with an existing verified document in `/admins/{uid}` can create, update, or delete marketplace applications, versions, artifacts, categories, settings, AAB upload jobs, Google Drive file records, or audit logs.
3. **Public Marketplace Isolation**: Public visitors may only `get` or `list` applications where `published == true`, and subcollection `versions`/`artifacts` only when the parent application document exists and has `published == true` (Master Gate via `get()`). Draft/unpublished applications are invisible to non-admins.
4. **PII & Private Admin Isolation**: `/admins/{adminId}`, `/settings/{settingId}`, `/aab_uploads/{uploadId}`, `/google_drive_files/{fileDocId}`, and `/audit_logs/{logId}` are never readable by public or standard users.
5. **Immutable Audit Trail**: `/audit_logs/{logId}` documents are append-only by verified admins (`allow update, delete: if false`).
6. **Strict Schema & Temporal Integrity**: Every writable collection enforces `isValid[Entity](incoming())`, exact key allowlists (`hasAll` + `hasOnly`), bounded string/list lengths, regex ID checks (`isValidId`), immutable creator/createdAt fields, and server-side timestamp checks (`request.time`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Assigned Admin Escalation**: Non-admin user attempts `setDoc('/admins/' + uid, { role: 'super_admin', ... })` -> MUST return `PERMISSION_DENIED`.
2. **Email Spoofing (Unverified Admin Email)**: Token with `email == 'talallabeliwattaresort@gmail.com'` and `email_verified == false` attempts write to `/applications/app1` -> MUST return `PERMISSION_DENIED`.
3. **Unpublished Draft Scraping**: Public visitor executes `list` query on `/applications` without `published == true` -> MUST return `PERMISSION_DENIED`.
4. **Orphaned Version Injection**: Admin creates `/applications/nonexistent/versions/v1` where parent app does not exist -> MUST return `PERMISSION_DENIED`.
5. **Shadow Field Injection (Ghost Key)**: Admin updates `/applications/app1` adding undeclared field `isFeaturedHack: true` -> MUST return `PERMISSION_DENIED`.
6. **ID Poisoning**: Write to `/categories/../../../etc/passwd` or 200-char ID -> MUST return `PERMISSION_DENIED`.
7. **Denial-of-Wallet Oversized String**: Create application with `description` of 20,000 chars -> MUST return `PERMISSION_DENIED`.
8. **Unbounded Array Injection**: Create application with 25 screenshot URLs (`> 8` cap) -> MUST return `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: Create `audit_logs` or `device_profiles` with backdated `createdAt` instead of `serverTimestamp()` -> MUST return `PERMISSION_DENIED`.
10. **Audit Log Tampering**: Admin attempts `update` or `delete` on `/audit_logs/log1` -> MUST return `PERMISSION_DENIED`.
11. **Cross-User Device Profile Theft**: User B attempts `get` or `update` on User A's `/device_profiles/prof1` -> MUST return `PERMISSION_DENIED`.
12. **Drive Config Leak**: Standard authenticated user attempts `get` on `/settings/driveConfig` -> MUST return `PERMISSION_DENIED`.
