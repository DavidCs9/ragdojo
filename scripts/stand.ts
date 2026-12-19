import { initPhysics, newMatch, resolveTurn, allHold, newRound } from '../src/core/sim';
import { GUARD_NAMES } from '../src/core/params';
import { fighterGap } from '../src/core/body';
await initPhysics();
let t0 = performance.now(), turns = 0;
for (let seed = 1; seed <= 24; seed++) {
  let m = newMatch(seed);
  const g = m.rs.fighters.map(f => f.guard).join('/');
  const gap = fighterGap(m.rs.fighters[0].bodies, m.rs.fighters[1].bodies).toFixed(3);
  let end = 'aguanta';
  for (let t = 0; t < 6; t++) {
    const out = resolveTurn(m, [allHold(), allHold()]); turns++;
    const r = out.events.find(e => e.t === 'round');
    if (r && r.t === 'round') { end = `T${t + 1} paso ${r.result.step}: ${r.result.detail}`; break; }
    m = out.match;
  }
  const ch = m.rs.fighters.map(f => f.bodies[0].y.toFixed(2)).join(',');
  console.log(seed, g, 'gap', gap, end, 'chestY', ch);
}
console.log('ms/turn', ((performance.now() - t0) / turns).toFixed(2));
