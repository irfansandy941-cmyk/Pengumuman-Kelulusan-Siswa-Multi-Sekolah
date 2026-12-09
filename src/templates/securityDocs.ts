export const FIREBASE_JWT_RULES_DOC = `rules_version = '2';

service cloud.firestore {
  match /databases/{database}/documents {
    // Default-deny: tolak semua akses di luar aturan eksplisit
    match /{document=**} {
      allow read, write: if false;
    }

    function isVerifiedUser() {
      return request.auth != null && request.auth.token.email_verified == true;
    }

    function isSuperAdmin() {
      return isVerifiedUser() && (
        request.auth.token.role == 'super_admin' ||
        exists(/databases/$(database)/documents/admins/$(request.auth.uid))
      );
    }

    // Validasi klaim custom JWT school_id untuk Admin Sekolah
    function hasSchoolAdminJwtClaim(schoolId) {
      return isVerifiedUser() &&
        request.auth.token.role == 'school_admin' &&
        request.auth.token.school_id == schoolId;
    }

    // Master Gate: hanya sekolah berstatus Approved & klaim school_id cocok
    function isApprovedSchoolTenant(schoolId) {
      return exists(/databases/$(database)/documents/schools/$(schoolId)) &&
        get(/databases/$(database)/documents/schools/$(schoolId)).data.status == 'Approved' && (
          hasSchoolAdminJwtClaim(schoolId) ||
          get(/databases/$(database)/documents/schools/$(schoolId)).data.ownerUid == request.auth.uid
        );
    }

    // Dokumen siswa terisolasi ketat berdasarkan school_id
    match /schools/{schoolId}/students/{studentId} {
      allow get: if isApprovedSchoolTenant(schoolId) || isSuperAdmin();
      allow list: if resource.data.schoolId == schoolId &&
        (isApprovedSchoolTenant(schoolId) || isSuperAdmin());
      allow create: if request.resource.data.schoolId == schoolId &&
        (isApprovedSchoolTenant(schoolId) || isSuperAdmin());
      allow update: if request.resource.data.schoolId == schoolId &&
        resource.data.schoolId == schoolId &&
        (isApprovedSchoolTenant(schoolId) || isSuperAdmin());
      allow delete: if isApprovedSchoolTenant(schoolId) || isSuperAdmin();
    }
  }
}`;

export const CLIENT_MIDDLEWARE_DOC = `// 1. Pure Evaluator (src/utils/roleMiddleware.ts)
export function evaluateRouteAccess(session: RoleSession, policy: RoutePolicy): AccessDecision {
  if (policy.allowedRoles.includes('guest')) {
    return { allowed: true, reason: 'ok' };
  }
  if (!session.token && session.role === 'guest') {
    return { allowed: false, reason: 'unauthenticated', redirectTo: policy.redirectTo || '/' };
  }
  if (!policy.allowedRoles.includes(session.role)) {
    return { allowed: false, reason: 'forbidden_role', redirectTo: policy.redirectTo || '/' };
  }
  if (
    policy.requireTenantMatch &&
    session.role === 'school_admin' &&
    policy.targetSchoolId &&
    session.schoolId !== policy.targetSchoolId
  ) {
    return { allowed: false, reason: 'tenant_mismatch', redirectTo: '/' };
  }
  return { allowed: true, reason: 'ok' };
}

// 2. React Route Guard Middleware (src/middleware/roleGuard.tsx)
<RoleGuard
  session={activeSession}
  allowedRoles={['school_admin']}
  requireTenantMatch
  targetSchoolId={schoolId}
  fallback={<SchoolAdminLogin />}
>
  <SchoolAdminWorkspace />
</RoleGuard>`;

export const CUSTOM_CLAIM_ADMIN_SDK_DOC = `// Penetapan Custom JWT Claim (Firebase Admin SDK / Cloud Functions)
import { getAuth } from 'firebase-admin/auth';

export async function assignSchoolAdminClaim(uid: string, schoolId: string) {
  await getAuth().setCustomUserClaims(uid, {
    role: 'school_admin',
    school_id: schoolId,
  });
}`;
