// The arena: keeps the current scene, runs the render loop and plays back
// the 60 recorded frames of a turn with hit-stop, shake and effects.
import { NPIECES, PIECES } from '../core/body';
import { gone, poseFrame } from '../core/sim';
import { TATAMI_START } from '../core/params';
import type { GameEvent, Move, RoundState, Side, TurnOutput } from '../core/types';
import { Arrow, Effect, FighterDraw, Renderer, Scene, handPos } from './render';
import { SIDE_PAL, reducedMotion } from './theme';

const FRAME_MS = 1000 / 60;

export function fighterDraw(rs: RoundState, side: Side): FighterDraw {
  const f = rs.fighters[side];
  return {
    gone: f.detached.map((_, p) => gone(f, p)),
    grips: [f.grips[0], f.grips[1]],
    held: [!!f.links[0], !!f.links[1]],
    strain: [f.gripAvg[0], f.gripAvg[1]],
  };
}

export function prevWidthOf(width: number): number | null {
  return width < TATAMI_START - 1e-6 ? Math.min(TATAMI_START, width + 0.5) : null;
}

interface Playback {
  pre: RoundState;
  out: TurnOutput;
  moves: [Move, Move];
  speed: number;
  t: number; // sim ms
  fired: number; // events fired
  hold: number; // real ms of hit-stop left
  onEvent?: (e: GameEvent) => void;
  done: () => void;
  draw: [FighterDraw, FighterDraw];
}

export class Stage {
  renderer: Renderer;
  scene: Scene;
  private play: Playback | null = null;
  private last = 0;
  private shakeUntil = 0;
  private shakeAmp = 0;
  private zoomUntil = 0;
  private zoomAt: { x: number; y: number } = { x: 0, y: 1 };
  private effects: Effect[] = [];
  mirror = false;
  paused = false;
  onFrame: (() => void) | null = null;

