import RAPIER from '@dimforge/rapier2d-deterministic-compat';
import { initPhysics, newMatch, resolveTurn, allHold } from '../src/core/sim';
await initPhysics();
const m = newMatch(3);
let t = performance.now(); for (let i = 0; i < 50; i++) resolveTurn(m, [allHold(), allHold()]); console.log('full turn ms', ((performance.now() - t) / 50).toFixed(2));
// raw stepping cost: one world with 24 bodies
const w = new RAPIER.World({ x: 0, y: -10 }); w.timestep = 1 / 120; w.integrationParameters.numSolverIterations = 12;
t = performance.now(); for (let i = 0; i < 50; i++) { const o = resolveTurn(m, [allHold(), allHold()]); void o; } 
