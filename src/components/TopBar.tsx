import { useState } from 'react';
import { GraduationCap, Shield } from 'lucide-react';
import { validateSafeImageUrl } from '../utils/portalLogic';

export type PortalRoute = 'student' | 'register' | 'school-admin' | 'super-admin';

interface TopBarProps {
  activeRoute: PortalRoute;
  onNavigate: (path: string) => void;
  hasSuperAdminSession?: boolean;
  hasSchoolAdminSession?: boolean;
  appLogoUrl?: string;
}

export function TopBar({
  activeRoute,
  onNavigate,
  hasSuperAdminSession = false,
  hasSchoolAdminSession = false,
  appLogoUrl = '',
}: TopBarProps) {
  const [logoError, setLogoError] = useState(false);

  const handleBrandClick = (e: React.MouseEvent) => {
    e.preventDefault();
    onNavigate('/');
  };

  // Logo aplikasi hanya diterapkan pada halaman utama (bukan saat berada di Panel Admin Sekolah)
  const isSchoolAdminWorkspace = activeRoute === 'school-admin' && hasSchoolAdminSession;
  const showCustomAppLogo =
    !isSchoolAdminWorkspace &&
    Boolean(appLogoUrl) &&
    validateSafeImageUrl(appLogoUrl) &&
    !logoError;

  // Tombol login Super Admin hanya tampil pada halaman login utama dan berkedip lambat terus-menerus
  const showMasterAdminButton = activeRoute === 'school-admin' && !hasSchoolAdminSession;

  return (
    <header className="no-print sticky top-0 z-30 theme-surface border-b theme-border backdrop-blur-md bg-opacity-90">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Left: Clean Brand Wordmark -> Main Home */}
        <a
          href="/"
          onClick={handleBrandClick}
          className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 group"
        >
          {showCustomAppLogo ? (
            <span
              data-testid="custom-app-logo-header"
              className="w-9 h-9 rounded-xl theme-surface border theme-border overflow-hidden flex items-center justify-center p-1 transition-transform group-hover:scale-[1.03]"
            >
              <img
                src={appLogoUrl}
                alt="Logo Aplikasi"
                onError={() => setLogoError(true)}
                className="w-full h-full object-contain"
              />
            </span>
          ) : (
            <span
              data-testid="default-app-logo-header"
              className="w-9 h-9 rounded-xl theme-accent-soft border theme-border flex items-center justify-center theme-accent-text transition-transform group-hover:scale-[1.03]"
            >
              <GraduationCap className="w-5 h-5" aria-hidden="true" />
            </span>
          )}
          <span className="font-editorial text-lg font-semibold tracking-tight theme-text">
            Portal Kelulusan
          </span>
        </a>

        {/* Right: Slow-blinking Master Admin Shield (visible ONLY on main login page) */}
        <div className="flex items-center gap-2 shrink-0">
          {hasSchoolAdminSession && activeRoute !== 'school-admin' && (
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-3 py-2 text-xs font-semibold rounded-xl theme-accent-soft theme-accent-text border theme-border hover:opacity-90 transition-opacity whitespace-nowrap"
            >
              Panel Sekolah
            </button>
          )}

          {showMasterAdminButton && (
            <button
              type="button"
              onClick={() => onNavigate('/super-admin')}
              aria-label="Akses Master Admin"
              data-testid="super-admin-shield-btn"
              className="animate-shield-blink inline-flex items-center justify-center w-10 h-10 rounded-xl border theme-surface-muted theme-border theme-text-secondary hover:theme-accent-text hover:border-[var(--accent-primary)] transition-colors"
            >
              <Shield className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
