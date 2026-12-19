// First-visit state, seen tips and preferences. localStorage can throw
// (private mode, sandboxed pages), so every access is guarded.
import type { Difficulty, Personality } from '../ai/agent';

export type TipKey = 'hit' | 'fall' | 'grip' | 'out' | 'dismember';
export interface Prefs {
  visited: boolean; // finished the guided first turn
  tips: Partial<Record<TipKey, boolean>>;
  difficulty: Difficulty;
  personality: Personality;
  ghost: boolean;
  lastReplay: string | null;
}

const KEY = 'ragdojo.v1';
const DEFAULTS: Prefs = { visited: false, tips: {}, difficulty: 'facil', personality: 'equilibrado', ghost: true, lastReplay: null };
let mem: Prefs | null = null;

export function prefs(): Prefs {
  if (mem) return mem;
  let saved: Partial<Prefs> = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* ignore */ }
  mem = { ...DEFAULTS, ...saved, tips: { ...(saved.tips || {}) } };
  return mem;
}
export function savePrefs(patch: Partial<Prefs>) {
  mem = { ...prefs(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch { /* ignore */ }
}
