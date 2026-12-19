import { initPhysics, newMatch, resolveTurn, allHold } from '../src/core/sim';
import { mirrorMatch } from '../src/core/mirror';
import { P } from '../src/core/body';
await initPhysics();
const kick = { joints: ['h', 'c', 'h', 'h', 'h', 'c', 'h', 'e', 'h'] as any, grips: [false, false] as [boolean, boolean] };
for (const apart of [0, 1]) for (const seed of [3, 8, 13]) {
  const m = newMatch(seed);
  if (apart) m.rs.fighters.forEach((f, s) => f.bodies.forEach(b => b.x += s ? 0.6 : -0.6));
  const oa = resolveTurn(m, [kick, allHold()]); const ob = resolveTurn(mirrorMatch(m), [allHold(), kick]);
  const a = oa.match.rs.fighters, b = ob.match.rs.fighters;
  const d = [P.chest, P.pelvis, P.ftF, P.faF].map(p => Math.max(Math.abs(a[0].bodies[p].x + b[1].bodies[p].x), Math.abs(a[0].bodies[p].y - b[1].bodies[p].y)).toFixed(4));
  console.log('apart', apart, 'seed', seed, d.join(' '), 'hits', oa.events.filter(e => e.t === 'hit').length, ob.events.filter(e => e.t === 'hit').length, 'contacts', oa.match.rs.contacts.length);
}
