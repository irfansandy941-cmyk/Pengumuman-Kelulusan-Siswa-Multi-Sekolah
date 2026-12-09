import React from 'react';
import { ShieldAlert } from 'lucide-react';
import type { RoleSession, UserRole } from '../types/portal';
import { evaluateRouteAccess } from '../utils/roleMiddleware';

interface RoleGuardProps {
  session: RoleSession;
  allowedRoles: UserRole[];
  requireTenantMatch?: boolean;
  targetSchoolId?: string | null;
  fallback?: React.ReactNode;
  onUnauthorizedRedirect?: (path: string) => void;
  children: React.ReactNode;
}

/**
 * Client-side Role & Tenant Route Guard Middleware Component.
 * Validates Super Admin, Admin Sekolah (with optional school_id match), and Siswa access.
 */
export function RoleGuard({
  session,
  allowedRoles,
  requireTenantMatch = false,
  targetSchoolId = null,
  fallback,
  onUnauthorizedRedirect,
  children,
}: RoleGuardProps) {
  const decision = evaluateRouteAccess(session, {
    allowedRoles,
    requireTenantMatch,
    targetSchoolId,
  });

  if (decision.allowed) {
    return <>{children}</>;
  }

  if (fallback) {
    return <>{fallback}</>;
  }

  return (
    <div className="max-w-lg mx-auto px-4 py-16">
      <div className="theme-surface border theme-border rounded-2xl p-8 text-center">
        <div className="w-12 h-12 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" aria-hidden="true" />
        </div>
        <h2 className="font-editorial text-xl font-semibold theme-text mt-4">Akses Dibatasi</h2>
        <p className="text-sm theme-muted mt-2 leading-relaxed">
          {decision.message || 'Anda tidak memiliki hak akses untuk membuka halaman ini.'}
        </p>
        {onUnauthorizedRedirect && (
          <button
            type="button"
            onClick={() => onUnauthorizedRedirect(decision.redirectTo || '/')}
            className="mt-6 px-4 py-2.5 text-xs font-semibold rounded-lg theme-accent-btn transition-colors"
          >
            Kembali ke Halaman Utama
          </button>
        )}
      </div>
    </div>
  );
}
