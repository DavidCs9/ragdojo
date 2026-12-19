// Search AI: simulate candidate moves with the real core and keep the one
// that scores best. The rival is assumed to repeat its current move (on
// dificil also to hold everything, keeping the worse case). Personalities
// only change the weights and the lines; difficulty sets how many candidates
// are tried and how much noise blurs the scores.
import { NJOINTS, NPIECES, P } from '../core/body';
import { mixSeed, rng, wrap } from '../core/math';
import * as K from '../core/params';
import { allHold, cloneMove, currentMove, gone, resolveTurn } from '../core/sim';
import type { FighterState, GameEvent, MatchState, Mode, Move, Side, TurnOutput } from '../core/types';
import type { AgentConfig, ChooseMove, Difficulty, Personality } from './agent';

const MODES: Mode[] = ['c', 'e', 'h', 'r'];

// ------------------------------------------------------------ settings

interface Level {
  candidates: number;
  noise: number; // score noise (uniform ±noise)
  followUp: number; // best candidates re-checked one more turn ahead
  worstCase: boolean; // also simulate the rival holding everything
}
const LEVELS: Record<Difficulty, Level> = {
  facil: { candidates: 12, noise: 60, followUp: 0, worstCase: false },
  medio: { candidates: 35, noise: 12, followUp: 3, worstCase: false },
  dificil: { candidates: 80, noise: 2, followUp: 6, worstCase: true },
};

interface Weights {
  round: number; // winning / losing the round
  points: number; // per point of difference gained this turn
  self: number; // own stability
  rival: number; // rival instability
  approach: number; // closing the distance
  edge: number; // own distance to the edge
  pick: number; // choose among the top `pick`
}
const WEIGHTS: Record<Personality, Weights> = {
  equilibrado: { round: 1000, points: 4, self: 1, rival: 1, approach: 15, edge: 1, pick: 1 },
  agresivo: { round: 1000, points: 7, self: 0.6, rival: 1.5, approach: 40, edge: 0.6, pick: 1 },
  defensivo: { round: 1000, points: 3, self: 1.8, rival: 0.7, approach: 0, edge: 2, pick: 1 },
  impredecible: { round: 1000, points: 4, self: 1, rival: 1.1, approach: 15, edge: 1, pick: 4 },
};

// ------------------------------------------------------------ candidates

// Joint order: waist, shoulder F/B, elbow F/B, hip F/B, knee F/B. 'c' flexes.
const T = (s: string, grips: [boolean, boolean] = [false, false]): Move => ({ joints: s.split('') as Mode[], grips });
const TEMPLATES: Move[] = [
  T('hhhhhhhhh'), // hold everything
  T('hhhhhcheh'), // front kick: hip forward, knee straight
  T('ccceehehe'), // push: arms forward and straight, back leg drives
  T('ccceecece'), // lunge: lean in, front knee bends, back leg extends
  T('hhhhhcccc'), // crouch
  T('hcchhhhhh', [true, true]), // grab
  T('ccceehhhh', [true, true]), // reach and grab
  T('chhhhhhhh'), // bow / headbutt
  T('ehhhhhhhh'), // lean back
  T('hhhhhehhh'), // sweep the front leg back
  T('hhhhhhhee'), // stand tall
  T('heehhhhhh'), // arms down
];

function mutate(base: Move, r: () => number): Move {
  const m = cloneMove(base);
  const k = 1 + Math.floor(r() * 3);
  for (let i = 0; i < k; i++) {
    const j = Math.floor(r() * NJOINTS);
    const cur = m.joints[j];
    let mode = MODES[Math.floor(r() * 4)];
    if (mode === cur) mode = MODES[(MODES.indexOf(cur) + 1 + Math.floor(r() * 3)) % 4];
    m.joints[j] = mode;
  }
  if (r() < 0.25) { const h = r() < 0.5 ? 0 : 1; m.grips[h] = !m.grips[h]; }
  return m;
}

const moveKey = (m: Move) => m.joints.join('') + (m.grips[0] ? 'G' : 'g') + (m.grips[1] ? 'G' : 'g');

function candidates(match: MatchState, side: Side, n: number, r: () => number): Move[] {
  const out: Move[] = [];
  const seen = new Set<string>();
  const add = (m: Move) => { const k = moveKey(m); if (!seen.has(k) && out.length < n) { seen.add(k); out.push(m); } };
  const cur = currentMove(match, side);
  add(cur);
  // Templates in a seeded order so facil does not always try the same few.
  const tmpl = TEMPLATES.map(t => cloneMove(t));
  for (let i = tmpl.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [tmpl[i], tmpl[j]] = [tmpl[j], tmpl[i]]; }
  const nTmpl = Math.min(tmpl.length, Math.max(4, Math.round(n * 0.3)));
  for (let i = 0; i < nTmpl; i++) add(tmpl[i]);
  // Mutations: mostly of the current move, some of templates (with current grips).
  for (let tries = 0; out.length < n && tries < n * 6; tries++) {
    const base = r() < 0.7 ? cur : { joints: tmpl[Math.floor(r() * tmpl.length)].joints, grips: cur.grips };
    add(mutate(base, r));
  }
  return out;
}

