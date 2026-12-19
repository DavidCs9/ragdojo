import { initPhysics, newMatch, resolveTurn, allHold } from '../src/core/sim';
await initPhysics();
let m = newMatch(9);
m.rs.fighters.forEach((f, s) => f.bodies.forEach(b => b.x += s ? 0.9 : -0.9));
const o = resolveTurn(m, [allHold(), allHold()], { record: true });
for (let k = 0; k < 60; k += 4) { const f = o.frames[k]; console.log(k, 'footF x', f[30].toFixed(4), 'y', f[31].toFixed(4), 'a', (f[32]*57.3).toFixed(2), ' footB x', f[33].toFixed(4), 'y', f[34].toFixed(4), 'a', (f[35]*57.3).toFixed(2), ' pelvis x', f[3].toFixed(4)); }
