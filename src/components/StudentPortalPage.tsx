import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  Check,
  Copy,
  KeyRound,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { portalApi } from '../lib/api';
import { subscribeSyncSignal } from '../lib/firebase';
import { fetchSchoolBySlugFromCloud, verifyStudentFromCloud } from '../lib/firestoreSync';
import type { SchoolPublic, StudentRecord } from '../types/portal';
import { formatReleaseDisplay, getReleaseState } from '../utils/portalLogic';
import {
  ActionLoadingOverlay,
  runWithMinDuration,
  type ActionLoaderState,
} from './ActionLoadingOverlay';
import { SchoolCrest } from './SchoolCrest';
import { StudentGraduationResultView } from './StudentGraduationResultView';
import { StudentSuspenseLoader } from './StudentSuspenseLoader';

interface StudentPortalPageProps {
  initialSlug?: string;
  onNavigate: (path: string) => void;
}

const STUDENT_LOGIN_SUSPENSE_MS = 10000;
const STUDENT_BACK_LOADING_MS = 3000;

export function StudentPortalPage({ initialSlug, onNavigate }: StudentPortalPageProps) {
  const [school, setSchool] = useState<SchoolPublic | null>(null);
  const [loadingSchool, setLoadingSchool] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedSlug, setCopiedSlug] = useState(false);

  // Verification form state
  const [identifier, setIdentifier] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [examToken, setExamToken] = useState('');
  const [authMode, setAuthMode] = useState<'dob' | 'token'>('dob');
  const [submitting, setSubmitting] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [actionLoader, setActionLoader] = useState<ActionLoaderState | null>(null);
  const [verifiedResult, setVerifiedResult] = useState<{
    school: SchoolPublic;
    student: StudentRecord;
  } | null>(null);

  const lastSyncRef = useRef<string | null>(null);

  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const refreshSchoolSilent = useCallback(async (slug: string) => {
    try {
      const delta = await portalApi.fetchDeltaSync(lastSyncRef.current, slug);
      if (delta.ok && delta.serverTime) {
        lastSyncRef.current = delta.serverTime;
      }
      if (delta.ok && Array.isArray(delta.schools) && delta.schools.length > 0) {
        const latest = delta.schools[0];
        setSchool((prev) => ({ ...(prev || latest), ...latest }));
        setAuthMode(latest.loginMethod === 'token' ? 'token' : 'dob');
        return;
      }
      // Fallback direct fetch if delta returned empty
      const res = await portalApi.getSchoolBySlug(slug);
      if (res.ok && res.school) {
        setSchool(res.school);
        setAuthMode(res.school.loginMethod === 'token' ? 'token' : 'dob');
      } else {
        const cloudSchool = await fetchSchoolBySlugFromCloud(slug);
        if (cloudSchool) {
          setSchool(cloudSchool);
          setAuthMode(cloudSchool.loginMethod === 'token' ? 'token' : 'dob');
        }
      }
    } catch {
      const cloudSchool = await fetchSchoolBySlugFromCloud(slug).catch(() => null);
      if (cloudSchool) {
        setSchool(cloudSchool);
        setAuthMode(cloudSchool.loginMethod === 'token' ? 'token' : 'dob');
      }
    }
  }, []);

  // Load ONLY the dedicated school specified by /sekolah/:slug
  useEffect(() => {
    let active = true;
    const slug = (initialSlug || '').trim();
    lastSyncRef.current = null;

    if (!slug) {
      setSchool(null);
      setLoadingSchool(false);
      setLoadError('');
      return;
    }

    const load = async () => {
      setLoadingSchool(true);
      setLoadError('');
      setVerifyError('');
      setVerifiedResult(null);
      try {
        const res = await portalApi.getSchoolBySlug(slug);
        if (!active) return;
        if (res.ok && res.school) {
          setSchool(res.school);
          lastSyncRef.current = res.school.updatedAt || new Date().toISOString();
          setAuthMode(res.school.loginMethod === 'token' ? 'token' : 'dob');
          return;
        }
        const cloudSchool = await fetchSchoolBySlugFromCloud(slug);
        if (!active) return;
        if (cloudSchool) {
          setSchool(cloudSchool);
          lastSyncRef.current = cloudSchool.updatedAt || new Date().toISOString();
          setAuthMode(cloudSchool.loginMethod === 'token' ? 'token' : 'dob');
          return;
        }
        setSchool(null);
        setLoadError('Tautan halaman cek kelulusan sekolah tidak ditemukan.');
      } catch (err) {
        if (!active) return;
        const cloudSchool = await fetchSchoolBySlugFromCloud(slug).catch(() => null);
        if (!active) return;
        if (cloudSchool) {
          setSchool(cloudSchool);
          lastSyncRef.current = cloudSchool.updatedAt || new Date().toISOString();
          setAuthMode(cloudSchool.loginMethod === 'token' ? 'token' : 'dob');
          return;
        }
        setSchool(null);
        setLoadError(
          err instanceof Error ? err.message : 'Halaman pengumuman sekolah tidak ditemukan.',
        );
      } finally {
        if (active) setLoadingSchool(false);
      }
    };

    void load();

    // Signal-only real-time listener (Firestore sync_signals/global + BroadcastChannel)
    const unsubscribe = subscribeSyncSignal(() => {
      if (!active) return;
      void refreshSchoolSilent(slug);
    });

    // Also refresh smoothly when user switches back to this browser tab
    const onVisibility = () => {
      if (active && document.visibilityState === 'visible') {
        void refreshSchoolSilent(slug);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [initialSlug, refreshSchoolSilent]);

  const releaseState = useMemo(() => {
    if (!school) return null;
    return getReleaseState(school, nowMs);
  }, [school, nowMs]);

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!school) return;
    setVerifyError('');

    if (!identifier.trim()) {
      setVerifyError('Masukkan NISN atau NIS Anda terlebih dahulu.');
      return;
    }

    const useToken =
      school.loginMethod === 'token' || (school.loginMethod === 'both' && authMode === 'token');

    if (useToken && !examToken.trim()) {
      setVerifyError('Masukkan Kode Token / Password Ujian Anda.');
      return;
    }
    if (!useToken && !birthDate.trim()) {
      setVerifyError('Masukkan Tanggal Lahir Anda sesuai data sekolah.');
      return;
    }

    setSubmitting(true);
    const startedAt = Date.now();
    try {
      let resp = await portalApi.verifyStudent({
        schoolId: school.schoolId,
        identifier: identifier.trim(),
        birthDate: useToken ? undefined : birthDate.trim(),
        examToken: useToken ? examToken.trim() : undefined,
      });

      // Cross-device Netlify fallback: if local static store doesn't have the school, verify via Firestore SHA-256 lookup
      if (!resp.ok && resp.reason === 'not_found') {
        resp = await verifyStudentFromCloud(
          school,
          identifier.trim(),
          useToken ? undefined : birthDate.trim(),
          useToken ? examToken.trim() : undefined,
        );
      }

      if (!resp.ok || !resp.student || !resp.school) {
        if (resp.school) {
          setSchool(resp.school);
        }
        const briefElapsed = Date.now() - startedAt;
        if (briefElapsed < 1200) {
          await new Promise((resolve) => setTimeout(resolve, 1200 - briefElapsed));
        }
        setVerifyError(resp.message || 'Data tidak cocok. Periksa kembali identitas Anda.');
        return;
      }

      // Dramatic 10-second suspense countdown before revealing graduation result
      const elapsed = Date.now() - startedAt;
      if (elapsed < STUDENT_LOGIN_SUSPENSE_MS) {
        await new Promise((resolve) => setTimeout(resolve, STUDENT_LOGIN_SUSPENSE_MS - elapsed));
      }

      setVerifiedResult({ school: resp.school, student: resp.student });
    } catch (err) {
      const briefElapsed = Date.now() - startedAt;
      if (briefElapsed < 1200) {
        await new Promise((resolve) => setTimeout(resolve, 1200 - briefElapsed));
      }
      setVerifyError(err instanceof Error ? err.message : 'Gagal memverifikasi data siswa.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBackToStudentLogin = async () => {
    setActionLoader({
      variant: 'logout',
      title: 'Kembali ke Halaman Login',
      subtitle: 'Menutup halaman kelulusan dan menyiapkan formulir cek kelulusan...',
      durationMs: STUDENT_BACK_LOADING_MS,
    });
    await runWithMinDuration(async () => undefined, STUDENT_BACK_LOADING_MS);
    setActionLoader(null);
    setVerifiedResult(null);
    setVerifyError('');
    setIdentifier('');
    setBirthDate('');
    setExamToken('');
  };

  const handleCopySchoolUrl = async () => {
    if (!school) return;
    const url = `${window.location.origin}/sekolah/${school.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSlug(true);
      setTimeout(() => setCopiedSlug(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  if (verifiedResult) {
    return (
      <>
        <ActionLoadingOverlay state={actionLoader} />
        <StudentGraduationResultView
          school={verifiedResult.school}
          student={verifiedResult.student}
          onBack={() => void handleBackToStudentLogin()}
        />
      </>
    );
  }

  return (
    <>
      <ActionLoadingOverlay state={actionLoader} />
      <StudentSuspenseLoader
        open={submitting}
        school={school}
        studentIdentifier={identifier.trim()}
        durationMs={STUDENT_LOGIN_SUSPENSE_MS}
      />

      <main className="max-w-xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        {loadingSchool ? (
          <div className="theme-surface border theme-border rounded-2xl p-8 space-y-4 animate-pulse">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-xl theme-surface-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-40 rounded theme-surface-muted" />
                <div className="h-6 w-64 rounded theme-surface-muted" />
              </div>
            </div>
            <div className="h-36 rounded-xl theme-surface-muted" />
          </div>
        ) : !school ? (
          <div className="theme-surface border theme-border rounded-2xl p-8 text-center shadow-sm">
            <div className="w-12 h-12 rounded-2xl theme-accent-soft border theme-border flex items-center justify-center theme-accent-text mx-auto">
              <ShieldCheck className="w-6 h-6" aria-hidden="true" />
            </div>
            <h1 className="font-editorial text-2xl font-semibold theme-text mt-4">
              Halaman Cek Kelulusan Khusus Sekolah
            </h1>
            <p className="text-sm theme-text-secondary mt-2 leading-relaxed">
              {loadError ||
                'Setiap satuan pendidikan memiliki tautan halaman cek kelulusan tersendiri. Silakan buka tautan resmi yang dibagikan oleh Admin Sekolah Anda.'}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="mt-6 inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl theme-accent-btn transition-colors"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Kembali ke Halaman Login Admin Sekolah
            </button>
          </div>
        ) : (
          <section
            data-testid="dedicated-school-student-portal"
            className="theme-surface border theme-border rounded-2xl p-6 sm:p-8 shadow-sm"
          >
            {/* Dedicated School Header */}
            <div className="flex items-start gap-4 pb-6 border-b theme-border">
              <SchoolCrest logoUrl={school.logoUrl} schoolName={school.name} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium theme-muted tabular-nums">
                  {school.jenjang} · NPSN {school.npsn} · {school.timezone}
                </p>
                <h1 className="font-editorial text-2xl sm:text-[26px] font-semibold theme-text mt-1 leading-snug">
                  {school.name}
                </h1>
                <p className="text-xs theme-text-secondary mt-1">
                  {school.city}, {school.province}
                </p>
              </div>
            </div>

            {/* Release Gate: Pending / Suspended / Locked / Countdown vs Open Student Form */}
            {releaseState && !releaseState.canAccess ? (
              <div className="mt-6" data-testid="countdown-panel">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-600 dark:text-amber-400">
                  {releaseState.reason === 'countdown' ? (
                    <CalendarClock className="w-5 h-5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {releaseState.reason === 'countdown'
                      ? 'Pengumuman Kelulusan Belum Dibuka'
                      : releaseState.reason === 'locked'
                        ? 'Pengumuman Masih Dikunci Admin Sekolah'
                        : releaseState.reason === 'pending'
                          ? 'Sekolah Menunggu Verifikasi Super Admin'
                          : 'Akses Pengumuman Sekolah Ditangguhkan'}
                  </span>
                </div>

                <p className="mt-2 text-sm theme-text-secondary leading-relaxed">
                  {releaseState.reason === 'countdown'
                    ? `Pengumuman resmi ${school.name} akan dibuka otomatis pada:`
                    : releaseState.reason === 'locked'
                      ? 'Admin sekolah sedang mengunci sementara akses cek kelulusan. Jadwal rilis tercatat:'
                      : 'Portal pengumuman sekolah ini belum diaktifkan untuk akses publik.'}
                </p>

                {(releaseState.reason === 'countdown' || releaseState.reason === 'locked') && (
                  <>
                    <p className="mt-2 font-mono text-xs sm:text-sm font-medium theme-text tabular-nums">
                      {formatReleaseDisplay(school.releaseAt, school.timezone)}
                    </p>

                    <div className="mt-6 grid grid-cols-4 gap-3 text-center">
                      {[
                        { label: 'Hari', value: releaseState.countdown.days },
                        { label: 'Jam', value: releaseState.countdown.hours },
                        { label: 'Menit', value: releaseState.countdown.minutes },
                        { label: 'Detik', value: releaseState.countdown.seconds },
                      ].map((unit) => (
                        <div
                          key={unit.label}
                          className="theme-surface-muted border theme-border rounded-xl py-4 px-2"
                        >
                          <div className="font-mono text-2xl sm:text-3xl font-semibold theme-accent-text tabular-nums">
                            {String(unit.value).padStart(2, '0')}
                          </div>
                          <div className="text-xs theme-muted mt-1">{unit.label}</div>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                <p className="mt-6 text-xs theme-muted leading-relaxed">
                  Formulir cek kelulusan akan otomatis terbuka tanpa perlu memuat ulang halaman
                  segera setelah waktu rilis tiba dan kunci dibuka.
                </p>
              </div>
            ) : (
              <form onSubmit={handleVerifySubmit} className="mt-6 space-y-5" noValidate>
                <div className="flex flex-col gap-0.5 text-xs rounded-xl px-4 py-3 border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300">
                  <span className="font-semibold">Pengumuman Resmi Telah Dibuka</span>
                  <span className="font-mono text-[11px] opacity-85 tabular-nums">
                    Dibuka sejak {formatReleaseDisplay(school.releaseAt, school.timezone)}
                  </span>
                </div>

                <div>
                  <label
                    htmlFor="student-identifier"
                    className="block text-sm font-medium theme-text mb-1.5"
                  >
                    NISN atau NIS
                  </label>
                  <input
                    id="student-identifier"
                    type="text"
                    autoComplete="off"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Masukkan NISN atau NIS Anda"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-xl theme-input"
                    required
                  />
                </div>

                {school.loginMethod === 'both' && (
                  <div>
                    <span className="block text-xs font-medium theme-text-secondary mb-1.5">
                      Metode Verifikasi
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 theme-surface-muted border theme-border rounded-xl">
                      <button
                        type="button"
                        onClick={() => setAuthMode('dob')}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                          authMode === 'dob'
                            ? 'theme-surface theme-text shadow-xs'
                            : 'theme-muted hover:theme-text'
                        }`}
                      >
                        Tanggal Lahir
                      </button>
                      <button
                        type="button"
                        onClick={() => setAuthMode('token')}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                          authMode === 'token'
                            ? 'theme-surface theme-text shadow-xs'
                            : 'theme-muted hover:theme-text'
                        }`}
                      >
                        Token Ujian
                      </button>
                    </div>
                  </div>
                )}

                {school.loginMethod === 'token' ||
                (school.loginMethod === 'both' && authMode === 'token') ? (
                  <div>
                    <label
                      htmlFor="student-token"
                      className="block text-sm font-medium theme-text mb-1.5"
                    >
                      Kode Token / Password Ujian
                    </label>
                    <div className="relative">
                      <KeyRound
                        className="w-4 h-4 theme-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="student-token"
                        type="text"
                        autoComplete="off"
                        value={examToken}
                        onChange={(e) => setExamToken(e.target.value)}
                        placeholder="Masukkan kode token dari sekolah"
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono rounded-xl theme-input"
                        required
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="student-dob"
                      className="block text-sm font-medium theme-text mb-1.5"
                    >
                      Tanggal Lahir
                    </label>
                    <input
                      id="student-dob"
                      type="date"
                      value={birthDate}
                      onChange={(e) => setBirthDate(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-xl theme-input"
                      required
                    />
                  </div>
                )}

                {verifyError && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs sm:text-sm text-red-700 dark:text-red-300 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{verifyError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  data-testid="student-login-submit-btn"
                  className="w-full py-3 px-4 text-sm font-semibold rounded-xl theme-accent-btn disabled:opacity-60 transition-colors"
                >
                  {submitting ? 'Membuka Pengumuman...' : 'Lihat Hasil Kelulusan'}
                </button>
              </form>
            )}

            {/* Shareable Dedicated Tenant Link Footer */}
            <div className="mt-8 pt-4 border-t theme-border flex items-center justify-between gap-3 text-xs theme-muted">
              <span className="truncate font-mono">/sekolah/{school.slug}</span>
              <button
                type="button"
                onClick={handleCopySchoolUrl}
                className="inline-flex items-center gap-1.5 font-semibold theme-accent-text hover:underline whitespace-nowrap shrink-0"
              >
                {copiedSlug ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Salin Tautan
                  </>
                )}
              </button>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
