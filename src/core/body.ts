// The fighter: pieces, joints, collider shapes and guard placement.
import { DEG, dcos, dsin, segSegDist } from './math';
import { GUARDS, GuardName, JOINT_SPEC, JointKey } from './params';
import type { BodyState, Side } from './types';

export const P = {
  chest: 0, pelvis: 1, uaF: 2, uaB: 3, faF: 4, faB: 5, thF: 6, thB: 7, shF: 8, shB: 9, ftF: 10, ftB: 11,
} as const;
export const NPIECES = 12;

export interface PieceDef {
  name: string;
  label: string; // Spanish, for events and text observations
  len: number;
  r: number;
  mass: number;
  up: boolean; // segment goes up from its proximal joint (torso) or down (limbs)
  parent: number; // -1 for the pelvis
  joint: number; // controllable joint index linking to parent, -1 = ankle/none
  limb: 'arm' | 'leg' | null; // for dismemberment
}

export const PIECES: PieceDef[] = [
  { name: 'chest', label: 'pecho', len: 0.35, r: 0.13, mass: 22, up: true, parent: P.pelvis, joint: 0, limb: null },
  { name: 'pelvis', label: 'cadera', len: 0.25, r: 0.12, mass: 12, up: true, parent: -1, joint: -1, limb: null },
  { name: 'uaF', label: 'brazo delantero', len: 0.30, r: 0.05, mass: 2.5, up: false, parent: P.chest, joint: 1, limb: 'arm' },
  { name: 'uaB', label: 'brazo trasero', len: 0.30, r: 0.05, mass: 2.5, up: false, parent: P.chest, joint: 2, limb: 'arm' },
  { name: 'faF', label: 'antebrazo delantero', len: 0.32, r: 0.045, mass: 2, up: false, parent: P.uaF, joint: 3, limb: 'arm' },
  { name: 'faB', label: 'antebrazo trasero', len: 0.32, r: 0.045, mass: 2, up: false, parent: P.uaB, joint: 4, limb: 'arm' },
  { name: 'thF', label: 'muslo delantero', len: 0.45, r: 0.075, mass: 8, up: false, parent: P.pelvis, joint: 5, limb: 'leg' },
  { name: 'thB', label: 'muslo trasero', len: 0.45, r: 0.075, mass: 8, up: false, parent: P.pelvis, joint: 6, limb: 'leg' },
  { name: 'shF', label: 'pierna delantera', len: 0.43, r: 0.055, mass: 3.2, up: false, parent: P.thF, joint: 7, limb: 'leg' },
  { name: 'shB', label: 'pierna trasera', len: 0.43, r: 0.055, mass: 3.2, up: false, parent: P.thB, joint: 8, limb: 'leg' },
  { name: 'ftF', label: 'pie delantero', len: 0.20, r: 0.03, mass: 3, up: false, parent: P.shF, joint: -1, limb: 'leg' },
  { name: 'ftB', label: 'pie trasero', len: 0.20, r: 0.03, mass: 3, up: false, parent: P.shB, joint: -1, limb: 'leg' },
];

/** The 9 controllable joints, in Move.joints order. */
export interface JointDef { key: JointKey; i: 0 | 1; parent: number; child: number; label: string; short: string }
export const JOINTS: JointDef[] = [
  { key: 'w', i: 0, parent: P.pelvis, child: P.chest, label: 'cintura', short: 'Cintura' },
  { key: 'sh', i: 0, parent: P.chest, child: P.uaF, label: 'hombro delantero', short: 'Hombro' },
  { key: 'sh', i: 1, parent: P.chest, child: P.uaB, label: 'hombro trasero', short: 'Hombro' },
  { key: 'el', i: 0, parent: P.uaF, child: P.faF, label: 'codo delantero', short: 'Codo' },
  { key: 'el', i: 1, parent: P.uaB, child: P.faB, label: 'codo trasero', short: 'Codo' },
  { key: 'hi', i: 0, parent: P.pelvis, child: P.thF, label: 'cadera delantera', short: 'Cadera' },
  { key: 'hi', i: 1, parent: P.pelvis, child: P.thB, label: 'cadera trasera', short: 'Cadera' },
  { key: 'kn', i: 0, parent: P.thF, child: P.shF, label: 'rodilla delantera', short: 'Rodilla' },
  { key: 'kn', i: 1, parent: P.thB, child: P.shB, label: 'rodilla trasera', short: 'Rodilla' },
];
export const NJOINTS = 9;

