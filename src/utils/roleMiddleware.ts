import type { RoleSession, UserRole } from '../types/portal';

export interface RoutePolicy {
  allowedRoles: UserRole[];
  requireTenantMatch?: boolean;
  targetSchoolId?: string | null;
  redirectTo?: string;
}

export interface AccessDecision {
  allowed: boolean;
  reason: 'ok' | 'unauthenticated' | 'forbidden_role' | 'tenant_mismatch';
  redirectTo?: string;
  message?: string;
}

/**
 * Pure client-side RBAC & Multi-Tenant Route Guard Evaluator.
 * Validates whether the active session is authorized to view a route
 * based on role (Super Admin, Admin Sekolah, Siswa) and school_id isolation.
 */
export function evaluateRouteAccess(
  session: RoleSession,
  policy: RoutePolicy,
): AccessDecision {
  if (policy.allowedRoles.includes('guest')) {
    return { allowed: true, reason: 'ok' };
  }

  if (!session.token && session.role === 'guest') {
    return {
      allowed: false,
      reason: 'unauthenticated',
      redirectTo: policy.redirectTo || '/',
      message: 'Autentikasi diperlukan untuk mengakses halaman ini.',
    };
  }

  if (!policy.allowedRoles.includes(session.role)) {
    return {
      allowed: false,
      reason: 'forbidden_role',
      redirectTo: policy.redirectTo || '/',
      message: `Peran '${session.role}' tidak memiliki izin mengakses halaman ini.`,
    };
  }

  if (
    policy.requireTenantMatch &&
    session.role === 'school_admin' &&
    policy.targetSchoolId &&
    session.schoolId !== policy.targetSchoolId
  ) {
    return {
      allowed: false,
      reason: 'tenant_mismatch',
      redirectTo: '/',
      message: 'Akses ditolak: school_id sesi Anda tidak sesuai dengan data sekolah yang diminta.',
    };
  }

  return { allowed: true, reason: 'ok' };
}

/**
 * Safely decodes the payload of a signed Bearer JWT/HMAC token on the client
 * strictly for UI route-gating display (authoritative verification ALWAYS runs server-side).
 */
export function decodeClientTokenClaims(token: string | null): {
  role: UserRole;
  schoolId: string | null;
  exp: number | null;
  isExpired: boolean;
} {
  if (!token) {
    return { role: 'guest', schoolId: null, exp: null, isExpired: false };
  }
  try {
    const parts = token.split('.');
    // Supports standard 3-part JWT (header.payload.sig) and 2-part HMAC token (payload.sig)
    const payloadSegment = parts.length === 3 ? parts[1] : parts.length === 2 ? parts[0] : '';
    if (!payloadSegment) {
      return { role: 'guest', schoolId: null, exp: null, isExpired: true };
    }
    const base64 = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const jsonStr =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonStr) as {
      role?: UserRole;
      schoolId?: string;
      school_id?: string;
      exp?: number;
    };
    const rawExp = typeof parsed.exp === 'number' ? parsed.exp : null;
    // Normalize seconds-based JWT exp vs millisecond exp
    const expMs = rawExp !== null ? (rawExp < 1e12 ? rawExp * 1000 : rawExp) : null;
    const isExpired = expMs !== null ? expMs < Date.now() : false;
    return {
      role: parsed.role || 'guest',
      schoolId: parsed.schoolId || parsed.school_id || null,
      exp: expMs,
      isExpired,
    };
  } catch {
    return { role: 'guest', schoolId: null, exp: null, isExpired: true };
  }
}
