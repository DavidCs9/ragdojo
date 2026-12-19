// Canvas 2D arena: sunset dojo backdrop, perspective tatami and the fighters
// drawn from recorded frames (metres, y up) in a flat 2.5D style.
import { HAND_LOCAL, JOINTS, NPIECES, P, anchors, shapes } from '../core/body';
import { GRIP_BREAK_FORCE, TATAMI_START } from '../core/params';
import type { Mode, Side } from '../core/types';
import { MODE, PAL, SIDE_PAL } from './theme';
import { modeSense } from './rules';

export interface FighterDraw {
  gone: boolean[]; // per piece, cut off (drawn, but no joint marks)
  grips: [boolean, boolean]; // switch on
  held: [boolean, boolean]; // holding the rival
  strain: [number, number]; // averaged pull (N) per hand
}

export interface Arrow { side: Side; joint: number; mode: Mode }

export type Effect =
  | { kind: 'pop'; x: number; y: number; text: string; col: string; t0: number; dur: number; size?: number }
  | { kind: 'star'; x: number; y: number; t0: number; dur: number }
  | { kind: 'sparks'; x: number; y: number; t0: number; dur: number; parts: [number, number, number][] }
  | { kind: 'ring'; x: number; y: number; t0: number; dur: number; col: string };

export interface Scene {
  width: number;
  prevWidth: number | null;
  frame: Float32Array; // both sides
  fighters: [FighterDraw, FighterDraw];
  ghost?: { side: Side; poses: Float32Array[]; grips: { x: number; y: number }[] } | null;
  dots?: { side: Side; modes: Mode[] } | null;
  arrows?: Arrow[];
  arrowT?: number; // 0..1 reveal progress
  highlight?: { side: Side; joint: number; kind: 'sel' | 'glow' } | null;
  effects?: Effect[];
  mirror?: boolean;
  shake?: [number, number];
  zoom?: { k: number; x: number; y: number } | null;
}

export interface View { W: number; H: number; S: number; CX: number; G: number; k: number; m: 1 | -1 }

const NP3 = NPIECES * 3;

export function makeView(W: number, H: number, mirror = false): View {
  const S = W / (TATAMI_START + 1.0);
  const k = S / 68;
  return { W, H, S, CX: W / 2, G: H - 72 * Math.min(1, H / 330), k, m: mirror ? -1 : 1 };
}
export const toScreen = (v: View, x: number, y: number): [number, number] => [v.CX + v.m * x * v.S, v.G - y * v.S];

function piecePose(frame: Float32Array, side: number, p: number) {
  const o = side * NP3 + p * 3;
  return { x: frame[o], y: frame[o + 1], a: frame[o + 2] };
}
function local(b: { x: number; y: number; a: number }, lx: number, ly: number): [number, number] {
  const c = Math.cos(b.a), s = Math.sin(b.a);
  return [b.x + c * lx - s * ly, b.y + s * lx + c * ly];
}

/** World position of joint j (Move order) of a side, read from a frame. */
export function jointPos(frame: Float32Array, side: Side, j: number): [number, number] {
  const d = JOINTS[j];
  const dir = side === 0 ? 1 : -1;
  return local(piecePose(frame, side, d.parent), ...anchors(d.child, dir).pa);
}
export function handPos(frame: Float32Array, side: Side, hand: 0 | 1): [number, number] {
  return local(piecePose(frame, side, hand === 0 ? P.faF : P.faB), HAND_LOCAL[0], HAND_LOCAL[1]);
}
export function headPos(frame: Float32Array, side: Side): [number, number] {
  return local(piecePose(frame, side, P.chest), 0, PIECES_CHEST_HEAD);
}
const PIECES_CHEST_HEAD = 0.175 + 0.12;