  constructor(private canvas: HTMLCanvasElement, private box: HTMLElement) {
    this.renderer = new Renderer(canvas);
    this.scene = {
      width: TATAMI_START, prevWidth: null, frame: new Float32Array(NPIECES * 6),
      fighters: [blankDraw(), blankDraw()],
    };
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(box);
    this.resize();
    const loop = (now: number) => { this.tick(now); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  resize() {
    const r = this.box.getBoundingClientRect();
    const W = Math.max(200, r.width), H = Math.max(160, r.height);
    this.canvas.style.width = W + 'px';
    this.canvas.style.height = H + 'px';
    this.renderer.resize(W, H, this.mirror);
  }

  setMirror(m: boolean) {
    if (m === this.mirror) return;
    this.mirror = m;
    this.resize();
  }

  /** Show a round state at rest. */
  showState(rs: RoundState, widthOverride?: number) {
    const p = this.play;
    this.play = null;
    p?.done();
    this.scene.frame = poseFrame(rs);
    this.scene.fighters = [fighterDraw(rs, 0), fighterDraw(rs, 1)];
    this.scene.width = widthOverride ?? rs.width;
    this.scene.prevWidth = widthOverride !== undefined && widthOverride < rs.width ? rs.width : prevWidthOf(rs.width);
  }

  clearOverlays() {
    this.scene.ghost = null; this.scene.dots = null; this.scene.arrows = undefined; this.scene.highlight = null;
  }

  setArrows(arrows: Arrow[] | undefined, t = 1) { this.scene.arrows = arrows; this.scene.arrowT = t; }

  get playing() { return !!this.play; }

  /** Animate a resolved turn. Resolves when the last frame is shown. */
  playTurn(pre: RoundState, out: TurnOutput, moves: [Move, Move], speed = 1, onEvent?: (e: GameEvent) => void): Promise<void> {
    return new Promise(done => {
      const draw: [FighterDraw, FighterDraw] = [fighterDraw(pre, 0), fighterDraw(pre, 1)];
      for (const s of [0, 1] as Side[]) for (const h of [0, 1] as const) {
        draw[s].grips[h] = moves[s].grips[h];
        if (!moves[s].grips[h]) draw[s].held[h] = false;
      }
      // a shrink happens at the very start
      const shrink = out.events.find(e => e.t === 'shrink');
      this.scene.width = shrink && shrink.t === 'shrink' ? shrink.width : pre.width;
      this.scene.prevWidth = shrink ? pre.width : prevWidthOf(pre.width);
      this.scene.fighters = draw;
      this.play = { pre, out, moves, speed, t: 0, fired: 0, hold: 0, onEvent, done, draw };
      this.scene.frame = out.frames[0];
    });
  }

  /** Stop any playback immediately (shows its last frame). */
  finishNow() {
    const p = this.play;
    if (!p) return;
    p.t = 1e9;
    p.hold = 0;
  }

  private fire(p: Playback, e: GameEvent, now: number) {
    const rm = reducedMotion();
    const fx = this.effects;
    switch (e.t) {
      case 'hit': {
        const big = e.points >= 25;
        const col = SIDE_PAL[e.scorer].text;
        fx.push({ kind: 'star', x: e.x, y: e.y, t0: now, dur: 300 });
        if (e.points > 0) fx.push({ kind: 'pop', x: e.x, y: e.y, text: `+${e.points}`, col: e.points >= 25 ? '#ffd27a' : col, t0: now, dur: 1100, size: big ? 30 : 22 });
        if (big && !rm) {
          p.hold = Math.max(p.hold, 130);
          this.shakeUntil = now + 380; this.shakeAmp = Math.min(10, 4 + e.points / 12);
          this.zoomUntil = now + 450; this.zoomAt = { x: e.x, y: e.y };
        }
        break;
      }
      case 'dismember': {
        const parts: [number, number, number][] = [];
        for (let i = 0; i < 22; i++) {
          const a = (i / 22) * Math.PI * 2 + i * 0.37;
          const sp = 1.2 + ((i * 7919) % 13) / 6;
          parts.push([Math.cos(a) * sp, Math.sin(a) * sp + 1.2, (i * 31) % 2]);
        }
        fx.push({ kind: 'sparks', x: e.x, y: e.y, t0: now, dur: 800, parts });
        fx.push({ kind: 'pop', x: e.x, y: e.y + 0.3, text: '¡Arrancada!', col: '#ffd84a', t0: now, dur: 1200, size: 20 });
        if (!rm) { p.hold = Math.max(p.hold, 160); this.shakeUntil = now + 450; this.shakeAmp = 9; }
        const g = p.draw[e.side].gone;
        for (let q = 0; q < NPIECES; q++) {
          for (let r = q; r >= 0; r = PIECES[r].parent) if (r === e.piece) { g[q] = true; break; }
        }
        break;
      }
      case 'grip': {
        p.draw[e.side].held[e.hand] = true;
        const k = Math.min(p.out.frames.length - 1, Math.max(0, e.step - 1));
        const [x, y] = handPos(p.out.frames[k], e.side, e.hand);
        fx.push({ kind: 'ring', x, y, t0: now, dur: 500, col: '#ffd84a' });
        fx.push({ kind: 'pop', x, y, text: '¡Agarre!', col: '#ffd84a', t0: now, dur: 1100, size: 18 });
        break;
      }
      case 'release':
        p.draw[e.side].held[e.hand] = false;
        if (e.broke) p.draw[e.side].grips[e.hand] = false;
        break;
      case 'fall': case 'out': case 'ko': {
        const k = Math.min(p.out.frames.length - 1, Math.max(0, e.step - 1));
        const f = p.out.frames[k];
        const o = e.side * NPIECES * 3 + (e.t === 'ko' ? 1 : e.piece) * 3;
        fx.push({ kind: 'ring', x: f[o], y: Math.max(0, f[o + 1] - 0.1), t0: now, dur: 700, col: '#ffffff' });
        const word = e.t === 'fall' ? '¡Caída!' : e.t === 'out' ? '¡Fuera!' : '¡KO!';
        fx.push({ kind: 'pop', x: f[o], y: f[o + 1] + 0.2, text: word, col: '#ffffff', t0: now, dur: 1400, size: 24 });
        if (!rm) { this.shakeUntil = now + 300; this.shakeAmp = 6; }
        break;
      }
    }
    p.onEvent?.(e);
  }

  private tick(now: number) {
    const dt = this.last ? Math.min(100, now - this.last) : 16;
    this.last = now;
    const p = this.play;
    if (p && !this.paused) {
      if (p.hold > 0) p.hold -= dt;
      else p.t += dt * p.speed;
      const n = p.out.frames.length;
      const fpos = Math.min(n - 1, p.t / FRAME_MS);
      const i = Math.floor(fpos), u = fpos - i;
      const evs = p.out.events;
      while (p.fired < evs.length && evs[p.fired].step <= i + 1) { this.fire(p, evs[p.fired], now); p.fired++; }
      this.scene.frame = i + 1 < n && u > 0 ? lerpFrame(p.out.frames[i], p.out.frames[i + 1], u) : p.out.frames[i];
      if (fpos >= n - 1 && p.hold <= 0) {
        while (p.fired < evs.length) { this.fire(p, evs[p.fired], now); p.fired++; }
        this.play = null;
        p.done();
      }
    }
    // camera
    const rm = reducedMotion();
    if (!rm && now < this.shakeUntil) {
      const a = this.shakeAmp * ((this.shakeUntil - now) / 400);
      this.scene.shake = [Math.sin(now * 0.09) * a, Math.cos(now * 0.13) * a * 0.6];
    } else this.scene.shake = undefined;
    if (!rm && now < this.zoomUntil) {
      const u = (this.zoomUntil - now) / 450;
      this.scene.zoom = { k: 1 + 0.08 * Math.sin(u * Math.PI), ...this.zoomAt };
    } else this.scene.zoom = null;
    this.effects = this.effects.filter(e => now - e.t0 < e.dur);
    this.scene.effects = this.effects;
    this.renderer.draw(this.scene, now);
    this.onFrame?.();
  }

  clearEffects() { this.effects = []; }
}

function blankDraw(): FighterDraw {
  return { gone: new Array(NPIECES).fill(false), grips: [false, false], held: [false, false], strain: [0, 0] };
}

function lerpFrame(a: Float32Array, b: Float32Array, u: number): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i += 3) {
    out[i] = a[i] + (b[i] - a[i]) * u;
    out[i + 1] = a[i + 1] + (b[i + 1] - a[i + 1]) * u;
    let d = b[i + 2] - a[i + 2];
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    out[i + 2] = a[i + 2] + d * u;
  }
  return out;
}
