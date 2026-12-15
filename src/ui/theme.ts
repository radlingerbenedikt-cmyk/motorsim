import { useEffect, useState } from 'react';

export const THEMES: { id: string; name: string; swatch: [string, string] }[] = [
  { id: 'dark', name: 'Nacht (Standard)', swatch: ['#0f172a', '#f59e0b'] },
  { id: 'carbon', name: 'Carbon / Rot', swatch: ['#171717', '#ef4444'] },
  { id: 'racing', name: 'Racing Green', swatch: ['#0d1f19', '#facc15'] },
  { id: 'oem', name: 'OEM Blau', swatch: ['#0b1734', '#38bdf8'] },
  { id: 'lime', name: 'Violett / Lime', swatch: ['#16132a', '#84cc16'] },
  { id: 'contrast', name: 'Hoher Kontrast', swatch: ['#000000', '#facc15'] },
  { id: 'light', name: 'Hell (Werkstatt)', swatch: ['#f8fafc', '#d97706'] },
];

const KEY = 'motorsim.theme';
const listeners = new Set<(t: string) => void>();

export function getTheme(): string {
  try {
    return localStorage.getItem(KEY) || 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(t: string) {
  if (t === 'dark') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

export function setTheme(t: string) {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* ignore */
  }
  applyTheme(t);
  listeners.forEach((f) => f(t));
}

/** current skin (re-renders on change; canvas charts rebuild with the new colours) */
export function useTheme(): string {
  const [t, setT] = useState(getTheme);
  useEffect(() => {
    listeners.add(setT);
    return () => {
      listeners.delete(setT);
    };
  }, []);
  return t;
}

/** resolved colour of a CSS variable (for canvas drawing) */
export function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}
