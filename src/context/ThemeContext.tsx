import React, { createContext, useContext, useEffect, useState } from 'react';
import type { AppFontId, AppThemeId, BgAnimationId } from '../types/portal';

interface ThemeOption {
  id: AppThemeId;
  name: string;
  mode: 'light' | 'dark';
  swatchBg: string;
  swatchAccent: string;
  description: string;
}

interface FontOption {
  id: AppFontId;
  name: string;
  pairing: string;
}

interface AnimationOption {
  id: BgAnimationId;
  name: string;
  description: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'executive-navy',
    name: 'Executive Navy',
    mode: 'light',
    swatchBg: '#f5f7fb',
    swatchAccent: '#1b365d',
    description: 'Klasik berwibawa, cerah & bersih',
  },
  {
    id: 'midnight-slate',
    name: 'Midnight Slate',
    mode: 'dark',
    swatchBg: '#0b1120',
    swatchAccent: '#3b82f6',
    description: 'Mode gelap modern kontras tinggi',
  },
  {
    id: 'emerald-scholar',
    name: 'Emerald Scholar',
    mode: 'light',
    swatchBg: '#f3f7f5',
    swatchAccent: '#0f5132',
    description: 'Hijau akademis lembut & tenang',
  },
  {
    id: 'royal-obsidian',
    name: 'Royal Obsidian',
    mode: 'dark',
    swatchBg: '#101217',
    swatchAccent: '#d4a359',
    description: 'Gelap elegan aksen emas lembut',
  },
  {
    id: 'porcelain-cobalt',
    name: 'Porcelain Cobalt',
    mode: 'light',
    swatchBg: '#fafafa',
    swatchAccent: '#2563eb',
    description: 'Minimalis galeri & biru kobalt',
  },
  {
    id: 'crimson-chancellor',
    name: 'Crimson Chancellor',
    mode: 'light',
    swatchBg: '#fbf6f6',
    swatchAccent: '#881337',
    description: 'Marun rektorat prestisius & hangat',
  },
  {
    id: 'nordic-aurora',
    name: 'Nordic Aurora',
    mode: 'light',
    swatchBg: '#f2f8fa',
    swatchAccent: '#0f766e',
    description: 'Biru-toska sejuk khas Skandinavia',
  },
  {
    id: 'amber-parchment',
    name: 'Amber Parchment',
    mode: 'light',
    swatchBg: '#faf6ef',
    swatchAccent: '#9a5212',
    description: 'Krem perkamen klasik & aksen tembaga',
  },
  {
    id: 'indigo-nocturne',
    name: 'Indigo Nocturne',
    mode: 'dark',
    swatchBg: '#0e1026',
    swatchAccent: '#818cf8',
    description: 'Biru malam elegan dengan aksen nila',
  },
  {
    id: 'graphite-mint',
    name: 'Graphite Mint',
    mode: 'dark',
    swatchBg: '#0d1514',
    swatchAccent: '#2dd4bf',
    description: 'Grafit gelap dengan aksen mint segar',
  },
];

export const FONT_OPTIONS: FontOption[] = [
  { id: 'editorial', name: 'Editorial Serif', pairing: 'Fraunces + Plus Jakarta Sans' },
  { id: 'modern-geo', name: 'Modern Geometric', pairing: 'Outfit + DM Sans' },
  { id: 'executive-sans', name: 'Executive Grotesk', pairing: 'Bricolage Grotesque + Manrope' },
  { id: 'classic-academic', name: 'Classic Academic', pairing: 'Playfair Display + Public Sans' },
  { id: 'diploma-serif', name: 'Diploma Ceremonial', pairing: 'Cormorant Garamond + Plus Jakarta Sans' },
  { id: 'urban-minimal', name: 'Urban Minimal', pairing: 'Urbanist + DM Sans' },
  { id: 'scholarly-book', name: 'Scholarly Book', pairing: 'Source Serif 4 + Lora' },
  { id: 'editorial-contrast', name: 'Editorial Contrast', pairing: 'Bodoni Moda + Manrope' },
];

export const ANIMATION_OPTIONS: AnimationOption[] = [
  { id: 'aurora-mesh', name: 'Aurora Soft Mesh', description: 'Cahaya gradien halus bergerak lembut' },
  { id: 'geometric-grid', name: 'Architectural Grid', description: 'Kisi geometris halus dengan pendaran' },
  { id: 'floating-ribbons', name: 'Silk Light Ribbons', description: 'Pita cahaya diagonal elegan' },
  { id: 'constellation-dots', name: 'Constellation Field', description: 'Titik bintang lembut mengambang pelan' },
  { id: 'orbital-rings', name: 'Orbital Meridian', description: 'Cincin orbit tipis berputar tenang' },
  { id: 'prism-beams', name: 'Prism Light Beams', description: 'Sorotan prisma vertikal meluncur halus' },
  { id: 'wave-horizon', name: 'Wave Horizon', description: 'Gelombang cakrawala berlapis lembut' },
  { id: 'none', name: 'Statis Minimalis', description: 'Tanpa animasi latar belakang' },
];

interface ThemeContextValue {
  theme: AppThemeId;
  font: AppFontId;
  bgAnimation: BgAnimationId;
  isDark: boolean;
  setTheme: (theme: AppThemeId) => void;
  setFont: (font: AppFontId) => void;
  setBgAnimation: (anim: BgAnimationId) => void;
}

const STORAGE_KEY = 'portal_kelulusan_appearance_v1';

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialAppearance(): {
  theme: AppThemeId;
  font: AppFontId;
  bgAnimation: BgAnimationId;
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<{
        theme: AppThemeId;
        font: AppFontId;
        bgAnimation: BgAnimationId;
      }>;
      return {
        theme: THEME_OPTIONS.some((t) => t.id === parsed.theme)
          ? parsed.theme!
          : 'executive-navy',
        font: FONT_OPTIONS.some((f) => f.id === parsed.font) ? parsed.font! : 'editorial',
        bgAnimation: ANIMATION_OPTIONS.some((a) => a.id === parsed.bgAnimation)
          ? parsed.bgAnimation!
          : 'aurora-mesh',
      };
    }
  } catch {
    // Ignore restricted storage
  }
  return {
    theme: 'executive-navy',
    font: 'editorial',
    bgAnimation: 'aurora-mesh',
  };
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const initial = readInitialAppearance();
  const [theme, setTheme] = useState<AppThemeId>(initial.theme);
  const [font, setFont] = useState<AppFontId>(initial.font);
  const [bgAnimation, setBgAnimation] = useState<BgAnimationId>(initial.bgAnimation);

  const isDark = THEME_OPTIONS.find((t) => t.id === theme)?.mode === 'dark';

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-font', font);
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme, font, bgAnimation }));
    } catch {
      // Ignore storage quota errors
    }
  }, [theme, font, bgAnimation, isDark]);

  return (
    <ThemeContext.Provider
      value={{ theme, font, bgAnimation, isDark, setTheme, setFont, setBgAnimation }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useAppTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useAppTheme must be used within ThemeProvider');
  }
  return ctx;
}
