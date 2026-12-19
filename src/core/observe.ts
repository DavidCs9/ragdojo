// Observation for agents: the same thing a person sees, from the agent's side.
// The agent always sees itself as the fighter on the left; if it plays Azul
// the whole state arrives mirrored.
import { JOINTS, NPIECES, PIECES, relToFlex } from './body';
import { mirrorMatch } from './mirror';
import { gone, relAngle } from './sim';
import type { MatchState, Mode, Side } from './types';

export interface Observation {
  round: number;
  turn: number;
  wins: [number, number]; // [self, rival]
  points: [number, number];
  width: number;
  edge: [number, number]; // distance from each fighter's outermost piece to its nearer edge (m)
  self: FighterObs;
  rival: FighterObs;
  revealed: { self: Mode[]; rival: Mode[] }[]; // moves of earlier turns of this round
}
export interface FighterObs {
  modes: Mode[];
  grips: [boolean, boolean];
  holding: (string | null)[]; // piece held by each hand
  lost: string[]; // pieces torn off
  pieces: { name: string; x: number; y: number; a: number; vx: number; vy: number; w: number }[];
  flex: number[]; // current flexion of the 9 joints, degrees
}

/** Turn a match into an egocentric observation for `side`. */
export function observe(m: MatchState, side: Side): Observation {
  const v = side === 0 ? m : mirrorMatch(m);
  const f = (s: Side): FighterObs => {
    const fs = v.rs.fighters[s];
    const dir = s === 0 ? 1 : -1;
    return {
      modes: [...fs.modes],
      grips: [fs.grips[0], fs.grips[1]],
      holding: fs.links.map(l => (l ? PIECES[l.piece].label : null)),
      lost: PIECES.filter((_, p) => fs.detached[p]).map(p => p.label),
      pieces: fs.bodies.map((b, p) => ({ name: PIECES[p].name, x: b.x, y: b.y, a: b.a, vx: b.vx, vy: b.vy, w: b.w })),
      flex: JOINTS.map((j, i) => Math.round(relToFlex(j.key, relAngle(fs, i), dir))),
    };
  };
  const edge = (s: Side) => {
    const fs = v.rs.fighters[s];
    let worst = Infinity;
    for (let p = 0; p < NPIECES; p++) {
      if (gone(fs, p)) continue;
      worst = Math.min(worst, v.rs.width / 2 - Math.abs(fs.bodies[p].x));
    }
    return Math.round(worst * 100) / 100;
  };
  const revealed = m.history
    .filter(h => h.round === m.round)
    .map(h => ({ self: [...h.moves[side].joints], rival: [...h.moves[(1 - side) as Side].joints] }));
  return {
    round: m.round, turn: m.rs.turn, wins: [v.wins[0], v.wins[1]],
    points: [v.rs.fighters[0].points, v.rs.fighters[1].points], width: v.rs.width,
    edge: [edge(0), edge(1)], self: f(0), rival: f(1), revealed,
  };
}

const MODE_TEXT: Record<Mode, string> = { c: 'contraer', e: 'extender', h: 'mantener', r: 'relajar' };

/** The same observation as plain Spanish text, for language-model agents. */
export function observationText(o: Observation): string {
  const fighter = (who: string, f: FighterObs, edge: number) => {
    const joints = JOINTS.map((j, i) => `${j.label}: ${MODE_TEXT[f.modes[i]]} (${f.flex[i]}°)`).join('; ');
    const chest = f.pieces[0], pelvis = f.pieces[1];
    const grips = f.grips.map((g, i) => `${i ? 'mano trasera' : 'mano delantera'} ${g ? (f.holding[i] ? `agarrando ${f.holding[i]}` : 'agarre activo') : 'suelta'}`).join(', ');
    return [
      `${who}: pecho a x=${chest.x.toFixed(2)} m, altura ${chest.y.toFixed(2)} m, inclinación ${(chest.a * 57.3).toFixed(0)}°; cadera a altura ${pelvis.y.toFixed(2)} m.`,
      `  A ${edge.toFixed(2)} m de la orilla. ${grips}.${f.lost.length ? ' Perdió: ' + f.lost.join(', ') + '.' : ''}`,
      `  Articulaciones: ${joints}.`,
    ].join('\n');
  };
  return [
    `Round ${o.round}, turno ${o.turn}. Rounds ganados: tú ${o.wins[0]}, rival ${o.wins[1]}. Puntos del round: tú ${o.points[0]}, rival ${o.points[1]}.`,
    `Tatami de ${o.width.toFixed(1)} m. Tú estás a la izquierda mirando a la derecha.`,
    fighter('Tú', o.self, o.edge[0]),
    fighter('Rival', o.rival, o.edge[1]),
    o.revealed.length ? 'Jugadas anteriores del rival: ' + o.revealed.map((r, i) => `T${i + 1} [${r.rival.join('')}]`).join(' ') : '',
    'Responde con 9 estados (c, e, h, r) en el orden: cintura, hombro del., hombro tras., codo del., codo tras., cadera del., cadera tras., rodilla del., rodilla tras.; y los dos agarres (sí/no).',
  ].filter(Boolean).join('\n');
}
