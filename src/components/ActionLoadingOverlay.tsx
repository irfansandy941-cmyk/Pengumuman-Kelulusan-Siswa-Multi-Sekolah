import { useEffect, useState } from 'react';
import { LogIn, LogOut, Trash2, UserPlus } from 'lucide-react';

export type ActionLoaderVariant = 'login' | 'logout' | 'add-student' | 'delete-student';

export interface ActionLoaderState {
  variant: ActionLoaderVariant;
  title: string;
  subtitle: string;
  durationMs?: number;
}

export async function runWithMinDuration<T>(
  task: () => Promise<T>,
  minMs = 3000,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await task();
    const elapsed = Date.now() - startedAt;
    if (elapsed < minMs) {
      await new Promise((resolve) => setTimeout(resolve, minMs - elapsed));
    }
    return result;
  } catch (err) {
    const elapsed = Date.now() - startedAt;
    if (elapsed < minMs) {
      await new Promise((resolve) => setTimeout(resolve, minMs - elapsed));
    }
    throw err;
  }
}

export function ActionLoadingOverlay({ state }: { state: ActionLoaderState | null }) {
  const durationMs = state?.durationMs ?? 3000;
  const [progress, setProgress] = useState(0);
  const [remainingSec, setRemainingSec] = useState(Math.ceil(durationMs / 1000));

  useEffect(() => {
    if (!state) {
      setProgress(0);
      return;
    }
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, (elapsed / durationMs) * 100);
      const rem = Math.max(1, Math.ceil((durationMs - elapsed) / 1000));
      setProgress(pct);
      setRemainingSec(elapsed >= durationMs ? 0 : rem);
      if (elapsed < durationMs) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [state, durationMs]);

  if (!state) return null;

  const isDestructive = state.variant === 'delete-student';
  const Icon =
    state.variant === 'login'
      ? LogIn
      : state.variant === 'logout'
        ? LogOut
        : state.variant === 'add-student'
          ? UserPlus
          : Trash2;

  const ringRadius = 34;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const dashOffset = ringCircumference * (1 - progress / 100);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-testid="action-loading-overlay"
      data-loader-variant={state.variant}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-sm rounded-2xl theme-surface border theme-border shadow-2xl p-7 text-center">
        {/* Animated circular progress ring */}
        <div className="relative w-24 h-24 mx-auto mb-5 flex items-center justify-center">
          <svg
            className="w-24 h-24 -rotate-90"
            viewBox="0 0 80 80"
            aria-hidden="true"
          >
            <circle
              cx="40"
              cy="40"
              r={ringRadius}
              fill="none"
              stroke="var(--border-subtle)"
              strokeWidth="5"
            />
            <circle
              cx="40"
              cy="40"
              r={ringRadius}
              fill="none"
              stroke={isDestructive ? '#dc2626' : 'var(--accent-primary)'}
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <div
            className={`absolute inset-3 rounded-full flex items-center justify-center ${
              isDestructive
                ? 'bg-red-500/12 text-red-600 dark:text-red-400'
                : 'theme-accent-soft theme-accent-text'
            }`}
          >
            <Icon className="w-7 h-7" aria-hidden="true" />
          </div>
        </div>

        <h3 className="font-editorial text-xl font-semibold theme-text">{state.title}</h3>
        <p className="mt-1.5 text-xs theme-muted leading-relaxed">{state.subtitle}</p>

        {/* Smooth horizontal progress bar */}
        <div className="mt-5">
          <div className="h-1.5 w-full rounded-full theme-surface-muted overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-75"
              style={{
                width: `${progress}%`,
                backgroundColor: isDestructive ? '#dc2626' : 'var(--accent-primary)',
              }}
            />
          </div>
          <div className="mt-2.5 flex items-center justify-between text-[11px] font-mono theme-muted tabular-nums">
            <span>Memproses secara otomatis...</span>
            <span>{remainingSec > 0 ? `${remainingSec} detik` : 'Selesai'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
