import { initPhysics, newMatch, resolveTurn, allHold } from '../src/core/sim';
await initPhysics();
const m = newMatch(3);
for (const it of [12]) { const t = performance.now(); for (let i = 0; i < 40; i++) resolveTurn(m, [allHold(), allHold()]); console.log(it, ((performance.now() - t) / 40).toFixed(2)); }
