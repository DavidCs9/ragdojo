// Heavy work off the UI thread: the ghost preview and the AI decision run in
// Web Workers. If workers are unavailable (e.g. a sandboxed page with an
// opaque origin) the same functions run inline, yielding to the UI first.
import { HAND_LOCAL, NPIECES, P } from '../core/body';
import { currentMove, resolveTurn } from '../core/sim';
import type { AgentConfig, Decision } from '../ai/agent';
import type { MatchState, Move, Side } from '../core/types';

export interface GhostResult {
  poses: Float32Array[]; // own side only: NPIECES × (x,y,a), at ~1/3, ~2/3 and end
  grips: { x: number; y: number }[]; // where a grip would close
}

/** Simulate the player's move assuming the rival repeats its current modes. */
export function computeGhost(match: MatchState, side: Side, move: Move): GhostResult | null {
  if (match.winner !== null) return null;
  const rival = currentMove(match, (1 - side) as Side);
  const moves: [Move, Move] = side === 0 ? [move, rival] : [rival, move];
  const out = resolveTurn(match, moves, { record: true });
  const n = NPIECES * 3, off = side * n;
  const pick = (i: number) => out.frames[Math.min(out.frames.length - 1, i)].slice(off, off + n);
  const grips: GhostResult['grips'] = [];
  for (const e of out.events) {
    if (e.t !== 'grip' || e.side !== side) continue;
    const f = out.frames[Math.max(0, e.step - 1)];
    const k = off + (e.hand === 0 ? P.faF : P.faB) * 3;
    const x = f[k], y = f[k + 1], a = f[k + 2];
    grips.push({ x: x - Math.sin(a) * HAND_LOCAL[1], y: y + Math.cos(a) * HAND_LOCAL[1] });
  }
  return { poses: [pick(19), pick(39), pick(59)], grips };
}

type Req =
  | { kind: 'ghost'; match: MatchState; side: Side; move: Move }
  | { kind: 'decide'; match: MatchState; side: Side; config: AgentConfig; seed: number };

interface Pending { req: Req; resolve: (v: unknown) => void; reject: (e: unknown) => void }

let inlineSearch: Promise<typeof import('../ai/search')> | null = null;
async function runInline(req: Req): Promise<unknown> {
  await new Promise(r => setTimeout(r, 0));
  if (req.kind === 'ghost') return computeGhost(req.match, req.side, req.move);
  inlineSearch ??= import('../ai/search');
  const { chooseMove } = await inlineSearch;
  return chooseMove(req.match, req.side, req.config, req.seed);
}

/** One worker (or the inline fallback) processing requests in order. */
class Lane {
  private worker: Worker | null = null;
  private ready = false;
  private failed = false;
  private seq = 0;
  private pending = new Map<number, Pending>();

  constructor() {
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent) => this.onMessage(ev.data);
      this.worker.onerror = ev => { ev.preventDefault?.(); this.fail(); };
    } catch {
      this.failed = true;
    }
  }

  private fail() {
    if (this.failed) return;
    this.failed = true;
    this.worker?.terminate();
    this.worker = null;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) runInline(p.req).then(p.resolve, p.reject);
  }

  private onMessage(d: { ready?: boolean; error?: string; id?: number; ok?: boolean; result?: unknown }) {
    if (d.ready) { this.ready = true; return; }
    if (d.error && d.id === undefined) { this.fail(); return; }
    const p = this.pending.get(d.id!);
    if (!p) return;
    this.pending.delete(d.id!);
    if (d.ok) p.resolve(d.result);
    else runInline(p.req).then(p.resolve, p.reject); // fall back for this request
  }

  run<T>(req: Req): Promise<T> {
    if (this.failed || !this.worker) return runInline(req) as Promise<T>;
    return new Promise<T>((resolve, reject) => {
      const id = ++this.seq;
      this.pending.set(id, { req, resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({ id, ...req });
    });
  }

  get usingWorker() { return !this.failed && !!this.worker && this.ready; }
}

let ghostLane: Lane | null = null;
let aiLane: Lane | null = null;
let ghostSeq = 0;

/** Ghost preview; resolves null when a newer request superseded this one. */
export async function requestGhost(match: MatchState, side: Side, move: Move): Promise<GhostResult | null> {
  ghostLane ??= new Lane();
  const mine = ++ghostSeq;
  const r = await ghostLane.run<GhostResult | null>({ kind: 'ghost', match, side, move });
  return mine === ghostSeq ? r : null;
}

export function requestDecision(match: MatchState, side: Side, config: AgentConfig, seed: number): Promise<Decision> {
  aiLane ??= new Lane();
  return aiLane.run<Decision>({ kind: 'decide', match, side, config, seed });
}

/** Start both workers early so WASM is loaded before the first request. */
export function warmUp() {
  ghostLane ??= new Lane();
  aiLane ??= new Lane();
}