/** Local anchor of a joint on the parent and on the child. Feet depend on facing. */
export function anchors(child: number, dir: number): { pa: [number, number]; ca: [number, number] } {
  switch (child) {
    case P.chest: return { pa: [0, 0.125], ca: [0, -0.175] };
    case P.uaF: case P.uaB: return { pa: [0, 0.125], ca: [0, 0.15] };
    case P.faF: case P.faB: return { pa: [0, -0.15], ca: [0, 0.16] };
    case P.thF: case P.thB: return { pa: [0, -0.125], ca: [0, 0.225] };
    case P.shF: case P.shB: return { pa: [0, -0.225], ca: [0, 0.215] };
    case P.ftF: case P.ftB: return { pa: [0, -0.215], ca: [-dir * 0.04, 0.05] };
  }
  throw new Error('no anchor for piece ' + child);
}

/** Point at the end of the forearm that grips. */
export const HAND_LOCAL: [number, number] = [0, -0.16];

/**
 * Collider shapes, in the piece's local frame. tag says how the rules treat
 * the shape when it touches the floor.
 */
export type Tag = 'head' | 'chest' | 'pelvis' | 'ua' | 'fa' | 'thigh' | 'knee' | 'shin' | 'foot';
export interface ShapeDef {
  tag: Tag;
  // segment endpoints (local) and radius; a ball has a zero-length segment
  ax: number; ay: number; bx: number; by: number; r: number;
  box?: [number, number]; // half extents, for the foot
  mass: number;
}
export function shapes(piece: number): ShapeDef[] {
  const d = PIECES[piece];
  const h = d.len / 2;
  const seg = (tag: Tag, a: number, b: number, r: number, mass: number): ShapeDef =>
    ({ tag, ax: 0, ay: a, bx: 0, by: b, r, mass });
  switch (piece) {
    case P.chest: return [seg('chest', -h + d.r, h - d.r, d.r, 22), { tag: 'head', ax: 0, ay: h + 0.12, bx: 0, by: h + 0.12, r: 0.12, mass: 5 }];
    case P.pelvis: return [seg('pelvis', -0.01, 0.01, 0.12, 12)];
    case P.uaF: case P.uaB: return [seg('ua', h - d.r, -h + d.r, d.r, d.mass)];
    case P.faF: case P.faB: return [seg('fa', h - d.r, -h + d.r, d.r, d.mass)];
    case P.thF: case P.thB: return [
      seg('thigh', h - d.r, -0.125, d.r, 6.2),
      { tag: 'knee', ax: 0, ay: -h + 0.05, bx: 0, by: -h + 0.05, r: 0.072, mass: 1.8 },
    ];
    case P.shF: case P.shB: return [seg('shin', h - d.r, -h + d.r, d.r, d.mass)];
    case P.ftF: case P.ftB: return [{ tag: 'foot', ax: -0.07, ay: 0, bx: 0.07, by: 0, r: 0.03, box: [0.1, 0.03], mass: PIECES[piece].mass }];
  }
  throw new Error('bad piece');
}

/** Flexion (degrees) → relative CCW angle (radians) for a joint and facing. */
export function flexToRel(key: JointKey, flexDeg: number, dir: number): number {
  return JOINT_SPEC[key].sign * dir * flexDeg * DEG;
}
export function relToFlex(key: JointKey, rel: number, dir: number): number {
  return rel / (JOINT_SPEC[key].sign * dir * DEG);
}
/** Joint limits as relative angles (min, max), radians. */
export function relLimits(key: JointKey, dir: number): [number, number] {
  const a = flexToRel(key, JOINT_SPEC[key].lo, dir), b = flexToRel(key, JOINT_SPEC[key].hi, dir);
  return a < b ? [a, b] : [b, a];
}

const rot = (a: number, x: number, y: number): [number, number] => {
  const c = dcos(a), s = dsin(a);
  return [c * x - s * y, s * x + c * y];
};

/**
 * Forward kinematics: absolute rotation and centre of every piece for a guard,
 * with the hip joint at (hx, hy) and the pelvis tilted by tilt radians.
 */
