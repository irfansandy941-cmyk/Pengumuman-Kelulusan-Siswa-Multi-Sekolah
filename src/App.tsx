import { useCallback, useEffect, useState } from 'react';
import { AnimatedBackdrop } from './components/AnimatedBackdrop';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SchoolAdminPage } from './components/SchoolAdminPage';
import { SchoolRegistrationPage } from './components/SchoolRegistrationPage';
import { StudentPortalPage } from './components/StudentPortalPage';
import { SuperAdminPage } from './components/SuperAdminPage';
import { TopBar, type PortalRoute } from './components/TopBar';
import { ThemeProvider, useAppTheme } from './context/ThemeContext';
import { portalApi } from './lib/api';
import { subscribeSyncSignal } from './lib/firebase';
import { subscribePortalPublicConfig } from './lib/firestoreSync';

interface ParsedPath {
  route: PortalRoute;
  schoolSlug?: string;
}

function parseLocation(pathname: string, search: string): ParsedPath {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/daftar-sekolah') return { route: 'register' };
  if (clean === '/super-admin') return { route: 'super-admin' };
  if (clean === '/admin-sekolah') return { route: 'school-admin' };

  const slugMatch = /^\/sekolah\/([a-zA-Z0-9-]+)$/.exec(clean);
  if (slugMatch) {
    return { route: 'student', schoolSlug: slugMatch[1] };
  }

  const params = new URLSearchParams(search);
  const querySlug = params.get('school') || params.get('sekolah');
  if (querySlug) {
    return { route: 'student', schoolSlug: querySlug };
  }

  // Halaman utama (/) menampilkan Login / Panel Admin Sekolah
  return { route: 'school-admin' };
}

/**
 * Mengembalikan tahun kalender aktif secara otomatis dan memperbarui dirinya tepat saat pergantian tahun baru.
 */
function useAutoCurrentYear(): number {
  const [year, setYear] = useState<number>(() => new Date().getFullYear());

  useEffect(() => {
    let timerId: number | undefined;

    const scheduleNextYearFlip = () => {
      const now = new Date();
      const current = now.getFullYear();
      setYear(current);
      const nextJan1 = new Date(current + 1, 0, 1, 0, 0, 1).getTime();
      // Clamp setTimeout delay to max safe 32-bit signed int (~24.8 days), re-check periodically
      const delay = Math.min(Math.max(1000, nextJan1 - now.getTime()), 2_000_000_000);
      timerId = window.setTimeout(scheduleNextYearFlip, delay);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setYear(new Date().getFullYear());
      }
    };

    scheduleNextYearFlip();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return year;
}

function PortalShell() {
  const { applyRemoteAppearance } = useAppTheme();
  const [locationState, setLocationState] = useState<ParsedPath>(() =>
    parseLocation(window.location.pathname, window.location.search),
  );
  const currentYear = useAutoCurrentYear();

  // In-memory session tokens lifted to App so navigating across routes never forces re-login
  const [schoolAdminToken, setSchoolAdminToken] = useState<string | null>(null);
  const [superAdminToken, setSuperAdminToken] = useState<string | null>(null);
  const [appLogoUrl, setAppLogoUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    const loadConfig = () => {
      portalApi
        .getPublicConfig()
        .then((res) => {
          if (!active) return;
          if (typeof res.appLogoUrl === 'string') {
            setAppLogoUrl(res.appLogoUrl);
          }
          if (res.themeId || res.fontId || res.animationId) {
            applyRemoteAppearance({
              themeId: res.themeId,
              fontId: res.fontId,
              animationId: res.animationId,
            });
          }
        })
        .catch(() => {
          // Fallback silently to default brand icon
        });
    };
    loadConfig();

    // Real-time cloud appearance & app logo listener via Firebase Firestore
    const unsubCloudConfig = subscribePortalPublicConfig((cloudCfg) => {
      if (!active) return;
      if (typeof cloudCfg.appLogoUrl === 'string' && cloudCfg.appLogoUrl) {
        setAppLogoUrl(cloudCfg.appLogoUrl);
      }
      applyRemoteAppearance({
        themeId: cloudCfg.themeId,
        fontId: cloudCfg.fontId,
        animationId: cloudCfg.animationId,
      });
    });

    const unsubSignal = subscribeSyncSignal(() => {
      if (active) loadConfig();
    });

    const onVisibility = () => {
      if (active && document.visibilityState === 'visible') {
        loadConfig();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      unsubCloudConfig();
      unsubSignal();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [applyRemoteAppearance]);

  useEffect(() => {
    const onPopState = () => {
      setLocationState(parseLocation(window.location.pathname, window.location.search));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleNavigate = useCallback((path: string) => {
    if (path !== window.location.pathname + window.location.search) {
      window.history.pushState({}, '', path);
    }
    const url = new URL(path, window.location.origin);
    setLocationState(parseLocation(url.pathname, url.search));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return (
    <div className="min-h-screen flex flex-col theme-canvas theme-text relative isolate">
      <AnimatedBackdrop />

      <TopBar
        activeRoute={locationState.route}
        onNavigate={handleNavigate}
        hasSchoolAdminSession={Boolean(schoolAdminToken)}
        hasSuperAdminSession={Boolean(superAdminToken)}
        appLogoUrl={appLogoUrl}
      />

      <div className="flex-1 relative z-10">
        {locationState.route === 'school-admin' && (
          <SchoolAdminPage
            token={schoolAdminToken}
            onTokenChange={setSchoolAdminToken}
            onNavigate={handleNavigate}
            appLogoUrl={appLogoUrl}
          />
        )}
        {locationState.route === 'student' && (
          <StudentPortalPage
            initialSlug={locationState.schoolSlug}
            onNavigate={handleNavigate}
          />
        )}
        {locationState.route === 'register' && (
          <SchoolRegistrationPage onNavigate={handleNavigate} />
        )}
        {locationState.route === 'super-admin' && (
          <SuperAdminPage
            token={superAdminToken}
            onTokenChange={setSuperAdminToken}
            onNavigate={handleNavigate}
            appLogoUrl={appLogoUrl}
            onAppLogoChange={setAppLogoUrl}
          />
        )}
      </div>

      <footer className="no-print relative z-10 border-t theme-border theme-surface mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-wrap items-center justify-between gap-4 text-xs theme-muted">
          <p data-testid="footer-copyright">
            © {currentYear} Portal Pengumuman Kelulusan Multi-Sekolah
          </p>
          <p className="font-mono text-[11px]">Sinkronisasi Otomatis · Isolasi Multi-Tenant</p>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <PortalShell />
      </ThemeProvider>
    </ErrorBoundary>
  );
}
