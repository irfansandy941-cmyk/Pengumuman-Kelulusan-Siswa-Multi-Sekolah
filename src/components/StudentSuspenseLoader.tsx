import { useEffect, useState } from 'react';
import { GraduationCap, ShieldCheck } from 'lucide-react';
import type { SchoolPublic } from '../types/portal';

interface StudentSuspenseLoaderProps {
  open: boolean;
  school: SchoolPublic | null;
  studentIdentifier?: string;
  durationMs?: number;
}

const SUSPENSE_STAGES = [
  { minSec: 9, label: 'Menghubungkan ke server verifikasi kelulusan resmi...' },
  { minSec: 7, label: 'Memeriksa kecocokan NISN dan identitas peserta didik...' },
  { minSec: 5, label: 'Membuka arsip keputusan sidang rapat dewan guru...' },
  { minSec: 3, label: 'Memvalidasi tanda tangan digital & dokumen kelulusan...' },
  { minSec: 0, label: 'Bersiap! Hasil kelulusan Anda segera ditampilkan...' },
];

function getStageLabel(remainingSeconds: number): string {
  for (const stage of SUSPENSE_STAGES) {
    if (remainingSeconds >= stage.minSec) {
      return stage.label;
    }
  }
  return SUSPENSE_STAGES[SUSPENSE_STAGES.length - 1].label;
}

export function StudentSuspenseLoader({
  open,
  school,
  studentIdentifier,
  durationMs = 10000,
}: StudentSuspenseLoaderProps) {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const [progress, setProgress] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(totalSeconds);

  useEffect(() => {
    if (!open) {
      setProgress(0);
      setSecondsLeft(totalSeconds);
      return;
    }

    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, (elapsed / durationMs) * 100);
      const rem = Math.max(1, Math.ceil((durationMs - elapsed) / 1000));
      setProgress(pct);
      setSecondsLeft(elapsed >= durationMs ? 1 : rem);
      if (elapsed < durationMs) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open, durationMs, totalSeconds]);

  if (!open) return null;

  const ringRadius = 62;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const dashOffset = ringCircumference * (1 - progress / 100);
  const stageCaption = getStageLabel(secondsLeft);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-testid="student-suspense-overlay"
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-lg p-4 text-white"
    >
      <div className="relative w-full max-w-md rounded-3xl border border-white/15 bg-slate-900/95 shadow-2xl px-7 py-9 text-center overflow-hidden">
        {/* Soft atmospheric glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full blur-3xl opacity-35"
          style={{ background: 'radial-gradient(circle, var(--accent-primary) 0%, transparent 70%)' }}
        />

        {/* School header */}
        <div className="relative z-10 flex flex-col items-center">
          <div className="w-12 h-12 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center overflow-hidden mb-3">
            {school?.logoUrl ? (
              <img
                src={school.logoUrl}
                alt={`Logo ${school.name}`}
                className="w-full h-full object-contain p-1.5"
              />
            ) : (
              <GraduationCap className="w-6 h-6 text-white" aria-hidden="true" />
            )}
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-300">
            {school?.name || 'Portal Pengumuman Kelulusan'}
          </p>
          {studentIdentifier && (
            <p className="mt-1 text-xs font-mono text-slate-400">
              Peserta: {studentIdentifier}
            </p>
          )}
        </div>

        {/* Dramatic 10-second radial countdown */}
        <div className="relative z-10 my-7 flex items-center justify-center">
          <div className="relative w-40 h-40 flex items-center justify-center">
            {/* Expanding pulse halo */}
            <span
              aria-hidden="true"
              className="animate-suspense-ring absolute inset-2 rounded-full border-2 border-sky-400/50"
            />
            <svg className="w-40 h-40 -rotate-90" viewBox="0 0 144 144" aria-hidden="true">
              <circle
                cx="72"
                cy="72"
                r={ringRadius}
                fill="none"
                stroke="rgba(255,255,255,0.12)"
                strokeWidth="6"
              />
              <circle
                cx="72"
                cy="72"
                r={ringRadius}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span
                data-testid="suspense-countdown-number"
                className="font-editorial text-5xl font-bold text-white tabular-nums leading-none"
              >
                {secondsLeft}
              </span>
              <span className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-sky-300">
                Detik
              </span>
            </div>
          </div>
        </div>

        {/* Escalating stage caption */}
        <div className="relative z-10">
          <h3 className="font-editorial text-lg font-semibold text-white">
            Membuka Hasil Kelulusan...
          </h3>
          <p className="mt-2 text-xs text-slate-300 min-h-[2.25rem] leading-relaxed">
            {stageCaption}
          </p>

          {/* Linear progress indicator */}
          <div className="mt-5 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-400 via-indigo-400 to-emerald-400 transition-[width] duration-75"
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="mt-3 inline-flex items-center gap-1.5 text-[11px] text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            <span>Mohon tunggu sebentar, tetap di halaman ini</span>
          </div>
        </div>
      </div>
    </div>
  );
}