function fk(guard: GuardName, dir: number, hx: number, hy: number, tilt: number) {
  const g = GUARDS[guard];
  const flex = [g.w, g.sh[0], g.sh[1], g.el[0], g.el[1], g.hi[0], g.hi[1], g.kn[0], g.kn[1]];
  const rotA = new Array<number>(NPIECES).fill(0);
  const pos = new Array<[number, number]>(NPIECES);
  rotA[P.pelvis] = tilt;
  // pelvis centre: hip joint is at local (0,-0.125)
  const [ox, oy] = rot(tilt, 0, -0.125);
  pos[P.pelvis] = [hx - ox, hy - oy];
  const order = [P.chest, P.uaF, P.uaB, P.faF, P.faB, P.thF, P.thB, P.shF, P.shB, P.ftF, P.ftB];
  for (const c of order) {
    const def = PIECES[c];
    const par = def.parent;
    if (def.joint >= 0) {
      const j = JOINTS[def.joint];
      rotA[c] = rotA[par] + flexToRel(j.key, flex[def.joint], dir);
    } else {
      rotA[c] = 0; // feet flat
    }
    const { pa, ca } = anchors(c, dir);
    const [px, py] = rot(rotA[par], pa[0], pa[1]);
    const jx = pos[par][0] + px, jy = pos[par][1] + py;
    const [cx, cy] = rot(rotA[c], ca[0], ca[1]);
    pos[c] = [jx - cx, jy - cy];
  }
  return { rotA, pos };
}

/** World-space segments (with radius) of every shape of a fighter. */
export function worldSegments(bodies: { x: number; y: number; a: number }[], skip?: (p: number) => boolean) {
  const out: { piece: number; tag: Tag; ax: number; ay: number; bx: number; by: number; r: number }[] = [];
  for (let p = 0; p < NPIECES; p++) {
    if (skip && skip(p)) continue;
    const b = bodies[p];
    const c = dcos(b.a), s = dsin(b.a);
    for (const sh of shapes(p)) {
      out.push({
        piece: p, tag: sh.tag,
        ax: b.x + c * sh.ax - s * sh.ay, ay: b.y + s * sh.ax + c * sh.ay,
        bx: b.x + c * sh.bx - s * sh.by, by: b.y + s * sh.bx + c * sh.by, r: sh.r,
      });
    }
  }
  return out;
}

/** Place a fighter in a guard, hip at x = hx, feet flat on the floor. */
export function placeFighter(guard: GuardName, side: Side, hx: number): { bodies: BodyState[]; ankleRest: [number, number] } {
  const dir = side === 0 ? 1 : -1;
  // Tilt the pelvis so both feet rest at the same height (bisection).
  const footGap = (tilt: number) => {
    const { pos } = fk(guard, dir, 0, 0, tilt);
    return pos[P.ftF][1] - pos[P.ftB][1];
  };
  let lo = -25 * DEG, hi = 25 * DEG, flo = footGap(lo), tilt = 0;
  if (flo * footGap(hi) > 0) {
    tilt = Math.abs(flo) < Math.abs(footGap(hi)) ? lo : hi;
  } else {
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2, fm = footGap(m);
      if ((fm < 0) === (flo < 0)) { lo = m; flo = fm; } else hi = m;
    }
    tilt = (lo + hi) / 2;
  }
  const { rotA, pos } = fk(guard, dir, 0, 0, tilt);
  // Lower so the lowest foot bottom sits on y = 0.
  const footBottom = Math.min(pos[P.ftF][1], pos[P.ftB][1]) - 0.03;
  const bodies: BodyState[] = pos.map((p, i) => ({ x: p[0] + hx, y: p[1] - footBottom + 0.001, a: rotA[i], vx: 0, vy: 0, w: 0 }));
  return { bodies, ankleRest: [-rotA[P.shF], -rotA[P.shB]] };
}

/** Smallest surface gap between two fighters' shapes. */
export function fighterGap(a: BodyState[], b: BodyState[]): number {
  const sa = worldSegments(a), sb = worldSegments(b);
  let best = Infinity;
  for (const x of sa) for (const y of sb) {
    const d = segSegDist(x.ax, x.ay, x.bx, x.by, y.ax, y.ay, y.bx, y.by) - x.r - y.r;
    if (d < best) best = d;
  }
  return best;
}
