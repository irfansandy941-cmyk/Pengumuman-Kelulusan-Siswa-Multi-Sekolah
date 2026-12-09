/**
 * Firestore Security Rules Verification Blueprint — Multi-Tenant Cloud Sync Architecture
 *
 * Target rules: /firestore.rules
 * Collections:
 *   - /admins/{uid}
 *   - /portal_public/config
 *   - /portal_schools/{schoolId} (+ /assets, /skl_template, /students, /student_lookup)
 *   - /sync_signals/global
 */
export const FIRESTORE_RULES_TEST_MATRIX = [
  { id: 'T1', op: 'get', path: '/portal_public/config', auth: null, expected: 'ALLOW' },
  { id: 'T2', op: 'list', path: '/portal_public', auth: { uid: 'u1', email_verified: true }, expected: 'DENY' },
  { id: 'T3', op: 'update', path: '/portal_public/config', auth: null, expected: 'DENY' },
  { id: 'T4', op: 'update', path: '/portal_public/config', auth: { uid: 'u1', email_verified: true }, expected: 'ALLOW' },
  { id: 'T5', op: 'list', path: '/portal_schools/sch-1/students', auth: null, expected: 'DENY' },
  { id: 'T6', op: 'list', path: '/portal_schools/sch-1/student_lookup', auth: null, expected: 'DENY' },
  { id: 'T7', op: 'get', path: '/portal_schools/sch-1/student_lookup/invalid-key', auth: null, expected: 'DENY' },
  { id: 'T8', op: 'get', path: '/sync_signals/global', auth: null, expected: 'ALLOW' },
  { id: 'T9', op: 'delete', path: '/sync_signals/global', auth: { uid: 'u1', email_verified: true }, expected: 'DENY' },
  { id: 'T10', op: 'get', path: '/unknown_collection/doc1', auth: { uid: 'u1', email_verified: true }, expected: 'DENY' },
] as const;
