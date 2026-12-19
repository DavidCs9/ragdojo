// Mirroring: swap Rojo and Azul and reflect x. Used by the mirror test and
// by the egocentric observation (an agent always sees itself on the left).
import { NPIECES } from './body';
import type { FighterState, MatchState } from './types';

export function mirrorFighter(f: FighterState): FighterState {
  return {
    ...JSON.parse(JSON.stringify(f)),
    bodies: f.bodies.map(b => ({ x: -b.x, y: b.y, a: -b.a, vx: -b.vx, vy: b.vy, w: -b.w })),
    ankleRest: [-f.ankleRest[0], -f.ankleRest[1]],
    links: f.links.map(l => (l ? { piece: l.piece, la: [-l.la[0], l.la[1]], lb: [-l.lb[0], l.lb[1]] } : null)),
  };
}

/** The same match seen from the other side: sides swapped, x reflected. */
export function mirrorMatch(m: MatchState): MatchState {
  const c: MatchState = JSON.parse(JSON.stringify(m));
  const [a, b] = m.rs.fighters;
  c.rs.fighters = [mirrorFighter(b), mirrorFighter(a)];
  c.wins = [m.wins[1], m.wins[0]];
  c.rs.contacts = m.rs.contacts.map(k => k.split(':').reverse().join(':')).sort();
  c.rs.cooldown = Object.fromEntries(Object.entries(m.rs.cooldown).map(([k, v]) => [k.split(':').reverse().join(':'), v]));
  c.rs.accum = m.rs.accum.map(x => ({ ...x, key: x.key.split(':').reverse().join(':'), scorer: x.scorer < 0 ? -1 : (1 - x.scorer) as 0 | 1, x: -x.x }));
  return c;
}
export const PIECE_COUNT = NPIECES;
