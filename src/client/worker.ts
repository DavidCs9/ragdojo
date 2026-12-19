// Web Worker: ghost previews and AI decisions, so the UI never freezes.
import { initPhysics } from '../core/sim';
import { chooseMove } from '../ai/search';
import { computeGhost } from './compute';

const ctx = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((e: MessageEvent) => void) | null };
const ready = initPhysics().then(
  () => ctx.postMessage({ ready: true }),
  e => { ctx.postMessage({ error: String(e) }); throw e; },
);

ctx.onmessage = async (ev: MessageEvent) => {
  const d = ev.data;
  try {
    await ready;
    if (d.kind === 'ghost') {
      const result = computeGhost(d.match, d.side, d.move);
      ctx.postMessage({ id: d.id, ok: true, result }, result ? result.poses.map(p => p.buffer) : []);
    } else {
      const result = chooseMove(d.match, d.side, d.config, d.seed);
      ctx.postMessage({ id: d.id, ok: true, result });
    }
  } catch (e) {
    ctx.postMessage({ id: d.id, ok: false, message: String(e) });
  }
};
