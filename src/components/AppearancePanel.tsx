import { Check, Sparkles, Type, Palette } from 'lucide-react';
import {
  ANIMATION_OPTIONS,
  FONT_OPTIONS,
  THEME_OPTIONS,
  useAppTheme,
} from '../context/ThemeContext';

interface AppearancePanelProps {
  compact?: boolean;
}

export function AppearancePanel({ compact = false }: AppearancePanelProps) {
  const { theme, font, bgAnimation, setTheme, setFont, setBgAnimation } = useAppTheme();

  return (
    <div className={compact ? 'space-y-5' : 'space-y-7'}>
      {/* Theme Selection */}
      <div>
        <div className="flex items-center justify-between gap-2 text-xs font-semibold theme-text-secondary mb-3">
          <span className="inline-flex items-center gap-2">
            <Palette className="w-3.5 h-3.5 theme-accent-text" aria-hidden="true" />
            <span>Tema Warna Aplikasi</span>
          </span>
          <span className="text-[11px] font-medium theme-muted tabular-nums">
            {THEME_OPTIONS.length} pilihan
          </span>
        </div>
        <div
          className={`grid gap-2.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'}`}
        >
          {THEME_OPTIONS.map((opt) => {
            const active = theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`theme-option-${opt.id}`}
                onClick={() => setTheme(opt.id)}
                className={`text-left p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                  active
                    ? 'theme-accent-soft border-[var(--accent-primary)]'
                    : 'theme-surface theme-border hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-8 h-8 rounded-lg border border-black/15 flex items-center justify-center shrink-0"
                    style={{ backgroundColor: opt.swatchBg }}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full"
                      style={{ backgroundColor: opt.swatchAccent }}
                    />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold theme-text truncate">{opt.name}</div>
                    <div className="text-[11px] theme-muted truncate">{opt.description}</div>
                  </div>
                </div>
                {active && <Check className="w-4 h-4 theme-accent-text shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Font Pairing Selection */}
      <div>
        <div className="flex items-center justify-between gap-2 text-xs font-semibold theme-text-secondary mb-3">
          <span className="inline-flex items-center gap-2">
            <Type className="w-3.5 h-3.5 theme-accent-text" aria-hidden="true" />
            <span>Pasangan Tipografi (Font)</span>
          </span>
          <span className="text-[11px] font-medium theme-muted tabular-nums">
            {FONT_OPTIONS.length} pilihan
          </span>
        </div>
        <div className={`grid gap-2.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
          {FONT_OPTIONS.map((opt) => {
            const active = font === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`font-option-${opt.id}`}
                onClick={() => setFont(opt.id)}
                className={`text-left px-3.5 py-2.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                  active
                    ? 'theme-accent-soft border-[var(--accent-primary)]'
                    : 'theme-surface theme-border hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold theme-text">{opt.name}</div>
                  <div className="text-[11px] theme-muted truncate">{opt.pairing}</div>
                </div>
                {active && <Check className="w-4 h-4 theme-accent-text shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Background Animation Selection */}
      <div>
        <div className="flex items-center justify-between gap-2 text-xs font-semibold theme-text-secondary mb-3">
          <span className="inline-flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 theme-accent-text" aria-hidden="true" />
            <span>Animasi Latar Belakang</span>
          </span>
          <span className="text-[11px] font-medium theme-muted tabular-nums">
            {ANIMATION_OPTIONS.length} pilihan
          </span>
        </div>
        <div className={`grid gap-2.5 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
          {ANIMATION_OPTIONS.map((opt) => {
            const active = bgAnimation === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`anim-option-${opt.id}`}
                onClick={() => setBgAnimation(opt.id)}
                className={`text-left px-3.5 py-2.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                  active
                    ? 'theme-accent-soft border-[var(--accent-primary)]'
                    : 'theme-surface theme-border hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold theme-text">{opt.name}</div>
                  <div className="text-[11px] theme-muted truncate">{opt.description}</div>
                </div>
                {active && <Check className="w-4 h-4 theme-accent-text shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