const BACK: number[] = [P.thB, P.shB, P.ftB, P.uaB, P.faB];
const MID: number[] = [P.pelvis, P.chest];
const FRONT: number[] = [P.thF, P.shF, P.ftF, P.uaF, P.faF];
const ORDER = [...BACK, ...MID, ...FRONT];

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement | null = null;
  private bgKey = '';
  view: View = makeView(390, 330);
  private dpr = 1;
  private icons = new Map<string, Path2D>();

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize(W: number, H: number, mirror: boolean) {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
    }
    this.dpr = dpr;
    this.view = makeView(W, H, mirror);
  }

  private icon(path: string) {
    let p = this.icons.get(path);
    if (!p) { p = new Path2D(path); this.icons.set(path, p); }
    return p;
  }

  private background() {
    const v = this.view;
    const key = `${v.W}x${v.H}@${this.dpr}`;
    if (this.bg && this.bgKey === key) return this.bg;
    const c = document.createElement('canvas');
    c.width = Math.round(v.W * this.dpr); c.height = Math.round(v.H * this.dpr);
    const g = c.getContext('2d')!;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const hz = v.G - 12 * v.k;
    const sx = v.W / 390, sy = hz / 246;
    const grad = g.createLinearGradient(0, 0, 0, hz + 4);
    grad.addColorStop(0, PAL.sky0); grad.addColorStop(1, PAL.sky1);
    g.fillStyle = grad; g.fillRect(0, 0, v.W, hz + 4);
    g.fillStyle = PAL.sun; g.beginPath(); g.arc(292 * sx, 168 * sy, 46 * v.k, 0, Math.PI * 2); g.fill();
    const poly = (pts: number[], col: string) => {
      g.fillStyle = col; g.beginPath();
      for (let i = 0; i < pts.length; i += 2) g.lineTo(pts[i] * sx, pts[i + 1] * sy);
      g.lineTo(v.W, hz + 4); g.lineTo(0, hz + 4); g.closePath(); g.fill();
    };
    poly([0, 200, 58, 158, 118, 186, 188, 132, 258, 182, 330, 146, 390, 176], PAL.mount0);
    poly([0, 228, 72, 196, 140, 222, 222, 186, 300, 224, 390, 200], PAL.mount1);
    g.fillStyle = PAL.wood; g.fillRect(0, hz, v.W, v.H - hz);
    g.strokeStyle = PAL.woodLine; g.lineWidth = 2;
    for (const y of [16, 36, 60, 90, 130]) {
      const yy = hz + y * v.k;
      if (yy > v.H) break;
      g.beginPath(); g.moveTo(0, yy); g.lineTo(v.W, yy); g.stroke();
    }
    this.bg = c; this.bgKey = key;
    return c;
  }

  private tatami(width: number, prev: number | null) {
    const { ctx: g } = this;
    const v = this.view;
    const top = v.G - 14 * v.k, bot = v.G + 30 * v.k, side = v.G + 38 * v.k;
    const trap = (w: number) => {
      const ht = w * v.S * 0.47, hb = w * v.S * 0.55;
      return [[v.CX - ht, top], [v.CX + ht, top], [v.CX + hb, bot], [v.CX - hb, bot]] as [number, number][];
    };
    const path = (pts: [number, number][]) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
    const t = trap(width), hb = width * v.S * 0.55;
    g.fillStyle = PAL.tatamiSide;
    g.fillRect(v.CX - hb, bot, hb * 2, side - bot);
    path(t);
    g.fillStyle = PAL.tatami; g.fill();
    g.lineJoin = 'round'; g.strokeStyle = PAL.edge; g.lineWidth = 5; g.stroke();
    // start lines
    g.strokeStyle = 'rgba(194,65,45,.35)'; g.lineWidth = 2;
    for (const sx of [-0.5, 0.5]) {
      g.beginPath(); g.moveTo(v.CX + sx * v.S * 0.94, top + 6); g.lineTo(v.CX + sx * v.S * 1.1, bot - 6); g.stroke();
    }
    if (prev && prev > width + 0.01) {
      path(trap(prev));
      g.save(); g.setLineDash([6, 5]); g.strokeStyle = 'rgba(255,244,214,.5)'; g.lineWidth = 2; g.stroke(); g.restore();
    }
  }

  private shadow(frame: Float32Array, side: number) {
    const v = this.view;
    const pel = piecePose(frame, side, P.pelvis);
    const [x] = toScreen(v, pel.x, 0);
    const h = Math.max(0, pel.y);
    const a = Math.max(0.06, 0.3 - h * 0.12);
    this.ctx.fillStyle = `rgba(0,0,0,${a})`;
    this.ctx.beginPath();
    this.ctx.ellipse(x, v.G + 8 * v.k, 36 * v.k, 6 * v.k, 0, 0, Math.PI * 2);
    this.ctx.fill();
  }

  /** Draw a fighter. style: solid (with outline) or ghost (white, translucent). */
  private fighter(frame: Float32Array, side: Side, ghost: number, gone?: boolean[]) {
    const g = this.ctx, v = this.view;
    const pal = SIDE_PAL[side];
    const dir = side === 0 ? 1 : -1;
    const seg = (ax: number, ay: number, bx: number, by: number, r: number, col: string) => {
      const [x1, y1] = toScreen(v, ax, ay), [x2, y2] = toScreen(v, bx, by);
      const w = Math.max(4, 2 * r * v.S * 1.2);
      g.lineCap = 'round';
      if (!ghost) {
        g.strokeStyle = PAL.ink; g.lineWidth = w + 5;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2 + (x1 === x2 && y1 === y2 ? 0.01 : 0), y2); g.stroke();
      }
      g.strokeStyle = ghost ? '#ffffff' : col; g.lineWidth = w;
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2 + (x1 === x2 && y1 === y2 ? 0.01 : 0), y2); g.stroke();
    };
    g.save();
    if (ghost) g.globalAlpha = ghost;
    for (const p of ORDER) {
      const o = side * NP3 + p * 3;
      const b = { x: frame[o], y: frame[o + 1], a: frame[o + 2] };
      const col = BACK.includes(p) ? pal.b : FRONT.includes(p) ? pal.f : pal.t;
      if (gone?.[p] && !ghost) g.globalAlpha = 0.9;
      for (const s of shapes(p)) {
        if (s.tag === 'head') continue;
        if (s.box) {
          const [ax, ay] = local(b, dir * 0.04 - 0.07, 0), [bx, by] = local(b, dir * 0.04 + 0.07, 0);
          seg(ax, ay, bx, by, 0.035, col);
        } else {
          const [ax, ay] = local(b, s.ax, s.ay), [bx, by] = local(b, s.bx, s.by);
          seg(ax, ay, bx, by, s.r, col);
        }
      }
      if (p === P.chest) this.head(b, dir, pal.t, ghost > 0);
      if (gone?.[p] && !ghost) g.globalAlpha = 1;
    }
    g.restore();
  }

  private head(b: { x: number; y: number; a: number }, dir: number, col: string, ghost: boolean) {
    const g = this.ctx, v = this.view;
    const hy = 0.175 + 0.12;
    const [cx, cy] = toScreen(v, ...local(b, 0, hy));
    const r = 0.12 * v.S * 1.15;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
    if (ghost) { g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke(); return; }
    g.fillStyle = col; g.fill(); g.strokeStyle = PAL.ink; g.lineWidth = 3; g.stroke();
    // headband with tails trailing behind
    const p = (lx: number, ly: number) => toScreen(v, ...local(b, lx, ly));
    const yb = hy + 0.035;
    g.strokeStyle = '#ffffff'; g.lineWidth = Math.max(3, 4 * v.k); g.lineCap = 'round';
    g.beginPath();
    let q = p(-0.115, yb); g.moveTo(q[0], q[1]); q = p(0.115, yb); g.lineTo(q[0], q[1]);
    q = p(-dir * 0.11, yb); g.moveTo(q[0], q[1]); q = p(-dir * 0.22, yb - 0.07); g.lineTo(q[0], q[1]);
    q = p(-dir * 0.11, yb); g.moveTo(q[0], q[1]); q = p(-dir * 0.2, yb - 0.12); g.lineTo(q[0], q[1]);
    g.stroke();
    // eye on the facing side
    q = p(dir * 0.065, hy - 0.01);
    g.fillStyle = PAL.ink; g.beginPath(); g.arc(q[0], q[1], Math.max(1.8, 2.2 * v.k), 0, Math.PI * 2); g.fill();
  }

  private grips(frame: Float32Array, side: Side, f: FighterDraw) {
    const g = this.ctx, v = this.view;
    for (const h of [0, 1] as const) {
      if (!f.grips[h] || f.gone[h === 0 ? P.faF : P.faB]) continue;
      const [x, y] = toScreen(v, ...handPos(frame, side, h));
      const strain = Math.min(1, f.strain[h] / GRIP_BREAK_FORCE);
      g.lineWidth = 3;
      g.strokeStyle = strain > 0.66 ? '#ff4d3d' : strain > 0.33 ? '#ffa23d' : PAL.grip;
      g.beginPath(); g.arc(x, y, 8 * v.k + 2, 0, Math.PI * 2); g.stroke();
      if (f.held[h]) {
        g.fillStyle = 'rgba(255,216,74,.55)'; g.fill();
        // remaining strength as an arc
        g.strokeStyle = PAL.ink; g.lineWidth = 2;
        g.beginPath(); g.arc(x, y, 8 * v.k + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - strain)); g.stroke();
      }
    }
  }

  private badge(x: number, y: number, mode: Mode, r = 8) {
    const g = this.ctx;
    const m = MODE[mode];
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = PAL.ink; g.fill(); g.strokeStyle = m.col; g.lineWidth = 2; g.stroke();
    g.save(); g.translate(x - r * 0.6, y - r * 0.6); g.scale(r * 1.2 / 20, r * 1.2 / 20);
    g.strokeStyle = m.col; g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round';
    const path = this.icon(m.icon);
    if (m.filled) { g.fillStyle = m.col; g.fill(path); }
    g.stroke(path);
    g.restore();
  }

  /** Screen offset for front/back joints that share a point (shoulders, hips). */
  private jointScreen(frame: Float32Array, side: Side, j: number): [number, number] {
    const v = this.view;
    const [x, y] = toScreen(v, ...jointPos(frame, side, j));
    const d = JOINTS[j];
    if (d.key !== 'sh' && d.key !== 'hi') return [x, y];
    const dir = (side === 0 ? 1 : -1) * v.m;
    return [x + (d.i === 0 ? 1 : -1) * dir * 7, y];
  }

  private arrow(frame: Float32Array, a: Arrow, t: number) {
    const g = this.ctx, v = this.view;
    const [cx, cy] = this.jointScreen(frame, a.side, a.joint);
    const m = MODE[a.mode];
    if (a.mode === 'h' || a.mode === 'r') { this.badge(cx, cy - 20, a.mode, 9); return; }
    const sense = modeSense(a.joint, a.mode, a.side) * v.m; // + = CCW on screen
    const back = JOINTS[a.joint].i === 1;
    const r = (back ? 26 : 18) * Math.max(0.8, v.k);
    const a0 = sense > 0 ? -20 : -160, a1 = sense > 0 ? -160 : -20;
    const span = (a1 - a0) * Math.min(1, t * 1.6);
    const end = (a0 + span) * Math.PI / 180;
    g.lineCap = 'round';
    for (const [col, w] of [[PAL.ink, 8], [m.col, 4]] as const) {
      g.strokeStyle = col; g.lineWidth = w;
      g.beginPath(); g.arc(cx, cy, r, a0 * Math.PI / 180, end, sense > 0); g.stroke();
    }
    // arrowhead, tangent to the arc
    const ex = cx + r * Math.cos(end), ey = cy + r * Math.sin(end);
    const tang = end + (sense > 0 ? -Math.PI / 2 : Math.PI / 2);
    const hl = 9;
    g.fillStyle = m.col; g.strokeStyle = PAL.ink; g.lineWidth = 2;
    g.beginPath();
    g.moveTo(ex + Math.cos(tang) * hl, ey + Math.sin(tang) * hl);
    g.lineTo(ex + Math.cos(tang + 2.5) * hl * 0.8, ey + Math.sin(tang + 2.5) * hl * 0.8);
    g.lineTo(ex + Math.cos(tang - 2.5) * hl * 0.8, ey + Math.sin(tang - 2.5) * hl * 0.8);
    g.closePath(); g.stroke(); g.fill();
  }

  private effect(e: Effect, now: number) {
    const g = this.ctx, v = this.view;
    const u = (now - e.t0) / e.dur;
    if (u < 0 || u > 1) return;
    const [x, y] = toScreen(v, e.x, e.y);
    switch (e.kind) {
      case 'star': {
        const s = 1 + u * 0.6;
        g.save(); g.globalAlpha = 1 - u; g.beginPath();
        for (let i = 0; i < 16; i++) {
          const a = i * Math.PI / 8, rr = (i % 2 ? 9 : 24) * s * v.k;
          g.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
        }
        g.closePath(); g.fillStyle = '#fff3b0'; g.fill(); g.strokeStyle = '#ff8a3d'; g.lineWidth = 3; g.stroke();
        g.restore();
        break;
      }
      case 'pop': {
        g.save();
        g.globalAlpha = u < 0.75 ? 1 : 1 - (u - 0.75) / 0.25;
        const size = (e.size ?? 26) * Math.max(0.85, v.k) * (u < 0.12 ? 0.6 + u * 3.3 : 1);
        g.font = `${Math.round(size)}px Bungee, Impact, sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        const ty = y - 30 - u * 34;
        const tx = Math.max(60, Math.min(v.W - 60, x));
        g.lineWidth = 5; g.strokeStyle = PAL.ink; g.lineJoin = 'round'; g.strokeText(e.text, tx, ty);
        g.fillStyle = e.col; g.fillText(e.text, tx, ty);
        g.restore();
        break;
      }
      case 'sparks': {
        const t = u * e.dur / 1000;
        for (const [vx, vy, hue] of e.parts) {
          const px = e.x + vx * t, py = e.y + vy * t - 4.5 * t * t;
          const [sx, sy] = toScreen(v, px, py);
          g.fillStyle = hue > 0.5 ? '#ffd84a' : '#ff8a3d';
          g.globalAlpha = 1 - u;
          g.beginPath(); g.arc(sx, sy, 3.2 * (1 - u * 0.5), 0, Math.PI * 2); g.fill();
        }
        g.globalAlpha = 1;
        break;
      }
      case 'ring': {
        g.strokeStyle = e.col; g.lineWidth = 3; g.globalAlpha = 1 - u;
        g.beginPath(); g.arc(x, y, (10 + 26 * u) * v.k, 0, Math.PI * 2); g.stroke();
        g.globalAlpha = 1;
        break;
      }
    }
  }

  draw(sc: Scene, now: number) {
    const g = this.ctx, v = this.view;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, v.W, v.H);
    g.save();
    if (sc.shake) g.translate(sc.shake[0], sc.shake[1]);
    if (sc.zoom && sc.zoom.k !== 1) {
      const [zx, zy] = toScreen(v, sc.zoom.x, sc.zoom.y);
      g.translate(zx, zy); g.scale(sc.zoom.k, sc.zoom.k); g.translate(-zx, -zy);
    }
    g.drawImage(this.background(), -20, -20, v.W + 40, v.H + 40);
    this.tatami(sc.width, sc.prevWidth);
    this.shadow(sc.frame, 0); this.shadow(sc.frame, 1);

    if (sc.ghost) {
      const gs = sc.ghost.poses;
      const alphas = [0.16, 0.26, 0.5];
      gs.forEach((p, i) => {
        // poses hold one side only: build a frame view for that side
        const full = new Float32Array(NP3 * 2);
        full.set(p, sc.ghost!.side * NP3);
        this.fighter(full, sc.ghost!.side, alphas[i] ?? 0.4, undefined);
      });
      for (const q of sc.ghost.grips) {
        const [x, y] = toScreen(v, q.x, q.y);
        g.save(); g.setLineDash([4, 3]); g.strokeStyle = PAL.grip; g.lineWidth = 2.5;
        g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.stroke(); g.restore();
      }
    }

    for (const side of [0, 1] as Side[]) this.fighter(sc.frame, side, 0, sc.fighters[side].gone);
    for (const side of [0, 1] as Side[]) this.grips(sc.frame, side, sc.fighters[side]);

    if (sc.highlight) {
      const [x, y] = this.jointScreen(sc.frame, sc.highlight.side, sc.highlight.joint);
      const pulse = 0.5 + 0.5 * Math.sin(now / 220);
      g.save();
      g.strokeStyle = sc.highlight.kind === 'glow' ? '#ff8a3d' : PAL.grip;
      g.shadowColor = '#ff8a3d'; g.shadowBlur = 14;
      g.lineWidth = 3 + pulse * 2;
      g.beginPath(); g.arc(x, y, 11 + pulse * 4, 0, Math.PI * 2); g.stroke();
      g.restore();
    }
    if (sc.dots) {
      const f = sc.fighters[sc.dots.side];
      sc.dots.modes.forEach((m, j) => {
        if (m === 'h' || f.gone[JOINTS[j].child]) return;
        const [x, y] = this.jointScreen(sc.frame, sc.dots!.side, j);
        this.badge(x, y, m, 7.5);
      });
    }
    if (sc.arrows) for (const a of sc.arrows) {
      if (sc.fighters[a.side].gone[JOINTS[a.joint].child]) continue;
      this.arrow(sc.frame, a, sc.arrowT ?? 1);
    }
    if (sc.effects) for (const e of sc.effects) this.effect(e, now);
    g.restore();
  }

  /** Where a world point lands in CSS pixels (for DOM overlays). */
  screenOf(x: number, y: number): [number, number] { return toScreen(this.view, x, y); }
}

export const NP = NP3;
