// Palette, state colours and icons (from the approved mock).
import type { Mode, Side } from '../core/types';

export const PAL = {
  sky0: '#3b1d6e', sky1: '#ff8a4c', sun: '#ffd27a', mount0: '#8a4a8f', mount1: '#552a6b',
  wood: '#5b3524', woodLine: '#4a2a1c', tatami: '#ead8a0', tatamiSide: '#b4965a', edge: '#c2412d',
  ink: '#1d1030', ui0: '#1b1230', ui1: '#2a1748', grip: '#ffd84a',
};

export const SIDE_PAL: Record<Side, { f: string; b: string; t: string; name: string; text: string }> = {
  0: { f: '#ff5a46', b: '#a8261c', t: '#e23b2e', name: 'Rojo', text: '#ff6a57' },
  1: { f: '#4d97ff', b: '#1d4aa6', t: '#2f6ee8', name: 'Azul', text: '#5aa2ff' },
};

export const MODE: Record<Mode, { word: string; col: string; icon: string; filled: boolean }> = {
  c: { word: 'Contraer', col: '#ff8a3d', icon: 'M2 5 L7 10 L2 15 M18 5 L13 10 L18 15', filled: false },
  e: { word: 'Extender', col: '#4cc3ff', icon: 'M7 5 L2 10 L7 15 M13 5 L18 10 L13 15', filled: false },
  h: { word: 'Mantener', col: '#e7e0f5', icon: 'M5 5 H15 V15 H5 Z', filled: true },
  r: { word: 'Relajar', col: '#b49be6', icon: 'M2 10 C5 3 8 3 10 10 S15 17 18 10', filled: false },
};

export const ICON_CW = 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8 M21 3v5h-5';
export const ICON_CCW = 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8 M3 3v5h5';
export const ICON_GRIP = 'M5 10a5 5 0 1 0 10 0a5 5 0 1 0-10 0';

export function iconSvg(path: string, col: string, filled: boolean, size = 20, box = 20): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${box} ${box}" aria-hidden="true" focusable="false"><path d="${path}" fill="${filled ? col : 'none'}" stroke="${col}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export const reducedMotion = (): boolean => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};
