import { initPhysics, newMatch, resolveTurn, allHold, relAngle } from '../src/core/sim';
import { JOINTS, relToFlex } from '../src/core/body';
await initPhysics();
let m = newMatch(Number(process.argv[2] ?? 9));
if (process.argv[3]) m.rs.fighters.forEach((f, s) => f.bodies.forEach(b => b.x += s ? 0.9 : -0.9));
const show = (lbl: string) => {
  const f = m.rs.fighters[0];
  const fl = JOINTS.map((j, i) => relToFlex(j.key, relAngle(f, i), 1).toFixed(0)).join(' ');
  const b = f.bodies;
  console.log(lbl, 'pelvis', b[1].x.toFixed(2), b[1].y.toFixed(2), (b[1].a*57.3).toFixed(0), 'chest a', (b[0].a*57.3).toFixed(0), 'feet y', b[10].y.toFixed(3), b[11].y.toFixed(3), 'flex', fl);
};
show('t0');
for (let t = 0; t < 4; t++) { const o = resolveTurn(m, [allHold(), allHold()], { record: true });
  for (const k of [10, 30, 59]) { const fr = o.frames[k]; if (fr) console.log('  step', k, 'pelvis y', fr[4].toFixed(3), 'a', (fr[5]*57.3).toFixed(1), 'x', fr[3].toFixed(3)); }
  m = o.match; show('t' + (t + 1)); if (o.events.some(e => e.t === 'round')) break; }