// ------------------------------------------------------------ evaluation

function nextWidth(turn: number): number {
  if (turn > K.TURNS_PER_ROUND) return K.TATAMI_SUDDEN_DEATH;
  return turn >= K.SHRINK_FROM_TURN ? K.TATAMI_START - K.TATAMI_SHRINK * (turn - K.SHRINK_FROM_TURN + 1) : K.TATAMI_START;
}

/** Distance from the fighter's outermost piece to the nearer edge of a tatami of width w. */
function edgeMargin(f: FighterState, w: number): number {
  let worst = Infinity;
  for (let p = 0; p < NPIECES; p++) if (!gone(f, p)) worst = Math.min(worst, w / 2 - Math.abs(f.bodies[p].x));
  return worst;
}

/** How well a fighter stands, roughly 0..130 for a healthy upright fighter. */
function stability(f: FighterState, width: number, edgeW: number): number {
  const c = f.bodies[P.chest], pv = f.bodies[P.pelvis];
  let s = 0;
  s += 60 * Math.min(Math.max(c.y, 0), 1.4);
  s += 30 * Math.min(Math.max(pv.y, 0), 1.1);
  s -= 45 * Math.abs(wrap(c.a));
  s -= 6 * (Math.abs(c.vx) + Math.abs(c.vy) + 0.3 * Math.abs(c.w));
  const m = edgeMargin(f, width);
  s += edgeW * 40 * Math.min(m, 0.8);
  if (m < 0.3) s -= edgeW * 120 * (0.3 - m);
  // Head/chest leaning out past the feet is a fall in the making.
  const feetX = (f.bodies[P.ftF].x + f.bodies[P.ftB].x) / 2;
  s -= 25 * Math.max(0, Math.abs(c.x - feetX) - 0.25);
  for (let p = 0; p < NPIECES; p++) if (f.detached[p]) s -= 40;
  return s;
}

interface Outcome { score: number; gain: number; ended: 1 | -1 | 0; out: TurnOutput }

function evaluate(out: TurnOutput, side: Side, w: Weights): Outcome {
  const rival = (1 - side) as Side;
  let score = 0, mine = 0, theirs = 0, ended: 1 | -1 | 0 = 0;
  for (const e of out.events as GameEvent[]) {
    if (e.t === 'hit') { if (e.scorer === side) mine += e.points; else theirs += e.points; }
    else if (e.t === 'dismember') score += e.side === rival ? 150 * w.rival : -150 * w.self;
    else if (e.t === 'round' && !e.result.replay) {
      const sign = e.result.winner === side ? 1 : -1;
      ended = sign;
      score += sign * (w.round + 3 * (K.STEPS_PER_TURN - e.result.step));
      if (out.match.winner !== null) score += sign * 500;
    }
  }
  const gain = mine - theirs;
  score += w.points * gain;
  if (!ended) {
    const rs = out.match.rs;
    const width = nextWidth(rs.turn);
    const me = rs.fighters[side], him = rs.fighters[rival];
    score += w.self * stability(me, width, w.edge) - w.rival * stability(him, width, 1);
    const dist = Math.abs(me.bodies[P.chest].x - him.bodies[P.chest].x);
    score -= w.approach * dist;
    // Points standing at the end of regulation decide the round.
    if (rs.turn > K.TURNS_PER_ROUND - 1) score += 2 * w.points * (me.points - him.points);
  }
  return { score, gain, ended, out };
}

function simulate(match: MatchState, side: Side, mine: Move, theirs: Move): TurnOutput {
  const moves: [Move, Move] = side === 0 ? [mine, theirs] : [theirs, mine];
  return resolveTurn(match, moves);
}

/** One more turn: we either keep going or hold; the rival keeps its modes. */
function followUp(o: Outcome, side: Side, w: Weights): number {
  const m = o.out.match;
  if (o.ended || m.winner !== null) return 0;
  const rival = (1 - side) as Side;
  const rv = currentMove(m, rival);
  let best = -Infinity;
  for (const mv of [currentMove(m, side), { joints: allHold().joints, grips: currentMove(m, side).grips } as Move]) {
    const e = evaluate(simulate(m, side, mv, rv), side, w);
    best = Math.max(best, e.score);
  }
  return best;
}

// ------------------------------------------------------------ lines

