import { initPhysics, newMatch, resolveTurn, currentMove } from '../src/core/sim';
import { rng } from '../src/core/math';
import type { Move, Mode } from '../src/core/types';
await initPhysics();
const MODES: Mode[] = ['c', 'e', 'h', 'r'];
const N = Number(process.argv[2] ?? 30);
const reasons: Record<string, number> = {}; const turnsPerRound: number[] = []; let hits = 0, dism = 0, grips = 0, maxImp = 0; const imps: number[] = [];
let t0 = performance.now(), turns = 0;
for (let seed = 1; seed <= N; seed++) {
  const r = rng(seed * 7919);
  let m = newMatch(seed);
  const mk = (side: 0 | 1): Move => { const mv = currentMove(m, side); const k = 1 + Math.floor(r() * 3);
    for (let i = 0; i < k; i++) mv.joints[Math.floor(r() * 9)] = MODES[Math.floor(r() * 4)];
    if (r() < 0.2) mv.grips[Math.floor(r() * 2)] = r() < 0.5; return mv; };
  while (m.winner === null) {
    const o = resolveTurn(m, [mk(0), mk(1)]); turns++;
    for (const e of o.events) {
      if (e.t === 'hit') { hits++; imps.push(e.impulse); maxImp = Math.max(maxImp, e.impulse); }
      if (e.t === 'dismember') dism++;
      if (e.t === 'grip') grips++;
      if (e.t === 'round') { reasons[e.result.reason] = (reasons[e.result.reason] ?? 0) + 1; turnsPerRound.push(e.result.turn); }
    }
    m = o.match;
  }
}
imps.sort((a, b) => a - b);
const q = (p: number) => imps[Math.floor(p * (imps.length - 1))]?.toFixed(1);
turnsPerRound.sort((a, b) => a - b);
console.log({ matches: N, reasons, medianTurnsPerRound: turnsPerRound[turnsPerRound.length >> 1], hitsPerMatch: (hits / N).toFixed(1), dismPerMatch: (dism / N).toFixed(2), gripsPerMatch: (grips / N).toFixed(1), impulse: { p50: q(.5), p90: q(.9), p99: q(.99), max: maxImp.toFixed(1) }, msPerTurn: ((performance.now() - t0) / turns).toFixed(1) });
