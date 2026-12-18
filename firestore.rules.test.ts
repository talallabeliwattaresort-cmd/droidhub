/**
 * DroidHub Firestore Security Rules Verification Matrix (Phase 0 TDD)
 * Documents and validates the "Dirty Dozen" adversarial payloads against firestore.rules.
 */
export interface SecurityTestCase {
  id: string;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
  ruleGuard: string;
}

export const DIRTY_DOZEN_PAYLOADS: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Self-Assigned Admin Escalation',
    path: '/admins/attacker_uid',
    operation: 'create',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: { uid: 'attacker_uid', email: 'attacker@example.com', displayName: 'Hacker', role: 'super_admin' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isAdmin() required on /admins create',
  },
  {
    id: 'DD-02',
    name: 'Email Spoofing without Verification',
    path: '/applications/spoofed-app',
    operation: 'create',
    auth: { uid: 'spoof_uid', email: 'talallabeliwattaresort@gmail.com', email_verified: false },
    payload: { name: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isVerifiedUser() mandates request.auth.token.email_verified == true',
  },
  {
    id: 'DD-03',
    name: 'Unpublished Draft Scraping',
    path: '/applications',
    operation: 'list',
    auth: null,
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'allow list requires resource.data.published == true || isAdmin()',
  },
  {
    id: 'DD-04',
    name: 'Orphaned Version Injection',
    path: '/applications/nonexistent_parent/versions/v1',
    operation: 'create',
    auth: { uid: 'admin_uid', email: 'talallabeliwattaresort@gmail.com', email_verified: true },
    payload: { appId: 'nonexistent_parent', versionName: '1.0.0', versionCode: 1 },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'exists(/databases/$(database)/documents/applications/$(appId)) required',
  },
  {
    id: 'DD-05',
    name: 'Shadow Field Injection (Ghost Key)',
    path: '/applications/app1',
    operation: 'update',
    auth: { uid: 'admin_uid', email: 'talallabeliwattaresort@gmail.com', email_verified: true },
    payload: { isFeaturedHack: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isValidApplication() enforces keys().hasOnly(...) and affectedKeys().hasOnly(...)',
  },
  {
    id: 'DD-06',
    name: 'Path Variable ID Poisoning',
    path: '/categories/..%2F..%2Fetc%2Fpasswd',
    operation: 'create',
    auth: { uid: 'admin_uid', email: 'talallabeliwattaresort@gmail.com', email_verified: true },
    payload: { name: 'Bad', slug: 'bad' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isValidId(categoryId) enforces ^[a-zA-Z0-9_\\-]+$ and <= 128 chars',
  },
  {
    id: 'DD-07',
    name: 'Denial-of-Wallet Oversized String',
    path: '/applications/app_large',
    operation: 'create',
    auth: { uid: 'admin_uid', email: 'talallabeliwattaresort@gmail.com', email_verified: true },
    payload: { description: 'A'.repeat(20000) },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isBoundedString(data.description, 0, 6000)',
  },
  {
    id: 'DD-08',
    name: 'Unbounded Array Injection',
    path: '/applications/app_arr',
    operation: 'create',
    auth: { uid: 'admin_uid', email: 'talallabeliwattaresort@gmail.com', email_verified: true },
    payload: { screenshots: Array.from({ length: 25 }, (_, i) => `https://example.com/${i}.png`) },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isBoundedStringList(data.screenshots, 8)',
  },
  {
    id: 'DD-09',
    name: 'Client Timestamp Forgery',
    path: '/device_profiles/prof_forged',
    operation: 'create',
    auth: { uid: 'user_a', email: 'usera@example.com', email_verified: true },
    payload: { ownerId: 'user_a', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'incoming().createdAt == request.time',
  },
  {
    id: 'DD-10',
    name: 'Immutable Audit Log Tampering',
    path: '/audit_logs/log1',
    operation: 'delete',
    auth: { uid: 'admin_uid', email: 'talallabeliwattaresort@gmail.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'allow update, delete: if false on /audit_logs',
  },
  {
    id: 'DD-11',
    name: 'Cross-User Device Profile Theft',
    path: '/device_profiles/user_a_phone',
    operation: 'get',
    auth: { uid: 'user_b', email: 'userb@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isOwner(existing().ownerId) || isAdmin()',
  },
  {
    id: 'DD-12',
    name: 'Google Drive Config Leak',
    path: '/settings/driveConfig',
    operation: 'get',
    auth: { uid: 'user_b', email: 'userb@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
    ruleGuard: 'isAdmin() strictly required on /settings',
  },
];