type LineKind = 'start' | 'hit' | 'win' | 'losing' | 'grab';
const LINES: Record<Personality, Record<LineKind, string[]>> = {
  equilibrado: {
    start: ['Con calma y buena base.', 'A ver qué traes.', 'Que gane el mejor.'],
    hit: ['¡Esa entró limpia!', 'Punto para mí.', 'Bien colocada.'],
    win: ['Creo que esta es mía.', 'Se te va el equilibrio…'],
    losing: ['Todavía queda round.', 'Paciencia, paciencia.', 'Me estás leyendo bien.'],
    grab: ['Te tengo.', 'Ven para acá.'],
  },
  agresivo: {
    start: ['¡A romper huesos!', 'Hoy no te salvas.', '¡Al frente, sin miedo!'],
    hit: ['¡Toma!', '¡Y hay más de donde vino esa!', '¡Sentiste eso!'],
    win: ['¡Al suelo!', '¡Fuera de mi tatami!', '¡Se acabó!'],
    losing: ['¡Eso no me dolió!', '¡Ahora sí me enojaste!', 'Ven, no corras.'],
    grab: ['¡No te me escapas!', '¡Ahora eres mío!'],
  },
  defensivo: {
    start: ['Primero, no caerse.', 'Tú ataca; yo espero.', 'Bien plantado.'],
    hit: ['Te metiste solo.', 'Contragolpe.', 'Gracias por acercarte.'],
    win: ['Paciencia premiada.', 'Te pasaste de largo.'],
    losing: ['Firmes, todavía firmes.', 'No me vas a tumbar.', 'Aguanta, aguanta…'],
    grab: ['Quieto ahí.', 'Te sujeto.'],
  },
  impredecible: {
    start: ['¿Y si hago la vaca?', 'Hoy improviso.', 'Ni yo sé qué voy a hacer.'],
    hit: ['¡Ja! No lo viste venir.', '¿Eso fue a propósito? Sí. Claro.', '¡Sorpresa!'],
    win: ['¡Baile de la victoria!', '¡Física, amiga mía!'],
    losing: ['Plan B. O C. ¿Cuál iba?', 'Era parte del plan.', 'Uy.'],
    grab: ['¡Abrazo!', 'Hola, ¿bailamos?'],
  },
};

function pickLine(match: MatchState, side: Side, p: Personality, best: Outcome, r: () => number): string | null {
  const me = match.rs.fighters[side], him = match.rs.fighters[1 - side];
  let kind: LineKind | null = null, prob = 0;
  if (best.ended === 1) { kind = 'win'; prob = 0.6; }
  else if (best.gain >= 25) { kind = 'hit'; prob = 0.5; }
  else if (match.rs.turn === 1) { kind = 'start'; prob = 0.5; }
  else if (match.wins[1 - side] > match.wins[side] || him.points - me.points >= 15) { kind = 'losing'; prob = 0.2; }
  else if (best.out.events.some(e => e.t === 'grip' && e.side === side)) { kind = 'grab'; prob = 0.4; }
  if (!kind || r() >= prob) return null;
  const list = LINES[p][kind];
  return list[Math.floor(r() * list.length)];
}

// ------------------------------------------------------------ the agent

export const chooseMove: ChooseMove = (match, side, config: AgentConfig, seed) => {
  if (match.winner !== null) return { move: currentMove(match, side), line: null, evaluated: 0 };
  const level = LEVELS[config.difficulty];
  const w = WEIGHTS[config.personality];
  const r = rng(mixSeed(mixSeed(seed >>> 0, match.history.length), side * 7 + match.round));
  const rival = (1 - side) as Side;
  // The rival's move this turn is unknown: assume it keeps its current modes.
  const rivalGuesses: Move[] = [currentMove(match, rival)];
  if (level.worstCase) rivalGuesses.push({ joints: allHold().joints, grips: currentMove(match, rival).grips });

  const cands = candidates(match, side, level.candidates, r);
  let evaluated = 0;
  const scored = cands.map(mv => {
    let worst: Outcome | null = null;
    for (const rv of rivalGuesses) {
      const o = evaluate(simulate(match, side, mv, rv), side, w);
      evaluated++;
      if (!worst || o.score < worst.score) worst = o;
    }
    const o = worst!;
    return { mv, o, total: o.score + (r() * 2 - 1) * level.noise };
  });
  scored.sort((a, b) => b.total - a.total);
  // Look one turn further for the leaders: falls often come a turn late.
  if (level.followUp > 0) {
    const k = Math.min(level.followUp, scored.length);
    for (let i = 0; i < k; i++) {
      const s = scored[i];
      if (s.o.ended) continue;
      s.total = 0.6 * s.total + 0.4 * followUp(s.o, side, w);
      evaluated += 2;
    }
    scored.sort((a, b) => b.total - a.total);
  }
  let pick = 0;
  if (w.pick > 1) {
    // Only among options close to the best, so it is odd but not suicidal.
    const top = scored.slice(0, w.pick).filter(s => s.total > scored[0].total - 150);
    pick = Math.floor(r() * top.length);
  }
  const best = scored[pick];
  return { move: cloneMove(best.mv), line: pickLine(match, side, config.personality, best.o, r), evaluated };
};
