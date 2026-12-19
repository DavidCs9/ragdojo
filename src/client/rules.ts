// Pure helpers shared by the client UI and its tests (no DOM).
import { JOINTS, PIECES } from '../core/body';
import { JOINT_SPEC, SHRINK_FROM_TURN, TATAMI_SHRINK, TATAMI_START, TATAMI_SUDDEN_DEATH, TURNS_PER_ROUND } from '../core/params';
import type { GameEvent, Mode, Move, Side } from '../core/types';

/**
 * Which mode turns joint j clockwise on screen for a fighter seen facing
 * right (the planning view always shows the player's own fighter on the
 * left, facing right). In the physics, contracting turns the child by
 * sign·dir (counter-clockwise when positive); with y up drawn as y down the
 * on-screen sense is the same.
 */
export function clockwiseMode(j: number, viewDir = 1): Mode {
  const ccwIsContract = JOINT_SPEC[JOINTS[j].key].sign * viewDir > 0;
  return ccwIsContract ? 'e' : 'c';
}
export function counterClockwiseMode(j: number, viewDir = 1): Mode {
  return clockwiseMode(j, viewDir) === 'c' ? 'e' : 'c';
}

/** Rotation sense (+1 CCW in world coordinates) a mode produces for a side. */
export function modeSense(j: number, mode: Mode, side: Side): number {
  const dir = side === 0 ? 1 : -1;
  const flex = JOINT_SPEC[JOINTS[j].key].sign * dir;
  return mode === 'c' ? flex : mode === 'e' ? -flex : 0;
}

export const sideName = (s: Side) => (s === 0 ? 'Rojo' : 'Azul');
export const jointName = (j: number) => {
  const d = JOINTS[j];
  return j === 0 ? 'Cintura' : `${d.short} ${d.i === 0 ? 'del.' : 'tras.'}`;
};

export function changedJoints(prev: Mode[], next: Move): number[] {
  const out: number[] = [];
  for (let j = 0; j < next.joints.length; j++) if (next.joints[j] !== prev[j]) out.push(j);
  return out;
}

// ------------------------------------------------------------ move codec

const MODES = 'cehr';
export function encodeMove(m: Move): string {
  return m.joints.join('') + (m.grips[0] ? '1' : '0') + (m.grips[1] ? '1' : '0');
}
export function decodeMove(s: string): Move {
  if (typeof s !== 'string' || s.length !== 11) throw new Error('jugada inválida');
  const joints = s.slice(0, 9).split('') as Mode[];
  if (!joints.every(c => MODES.includes(c))) throw new Error('jugada inválida');
  return { joints, grips: [s[9] === '1', s[10] === '1'] };
}

// ------------------------------------------------------------ replay codes

export interface ReplayData {
  v: string; // rules version
  seed: number;
  moves: [Move, Move][];
  hashes?: string[]; // state hash after each turn, to verify
}

function b64urlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(code: string): string {
  let s = code.trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeReplay(r: ReplayData): string {
  const obj: Record<string, unknown> = { v: r.v, seed: r.seed, moves: r.moves.map(([a, b]) => [encodeMove(a), encodeMove(b)]) };
  if (r.hashes) obj.h = r.hashes;
  return b64urlEncode(JSON.stringify(obj));
}

export function decodeReplay(code: string): ReplayData {
  // Accept a bare code or a link that carries it after "#replay=" / "?replay=".
  const m = /replay=([A-Za-z0-9_\-]+)/.exec(code);
  let obj: { v?: unknown; seed?: unknown; moves?: unknown; h?: unknown };
  try { obj = JSON.parse(b64urlDecode(m ? m[1] : code)); } catch { throw new Error('El código no es un replay válido'); }
  if (typeof obj.v !== 'string' || typeof obj.seed !== 'number' || !Array.isArray(obj.moves)) throw new Error('El código no es un replay válido');
  const moves = obj.moves.map((t: unknown) => {
    if (!Array.isArray(t) || t.length !== 2) throw new Error('El código no es un replay válido');
    return [decodeMove(t[0]), decodeMove(t[1])] as [Move, Move];
  });
  const hashes = Array.isArray(obj.h) && obj.h.every(x => typeof x === 'string') ? (obj.h as string[]) : undefined;
  return { v: obj.v, seed: obj.seed >>> 0, moves, hashes };
}

// ------------------------------------------------------------ event text

const label = (p: number) => PIECES[p]?.label ?? 'pieza';
const hand = (h: 0 | 1) => (h === 0 ? 'mano delantera' : 'mano trasera');

/** One line per event, in Spanish, for the turn summary. null = not shown. */
export function describeEvent(e: GameEvent): { text: string; points?: number; side?: Side } | null {
  switch (e.t) {
    case 'hit': {
      const other = sideName((1 - e.scorer) as Side);
      return { text: `${sideName(e.scorer)}: ${label(e.piece)} golpea ${label(e.victim)} de ${other}`, points: e.points, side: e.scorer };
    }
    case 'grip': return { text: `¡Agarre! ${sideName(e.side)} sujeta ${label(e.piece)} con la ${hand(e.hand)}`, side: e.side };
    case 'release': return e.broke ? { text: `Se rompe el agarre de ${sideName(e.side)} (${hand(e.hand)})`, side: e.side } : null;
    case 'dismember': return { text: `¡${sideName(e.side)} pierde ${label(e.piece)}!`, points: undefined, side: e.side };
    case 'fall': return { text: `${sideName(e.side)} toca el piso con ${label(e.piece)}`, side: e.side };
    case 'out': return { text: `${sideName(e.side)} sale del tatami (${label(e.piece)})`, side: e.side };
    case 'ko': return { text: `${sideName(e.side)} pierde una pierna entera: KO`, side: e.side };
    case 'shrink': return { text: `El tatami se encoge a ${e.width.toFixed(1)} m` };
    case 'round': return { text: e.result.detail };
  }
}

/** Big title for the end of a round. */
export function roundTitle(r: { winner: Side; reason: string; replay?: boolean; loserReason?: string }): string {
  if (r.replay) return '¡Empate total!';
  const loser = sideName((1 - r.winner) as Side);
  switch (r.reason) {
    case 'caida': return `¡${loser} cae!`;
    case 'salida': return `¡${loser} sale!`;
    case 'ko': return '¡KO!';
    case 'puntos': return `${sideName(r.winner)} gana por puntos`;
    default: return `${sideName(r.winner)} gana por centro`;
  }
}
export const REASON_WORD: Record<string, string> = {
  caida: 'caída', salida: 'salida del tatami', ko: 'KO', puntos: 'puntos', centro: 'desempate por centro',
};

/** Tatami width during a given turn (the core shrinks it at the turn start). */
export function widthForTurn(turn: number): number {
  if (turn > TURNS_PER_ROUND) return TATAMI_SUDDEN_DEATH;
  if (turn >= SHRINK_FROM_TURN) return TATAMI_START - TATAMI_SHRINK * (turn - SHRINK_FROM_TURN + 1);
  return TATAMI_START;
}
