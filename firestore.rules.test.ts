/**
 * Firestore Security Rules Verification Blueprint — Signal-Only Sync Architecture
 *
 * Target rules: /firestore.rules
 * Collection:   /sync_signals/{signalId} (strictly signalId == 'global')
 *
 * Test Scenarios (positive & negative):
 * 1. [ALLOW] Unauthenticated client performs `get` on `/sync_signals/global` (real-time listener).
 * 2. [DENY]  Unauthenticated client performs `get` on `/sync_signals/other` (non-global doc).
 * 3. [DENY]  Any client performs `list` on `/sync_signals` (collection enumeration blocked).
 * 4. [ALLOW] Verified user (`email_verified == true`) creates/updates `/sync_signals/global`
 *            with `{ last_updated: serverTimestamp(), updated_by: 'dev-12345' }`.
 * 5. [DENY]  Unauthenticated client attempts to create or update `/sync_signals/global`.
 * 6. [DENY]  Unverified user (`email_verified == false`) attempts to write `/sync_signals/global`.
 * 7. [DENY]  Verified user attempts to write extra/arbitrary fields (e.g. `payload`, `students`).
 * 8. [DENY]  Verified user attempts to spoof `last_updated` with a client timestamp instead of `request.time`.
 * 9. [DENY]  Verified user attempts to write oversized or invalid `updated_by` (>128 chars or special chars).
 * 10. [DENY] Any user attempts to `delete` `/sync_signals/global`.
 * 11. [DENY] Default-deny blocks any read/write to `/schools/*`, `/students/*`, `/admins/*`, or `/test/connection`.
 */
export const FIRESTORE_SIGNAL_RULES_TEST_MATRIX = [
  { id: 'T1', op: 'get', path: '/sync_signals/global', auth: null, expected: 'ALLOW' },
  { id: 'T2', op: 'get', path: '/sync_signals/arbitrary', auth: null, expected: 'DENY' },
  { id: 'T3', op: 'list', path: '/sync_signals', auth: { uid: 'u1', email_verified: true }, expected: 'DENY' },
  { id: 'T4', op: 'create', path: '/sync_signals/global', auth: { uid: 'u1', email_verified: true }, expected: 'ALLOW' },
  { id: 'T5', op: 'update', path: '/sync_signals/global', auth: { uid: 'u1', email_verified: true }, expected: 'ALLOW' },
  { id: 'T6', op: 'update', path: '/sync_signals/global', auth: null, expected: 'DENY' },
  { id: 'T7', op: 'update', path: '/sync_signals/global', auth: { uid: 'u2', email_verified: false }, expected: 'DENY' },
  { id: 'T8', op: 'delete', path: '/sync_signals/global', auth: { uid: 'u1', email_verified: true }, expected: 'DENY' },
  { id: 'T9', op: 'get', path: '/schools/sch-1', auth: { uid: 'u1', email_verified: true }, expected: 'DENY' },
] as const;
