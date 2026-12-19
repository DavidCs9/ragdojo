import { beforeAll, describe, expect, it } from 'vitest';
import { chooseMove } from '../src/ai/search';
import type { AgentConfig } from '../src/ai/agent';
import { mixSeed } from '../src/core/math';
import { allHold, hashMatch, initPhysics, newMatch, resolveTurn, validMove } from '../src/core/sim';
import type { MatchState, Move } from '../src/core/types';

beforeAll(async () => { await initPhysics(); });

const medio: AgentConfig = { difficulty: 'medio', personality: 'equilibrado' };
const facil: AgentConfig = { difficulty: 'facil', personality: 'impredecible' };

/** A match a couple of turns in, so the state is not the trivial start. */
function midMatch(seed: number): MatchState {
  let m = newMatch(seed);
  for (let t = 0; t < 2 && m.winner === null; t++) {
    const a = chooseMove(m, 0, facil, t).move, b = chooseMove(m, 1, facil, t + 100).move;
    m = resolveTurn(m, [a, b]).match;
  }
  return m;
}

describe('IA de búsqueda', () => {
  it('es determinista: mismas entradas, misma jugada', () => {
    for (const seed of [3, 8]) {
      const m = midMatch(seed);
      for (const side of [0, 1] as const) {
        const a = chooseMove(m, side, medio, 42), b = chooseMove(JSON.parse(JSON.stringify(m)), side, medio, 42);
        expect(b.move).toEqual(a.move);
        expect(b.line).toBe(a.line);
      }
    }
  });

  it('devuelve una jugada válida y no modifica la partida', () => {
    const m = midMatch(5);
    const before = hashMatch(m), json = JSON.stringify(m);
    for (const cfg of [facil, medio]) {
      const d = chooseMove(m, 1, cfg, 7);
      expect(validMove(d.move)).toBe(true);
      expect(d.evaluated).toBeGreaterThan(0);
      expect(d.line === null || typeof d.line === 'string').toBe(true);
    }
    expect(hashMatch(m)).toBe(before);
    expect(JSON.stringify(m)).toBe(json);
  });

  it('medio le gana a un rival que siempre mantiene', () => {
    let aiWins = 0;
    for (let i = 0; i < 6; i++) {
      const seed = 200 + i, side = (i % 2) as 0 | 1;
      let m = newMatch(seed);
      for (let t = 0; t < 20 && m.winner === null; t++) {
        const moves: [Move, Move] = [allHold(), allHold()];
        moves[side] = chooseMove(m, side, medio, mixSeed(seed, t)).move;
        m = resolveTurn(m, moves).match;
      }
      if (m.winner === side) aiWins++;
    }
    expect(aiWins).toBeGreaterThanOrEqual(4);
  }, 90_000);
});
