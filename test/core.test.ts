import { beforeAll, describe, expect, it } from 'vitest';
import { allHold, currentMove, hashMatch, initPhysics, newMatch, newRound, resolveTurn } from '../src/core/sim';
import { fighterGap, P } from '../src/core/body';
import { mirrorMatch } from '../src/core/mirror';
import { rng } from '../src/core/math';
import { GUARD_NAMES, START_GAP_MAX, START_GAP_MIN } from '../src/core/params';
import type { MatchState, Mode, Move } from '../src/core/types';

beforeAll(async () => { await initPhysics(); });

const MODES: Mode[] = ['c', 'e', 'h', 'r'];
function randomGame(seed: number, maxTurns = 30) {
  const r = rng(seed * 31 + 7);
  let m = newMatch(seed);
  const moves: [Move, Move][] = [];
  const hashes: string[] = [];
  for (let t = 0; t < maxTurns && m.winner === null; t++) {
    const mv = ([0, 1] as const).map(s => {
      const x = currentMove(m, s);
      for (let i = 0; i < 2; i++) x.joints[Math.floor(r() * 9)] = MODES[Math.floor(r() * 4)];
      if (r() < 0.2) x.grips[0] = !x.grips[0];
      return x;
    }) as [Move, Move];
    const out = resolveTurn(m, mv);
    m = out.match; moves.push(mv); hashes.push(m.history[m.history.length - 1].hash);
  }
  return { m, moves, hashes };
}

describe('determinismo', () => {
  it('mismas jugadas, mismo hash en cada turno', () => {
    for (const seed of [1, 2, 3]) {
      const a = randomGame(seed), b = randomGame(seed);
      expect(a.hashes.length).toBeGreaterThan(2);
      expect(b.hashes).toEqual(a.hashes);
    }
  });
  it('el replay re-simula la partida y coincide', () => {
    const g = randomGame(5);
    let m = newMatch(5);
    for (let i = 0; i < g.moves.length; i++) {
      m = resolveTurn(m, g.moves[i]).match;
      expect(m.history[i].hash).toBe(g.hashes[i]);
    }
  });
  it('resolver es puro: no modifica el estado de entrada', () => {
    const m = newMatch(9);
    const before = hashMatch(m);
    resolveTurn(m, [allHold(), allHold()]);
    expect(hashMatch(m)).toBe(before);
  });
  it('el estado serializado a JSON continúa igual que el original', () => {
    const g = randomGame(11, 3);
    const copy: MatchState = JSON.parse(JSON.stringify(g.m));
    if (g.m.winner !== null) return;
    const mv: [Move, Move] = [allHold(), allHold()];
    expect(resolveTurn(copy, mv).match.history.at(-1)!.hash).toBe(resolveTurn(g.m, mv).match.history.at(-1)!.hash);
  });
});

describe('reglas', () => {
  it('cada round empieza sin piezas encimadas y con 5 a 15 cm de holgura', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rs = newRound(seed, 1, 0);
      const gap = fighterGap(rs.fighters[0].bodies, rs.fighters[1].bodies);
      expect(gap).toBeGreaterThanOrEqual(START_GAP_MIN - 0.002);
      expect(gap).toBeLessThanOrEqual(START_GAP_MAX + 0.002);
    }
  });
  it('todas las guardias aparecen', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) newRound(seed, 1, 0).fighters.forEach(f => seen.add(f.guard));
    expect([...seen].sort()).toEqual([...GUARD_NAMES].sort());
  });
  it('todo mantener aguanta 6 turnos sin caer', () => {
    for (let seed = 1; seed <= 8; seed++) {
      let m = newMatch(seed);
      for (let t = 0; t < 6; t++) {
        const out = resolveTurn(m, [allHold(), allHold()]);
        expect(out.events.filter(e => e.t === 'fall' || e.t === 'out')).toEqual([]);
        m = out.match;
      }
    }
  });
  it('relajar todo termina en caída', () => {
    let m = newMatch(4);
    const relax: Move = { joints: new Array(9).fill('r'), grips: [false, false] };
    let fell = false;
    for (let t = 0; t < 3 && !fell; t++) {
      const out = resolveTurn(m, [relax, allHold()]);
      fell = out.events.some(e => e.t === 'fall' && e.side === 0);
      m = out.match;
    }
    expect(fell).toBe(true);
  });
  it('el tatami se encoge desde el turno 3', () => {
    let m = newMatch(2);
    const widths: number[] = [];
    for (let t = 0; t < 6 && m.rs.turn <= 6 && m.round === 1; t++) {
      m = resolveTurn(m, [allHold(), allHold()]).match;
      widths.push(m.rs.width);
    }
    expect(widths.slice(0, 5)).toEqual([4.5, 4.5, 4.0, 3.5, 3.0]);
  });
  it('una partida termina con un ganador al mejor de 3', () => {
    const g = randomGame(21, 80);
    expect(g.m.winner).not.toBeNull();
    expect(Math.max(...g.m.wins)).toBe(2);
  });
  it('una jugada inválida deja todo como estaba', () => {
    const m = newMatch(3);
    const bad = { joints: ['x'], grips: [false] } as unknown as Move;
    const a = resolveTurn(m, [bad, allHold()]).match.history.at(-1)!.hash;
    const b = resolveTurn(m, [allHold(), allHold()]).match.history.at(-1)!.hash;
    expect(a).toBe(b);
  });
});

describe('sin ventaja de lado', () => {
  const kick: Move = { joints: ['h', 'c', 'h', 'h', 'h', 'c', 'h', 'e', 'h'], grips: [false, false] };
  const diff = (a: MatchState, b: MatchState) => Math.max(...[P.chest, P.pelvis, P.ftF, P.faF].flatMap(p => [
    Math.abs(a.rs.fighters[0].bodies[p].x + b.rs.fighters[1].bodies[p].x),
    Math.abs(a.rs.fighters[0].bodies[p].y - b.rs.fighters[1].bodies[p].y)]));
  it('sin contacto, la jugada espejada da el resultado espejado (1 mm)', () => {
    for (const seed of [3, 8, 13]) {
      const m = newMatch(seed);
      m.rs.fighters.forEach((f, s) => f.bodies.forEach(b => (b.x += s ? 0.6 : -0.6)));
      expect(diff(resolveTurn(m, [kick, allHold()]).match, resolveTurn(mirrorMatch(m), [allHold(), kick]).match)).toBeLessThan(0.001);
    }
  });
  it('con contacto, los mismos eventos y el resultado dentro de 10 cm', () => {
    for (const seed of [3, 8, 13]) {
      const m = newMatch(seed);
      const a = resolveTurn(m, [kick, allHold()]), b = resolveTurn(mirrorMatch(m), [allHold(), kick]);
      expect(b.events.map(e => e.t)).toEqual(a.events.map(e => e.t));
      expect(diff(a.match, b.match)).toBeLessThan(0.1);
    }
  });
});
