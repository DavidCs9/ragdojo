import { beforeAll, describe, expect, it } from 'vitest';
import { currentMove, initPhysics, newMatch, resolveTurn } from '../src/core/sim';
import { JOINTS } from '../src/core/body';
import type { Move } from '../src/core/types';
import { clockwiseMode, counterClockwiseMode, decodeMove, decodeReplay, encodeMove, encodeReplay, modeSense, widthForTurn } from '../src/client/rules';
import { computeGhost } from '../src/client/compute';

beforeAll(async () => { await initPhysics(); });

describe('cliente: códigos de replay', () => {
  it('codifica y decodifica jugadas', () => {
    const m: Move = { joints: ['c', 'e', 'h', 'r', 'h', 'c', 'h', 'e', 'r'], grips: [true, false] };
    expect(decodeMove(encodeMove(m))).toEqual(m);
    expect(() => decodeMove('zzz')).toThrow();
  });
  it('un replay re-simula la partida y sus hashes coinciden', () => {
    let m = newMatch(42);
    for (let t = 0; t < 4 && m.winner === null; t++) {
      const a = currentMove(m, 0); a.joints[5] = t % 2 ? 'e' : 'c';
      const b = currentMove(m, 1); b.joints[1] = 'c';
      m = resolveTurn(m, [a, b]).match;
    }
    const code = encodeReplay({ v: m.version, seed: m.seed, moves: m.history.map(h => h.moves), hashes: m.history.map(h => h.hash) });
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    const r = decodeReplay(code);
    expect(decodeReplay('https://x/#replay=' + code)).toEqual(r);
    let x = newMatch(r.seed);
    r.moves.forEach((mv, i) => { x = resolveTurn(x, mv).match; expect(x.history[i].hash).toBe(r.hashes![i]); });
    expect(() => decodeReplay('no-es-un-replay')).toThrow();
  });
});

describe('cliente: cruz y fantasma', () => {
  it('arriba y abajo son estados opuestos y coinciden con el sentido de giro', () => {
    for (let j = 0; j < JOINTS.length; j++) {
      const cw = clockwiseMode(j), ccw = counterClockwiseMode(j);
      expect(new Set([cw, ccw])).toEqual(new Set(['c', 'e']));
      expect(modeSense(j, cw, 0)).toBeLessThan(0); // Rojo faces right: CW is negative
    }
    expect(counterClockwiseMode(5)).toBe('c'); // contraer la cadera sube la pierna hacia adelante
  });
  it('el tatami se encoge desde el turno 3', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(widthForTurn)).toEqual([4.5, 4.5, 4, 3.5, 3, 2.5, 2]);
  });
  it('el fantasma da tres poses del propio lado', () => {
    const m = newMatch(3);
    const mv = currentMove(m, 0); mv.joints[5] = 'c';
    const g = computeGhost(m, 0, mv)!;
    expect(g.poses).toHaveLength(3);
    expect(g.poses[2].length).toBe(36);
  });
});
