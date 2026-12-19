// The simulation core: state + moves → new state + events.
// The physics world is rebuilt from the serialized state at the start of
// every turn, so no engine cache survives between turns (no hidden memory).
import RAPIER from '@dimforge/rapier2d-deterministic-compat';
import {
  HAND_LOCAL, JOINTS, NJOINTS, NPIECES, P, PIECES, anchors, fighterGap, placeFighter, relLimits, shapes, worldSegments,
} from './body';
import { dcos, dsin, mixSeed, rng, wrap } from './math';
import * as K from './params';
import type {
  BodyState, EndReason, FighterState, Frame, GameEvent, HitAccum, MatchState, Mode, Move, RoundResult, RoundState, Side, TurnOutput,
} from './types';

let ready: Promise<void> | null = null;
/** Load the WebAssembly physics engine. Call once before anything else. */
export function initPhysics(): Promise<void> {
  if (!ready) ready = RAPIER.init();
  return ready;
}

export const allHold = (): Move => ({ joints: new Array<Mode>(NJOINTS).fill('h'), grips: [false, false] });
export const cloneMove = (m: Move): Move => ({ joints: [...m.joints], grips: [m.grips[0], m.grips[1]] });

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// ---------------------------------------------------------------- set-up

function newFighter(bodies: BodyState[], ankleRest: [number, number], guard: string): FighterState {
  return {
    bodies, detached: new Array(NPIECES).fill(false), modes: new Array<Mode>(NJOINTS).fill('h'),
    grips: [false, false], links: [null, null], gripAvg: [0, 0], ankleRest, points: 0, guard,
  };
}

export function newRound(seed: number, round: number, attempt: number): RoundState {
  const r = rng(mixSeed(seed, round * 97 + attempt));
  const g0 = K.GUARD_NAMES[Math.floor(r() * 4)];
  const g1 = K.GUARD_NAMES[Math.floor(r() * 4)];
  const gap = K.START_GAP_MIN + r() * (K.START_GAP_MAX - K.START_GAP_MIN);
  const place = (d: number) => [placeFighter(g0, 0, -d), placeFighter(g1, 1, d)] as const;
  let lo = 0.1, hi = 1.6;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    const [a, b] = place(m);
    if (fighterGap(a.bodies, b.bodies) < gap) lo = m; else hi = m;
  }
  const [a, b] = place(hi);
  return {
    seed, attempt, turn: 1, width: K.TATAMI_START,
    fighters: [newFighter(a.bodies, a.ankleRest, g0), newFighter(b.bodies, b.ankleRest, g1)],
    contacts: [], accum: [], cooldown: {}, result: null,
  };
}

export function newMatch(seed: number): MatchState {
  return {
    version: K.RULES_VERSION, seed: seed >>> 0, round: 1, wins: [0, 0],
    rs: newRound(seed >>> 0, 1, 0), history: [], rounds: [], winner: null,
  };
}

// ---------------------------------------------------------------- helpers

/** A piece stops counting when it, or a piece it hangs from, was cut off. */
export function gone(f: FighterState, p: number): boolean {
  for (let q = p; q >= 0 && q !== P.pelvis; q = PIECES[q].parent) if (f.detached[q]) return true;
  return false;
}

export function relAngle(f: FighterState, j: number): number {
  const d = JOINTS[j];
  return wrap(f.bodies[d.child].a - f.bodies[d.parent].a);
}

const groups = (side: Side) =>
  side === 0 ? (0x0002 << 16) | (0x0001 | 0x0004) : (0x0004 << 16) | (0x0001 | 0x0002);
const GROUND_GROUPS = (0x0001 << 16) | 0xffff;

interface Built {
  world: RAPIER.World;
  ground: RAPIER.Collider;
  rb: RAPIER.RigidBody[][]; // [side][piece]
  cols: { side: Side; piece: number; tag: string; c: RAPIER.Collider }[];
  colInfo: Map<number, { side: Side; piece: number; tag: string }>;
  joints: (RAPIER.ImpulseJoint | null)[][]; // [side][piece] joint to parent
  grips: (RAPIER.ImpulseJoint | null)[][]; // [side][hand]
}

function build(rs: RoundState): Built {
  const world = new RAPIER.World({ x: 0, y: -K.GRAVITY });
  world.timestep = K.DT / K.SUBSTEPS;
  world.integrationParameters.numSolverIterations = K.SOLVER_ITERATIONS;
  world.integrationParameters.numInternalPgsIterations = K.PGS_ITERATIONS;
  const gb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5));
  const half = K.TATAMI_START / 2 + K.FLOOR_BEYOND;
  const ground = world.createCollider(
    RAPIER.ColliderDesc.cuboid(half, 0.5).setFriction(K.FOOT_FRICTION).setCollisionGroups(GROUND_GROUPS), gb);
  const rb: RAPIER.RigidBody[][] = [[], []];
  const cols: Built['cols'] = [];
  const colInfo = new Map<number, { side: Side; piece: number; tag: string }>();
  const joints: Built['joints'] = [[], []];
  // The solver resolves bodies in creation order, which favours whoever is
  // created first. Alternate it every turn so neither side keeps that edge.
  const order: Side[] = rs.turn % 2 === 1 ? [0, 1] : [1, 0];
  for (const side of order) {
    const f = rs.fighters[side];
    const dir = side === 0 ? 1 : -1;
    for (let p = 0; p < NPIECES; p++) {
      const b = f.bodies[p];
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(b.x, b.y).setRotation(b.a)
          .setLinvel(b.vx, b.vy).setAngvel(b.w).setCanSleep(false).setAngularDamping(0.05));
      rb[side].push(body);
      for (const s of shapes(p)) {
        let desc: RAPIER.ColliderDesc;
        if (s.box) desc = RAPIER.ColliderDesc.cuboid(s.box[0], s.box[1]).setTranslation(dir * 0.04, 0);
        else if (s.ax === s.bx && s.ay === s.by) desc = RAPIER.ColliderDesc.ball(s.r).setTranslation(s.ax, s.ay);
        else {
          const hh = Math.abs(s.ay - s.by) / 2;
          desc = RAPIER.ColliderDesc.capsule(hh, s.r).setTranslation(0, (s.ay + s.by) / 2);
        }
        desc.setMass(s.mass).setFriction(s.tag === 'foot' ? K.FOOT_FRICTION : K.BODY_FRICTION)
          .setCollisionGroups(groups(side)).setSolverGroups(groups(side));
        const c = world.createCollider(desc, body);
        cols.push({ side, piece: p, tag: s.tag, c });
        colInfo.set(c.handle, { side, piece: p, tag: s.tag });
      }
    }
    for (let p = 0; p < NPIECES; p++) {
      const d = PIECES[p];
      if (d.parent < 0 || f.detached[p]) { joints[side].push(null); continue; }
      const { pa, ca } = anchors(p, dir);
      const data = RAPIER.JointData.revolute({ x: pa[0], y: pa[1] }, { x: ca[0], y: ca[1] });
      const j = world.createImpulseJoint(data, rb[side][d.parent], rb[side][p], true) as RAPIER.RevoluteImpulseJoint;
      j.setContactsEnabled(false);
      joints[side].push(j);
    }
  }
  return { world, ground, rb, cols, colInfo, joints, grips: [[null, null], [null, null]] };
}

function configureMotors(B: Built, rs: RoundState) {
  for (const side of [0, 1] as Side[]) {
    const f = rs.fighters[side];
    const dir = side === 0 ? 1 : -1;
    for (let j = 0; j < NJOINTS; j++) {
      const d = JOINTS[j];
      const joint = B.joints[side][d.child] as RAPIER.RevoluteImpulseJoint | null;
      if (!joint) continue;
      const spec = K.JOINT_SPEC[d.key];
      const [lo, hi] = relLimits(d.key, dir);
      joint.setLimits(lo, hi);
      joint.configureMotorModel(RAPIER.MotorModel.ForceBased);
      const flexDir = spec.sign * dir;
      switch (f.modes[j]) {
        case 'c': joint.configureMotorVelocity(flexDir * K.MOTOR_SPEED, 2000); joint.setMotorMaxForce(spec.torque); break;
        case 'e': joint.configureMotorVelocity(-flexDir * K.MOTOR_SPEED, 2000); joint.setMotorMaxForce(spec.torque); break;
        case 'h': {
          const target = Math.min(hi, Math.max(lo, relAngle(f, j)));
          joint.configureMotorPosition(target, K.HOLD_STIFFNESS, K.HOLD_DAMPING);
          joint.setMotorMaxForce(spec.torque);
          break;
        }
        case 'r': joint.configureMotorVelocity(0, 30); joint.setMotorMaxForce(K.RELAX_FRICTION); break;
      }
    }
    // passive ankles
    for (const [k, p] of [[0, P.ftF], [1, P.ftB]] as const) {
      const joint = B.joints[side][p] as RAPIER.RevoluteImpulseJoint | null;
      if (!joint) continue;
      const rest = f.ankleRest[k];
      joint.setLimits(rest - K.ANKLE_RANGE, rest + K.ANKLE_RANGE);
      joint.configureMotorModel(RAPIER.MotorModel.ForceBased);
      joint.configureMotorPosition(rest, K.ANKLE_STIFFNESS, K.ANKLE_DAMPING);
      joint.setMotorMaxForce(K.ANKLE_MAX_TORQUE);
    }
  }
}

const localPoint = (body: RAPIER.RigidBody, x: number, y: number): [number, number] => {
  const t = body.translation();
  return invRot(body.rotation(), x - t.x, y - t.y);
};
function invRot(a: number, x: number, y: number): [number, number] {
  const c = dcos(a), s = dsin(a);
  return [c * x + s * y, -s * x + c * y];
}
function toWorld(body: RAPIER.RigidBody, lx: number, ly: number): [number, number] {
  const t = body.translation(), a = body.rotation();
  const c = dcos(a), s = dsin(a);
  return [t.x + c * lx - s * ly, t.y + s * lx + c * ly];
}
/** Velocities of every body before the current step: [vx, vy, w, comX, comY]. */
type VelSnap = Float64Array;
function snapVel(B: Built): VelSnap {
  const out = new Float64Array(2 * NPIECES * 5);
  let k = 0;
  for (const side of [0, 1]) for (let p = 0; p < NPIECES; p++) {
    const b = B.rb[side][p], v = b.linvel(), c = b.worldCom();
    out[k++] = v.x; out[k++] = v.y; out[k++] = b.angvel(); out[k++] = c.x; out[k++] = c.y;
  }
  return out;
}
function pointVel(snap: VelSnap, side: number, piece: number, x: number, y: number): [number, number] {
  const k = (side * NPIECES + piece) * 5;
  const w = snap[k + 2];
  return [snap[k] - w * (y - snap[k + 4]), snap[k + 1] + w * (x - snap[k + 3])];
}

function makeGrip(B: Built, side: Side, hand: 0 | 1, link: { piece: number; la: [number, number]; lb: [number, number] }) {
  const fa = B.rb[side][hand === 0 ? P.faF : P.faB];
  const other = B.rb[1 - side][link.piece];
  const data = RAPIER.JointData.spring(0, K.GRIP_STIFFNESS, K.GRIP_DAMPING, { x: link.la[0], y: link.la[1] }, { x: link.lb[0], y: link.lb[1] });
  const j = B.world.createImpulseJoint(data, fa, other, true);
  j.setContactsEnabled(true);
  B.grips[side][hand] = j;
}

// ---------------------------------------------------------------- hashing

export function hashMatch(m: MatchState): string {
  let h1 = 0x811c9dc5 >>> 0, h2 = 0x01000193 >>> 0;
  const buf = new DataView(new ArrayBuffer(8));
  const num = (x: number) => {
    if (Number.isNaN(x)) throw new Error('NaN in state');
    buf.setFloat64(0, x);
    for (let i = 0; i < 8; i++) {
      const b = buf.getUint8(i);
      h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ b, 0x5bd1e995) >>> 0;
    }
  };
  const str = (s: string) => { for (let i = 0; i < s.length; i++) num(s.charCodeAt(i)); };
  str(m.version); num(m.seed); num(m.round); num(m.wins[0]); num(m.wins[1]);
  const rs = m.rs;
  num(rs.turn); num(rs.width); num(rs.attempt);
  for (const f of rs.fighters) {
    for (const b of f.bodies) { num(b.x); num(b.y); num(b.a); num(b.vx); num(b.vy); num(b.w); }
    f.detached.forEach(d => num(d ? 1 : 0));
    f.modes.forEach(x => str(x));
    num(f.grips[0] ? 1 : 0); num(f.grips[1] ? 1 : 0);
    f.links.forEach(l => { if (l) { num(l.piece); num(l.la[0]); num(l.la[1]); num(l.lb[0]); num(l.lb[1]); } else num(-1); });
    num(f.gripAvg[0]); num(f.gripAvg[1]); num(f.points);
  }
  rs.contacts.forEach(str);
  rs.accum.forEach(a => { str(a.key); num(a.step); num(a.impulse); num(a.scorer); });
  Object.keys(rs.cooldown).sort().forEach(k => { str(k); num(rs.cooldown[k]); });
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------- rules

const FLOOR_OK = new Set(['fa', 'knee', 'shin', 'foot']);
const TOUCH = 0.004; // m: a solver contact this close counts as touching

/** Who wins when both lose in the same step, or nobody lost (sudden death). */
function centreTieBreak(rs: RoundState, turn: number, step: number, what: EndReason | undefined): RoundResult {
  const d0 = Math.abs(rs.fighters[0].bodies[P.chest].x), d1 = Math.abs(rs.fighters[1].bodies[P.chest].x);
  let winner: Side | -1 = d0 < d1 ? 0 : d1 < d0 ? 1 : -1;
  if (winner < 0) {
    const p0 = rs.fighters[0].points, p1 = rs.fighters[1].points;
    winner = p0 > p1 ? 0 : p1 > p0 ? 1 : -1;
  }
  if (winner < 0) return { winner: 0, reason: 'centro', turn, step, loserReason: what, detail: 'Empate total: el round se repite', replay: true };
  return { winner: winner as Side, reason: 'centro', turn, step, loserReason: what, detail: 'Desempate por centro del tatami' };
}

const REASON_TEXT: Record<EndReason, string> = {
  caida: 'cae', salida: 'sale del tatami', ko: 'pierde una pierna entera', puntos: 'pierde por puntos', centro: 'pierde por centro',
};

function lossResult(rs: RoundState, lost: [EndReason | null, EndReason | null], piece: [number, number], turn: number, step: number): RoundResult {
  if (lost[0] && lost[1]) return centreTieBreak(rs, turn, step, lost[0]);
  const loser: Side = lost[0] ? 0 : 1;
  const why = lost[loser]!;
  const name = loser === 0 ? 'Rojo' : 'Azul';
  const what = why === 'ko' ? '' : ` (${PIECES[piece[loser]].label})`;
  return { winner: (1 - loser) as Side, reason: why, turn, step, loserReason: why, detail: `${name} ${REASON_TEXT[why]}${what}` };
}

function geometricFloorCheck(rs: RoundState): { side: Side; piece: number } | null {
  for (const side of [0, 1] as Side[]) {
    const f = rs.fighters[side];
    for (const s of worldSegments(f.bodies, p => gone(f, p))) {
      for (const [x, y] of [[s.ax, s.ay], [s.bx, s.by]]) {
        if (y - s.r < 0.01 && Math.abs(x) > rs.width / 2) return { side, piece: s.piece };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------- the turn

export interface ResolveOptions { record?: boolean }

/**
 * Resolve one turn. Pure: the input match is not modified.
 * moves[0] is Rojo's, moves[1] is Azul's.
 */
export function resolveTurn(input: MatchState, moves: [Move, Move], opts: ResolveOptions = {}): TurnOutput {
  if (input.winner !== null) throw new Error('match is over');
  const match = clone(input);
  const rs = match.rs;
  const events: GameEvent[] = [];
  const frames: Frame[] = [];
  const turn = rs.turn;
  const sudden = turn > K.TURNS_PER_ROUND;

  // 1. Apply moves (invalid → keep everything as it was).
  for (const side of [0, 1] as Side[]) {
    const f = rs.fighters[side];
    const m = moves[side];
    if (validMove(m)) {
      f.modes = [...m.joints];
      for (const h of [0, 1] as const) {
        f.grips[h] = !!m.grips[h];
        if (!f.grips[h] && f.links[h]) { f.links[h] = null; f.gripAvg[h] = 0; events.push({ t: 'release', step: 0, side, hand: h, broke: false }); }
      }
    }
  }

  // 2. Shrinking tatami.
  const width = sudden ? K.TATAMI_SUDDEN_DEATH : turn >= K.SHRINK_FROM_TURN
    ? K.TATAMI_START - K.TATAMI_SHRINK * (turn - K.SHRINK_FROM_TURN + 1) : K.TATAMI_START;
  if (width !== rs.width) { rs.width = width; events.push({ t: 'shrink', step: 0, width }); }
  const pre = geometricFloorCheck(rs);
  if (pre) {
    events.push({ t: 'out', step: 0, side: pre.side, piece: pre.piece });
    const lost: [EndReason | null, EndReason | null] = [null, null];
    lost[pre.side] = 'salida';
    const res = lossResult(rs, lost, [pre.piece, pre.piece], turn, 0);
    return finishTurn(input, match, moves, res, events, opts.record ? [poseFrame(rs)] : []);
  }

  // 3. Physics.
  const B = build(rs);
  configureMotors(B, rs);
  for (const side of [0, 1] as Side[]) for (const h of [0, 1] as const) {
    const l = rs.fighters[side].links[h];
    if (l && !gone(rs.fighters[1 - side], l.piece)) makeGrip(B, side, h, l);
    else if (l) rs.fighters[side].links[h] = null;
  }

  const prev = new Set(rs.contacts);
  let now = new Set<string>();
  let result: RoundResult | null = null;
  const lostPiece: [number, number] = [0, 0];

  for (let step = 1; step <= K.STEPS_PER_TURN; step++) {
    // approach speeds are judged with the velocities from before the step
    const before = result ? null : snapVel(B);
    // impulses of in-progress hits are summed over both substeps
    for (let sub = 0; sub < K.SUBSTEPS; sub++) {
      B.world.step();
      if (!result) for (const a of rs.accum) a.impulse += pairImpulse(B, a.key);
    }
    if (opts.record) frames.push(frameFrom(B));
    if (result) continue;

    // fighter-vs-fighter contacts
    now = new Set<string>();
    const pairPoints = new Map<string, { x: number; y: number; nx: number; ny: number; c0: RAPIER.Collider; c1: RAPIER.Collider }>();
    for (const col of B.cols) {
      if (col.side !== 0 || gone(rs.fighters[0], col.piece)) continue;
      B.world.contactPairsWith(col.c, other => {
        const info = B.colInfo.get(other.handle);
        if (!info || info.side !== 1 || gone(rs.fighters[1], info.piece)) return;
        B.world.contactPair(col.c, other, (m, flipped) => {
          for (let i = 0; i < m.numSolverContacts(); i++) {
            if (m.solverContactDist(i) > TOUCH) continue;
            const key = `${col.piece}:${info.piece}`;
            now.add(key);
            if (!pairPoints.has(key)) {
              const pt = m.solverContactPoint(i)!;
              const n = m.normal();
              const s = flipped ? -1 : 1;
              pairPoints.set(key, { x: pt.x, y: pt.y, nx: s * n.x, ny: s * n.y, c0: col.c, c1: other });
            }
          }
        });
      });
    }
    // new hits
    for (const [key, pp] of pairPoints) {
      if (prev.has(key) || (rs.cooldown[key] ?? 0) > 0 || rs.accum.some(a => a.key === key)) continue;
      const [p0, p1] = key.split(':').map(Number);
      const v0 = pointVel(before!, 0, p0, pp.x, pp.y), v1 = pointVel(before!, 1, p1, pp.x, pp.y);
      const s0 = v0[0] * pp.nx + v0[1] * pp.ny; // Rojo's piece moving toward Azul's
      const s1 = -(v1[0] * pp.nx + v1[1] * pp.ny);
      if (s0 + s1 <= K.HIT_SPEED) continue;
      let scorer: -1 | Side = s0 > s1 ? 0 : s1 > s0 ? 1 : -1;
      if (scorer >= 0) {
        const sp = scorer === 0 ? p0 : p1;
        const f = rs.fighters[scorer as Side];
        if ((sp === P.faF && f.grips[0]) || (sp === P.faB && f.grips[1])) scorer = -1;
      }
      const victim = scorer === 0 ? p1 : p0;
      rs.accum.push({ key, step: 0, impulse: pairImpulse(B, key), scorer, victim, x: pp.x, y: pp.y });
    }
    // finalize hits after 3 steps of contact (or when the contact ends)
    const keep: HitAccum[] = [];
    for (const a of rs.accum) {
      a.step++;
      if (a.step < K.HIT_ACCUM_STEPS && now.has(a.key)) { keep.push(a); continue; }
      const [p0, p1] = a.key.split(':').map(Number);
      const ax = a.x, ay = a.y;
      if (a.scorer < 0) continue;
      const sc = a.scorer as Side;
      const pts = Math.round(K.POINTS_PER_NS * a.impulse);
      const scorerPiece = sc === 0 ? p0 : p1;
      const vSide = (1 - sc) as Side;
      const vf = rs.fighters[vSide];
      rs.fighters[sc].points += pts;
      events.push({ t: 'hit', step, scorer: sc, piece: scorerPiece, victim: a.victim, points: pts, x: ax, y: ay, impulse: a.impulse });
      // dismemberment
      let cut = a.victim === P.ftF ? P.shF : a.victim === P.ftB ? P.shB : a.victim;
      const limb = PIECES[cut].limb;
      if (limb && !vf.detached[cut]) {
        const thr = limb === 'arm' ? K.DISMEMBER_ARM : K.DISMEMBER_LEG;
        if (a.impulse > thr) {
          vf.detached[cut] = true;
          const j = B.joints[vSide][cut];
          if (j) { B.world.removeImpulseJoint(j, true); B.joints[vSide][cut] = null; }
          rs.fighters[sc].points += K.DISMEMBER_BONUS;
          events.push({ t: 'dismember', step, side: vSide, piece: cut, x: ax, y: ay });
          // a grip on a piece that is gone lets go
          for (const s of [0, 1] as Side[]) for (const h of [0, 1] as const) {
            const l = rs.fighters[s].links[h];
            const holder = h === 0 ? P.faF : P.faB;
            if ((l && gone(rs.fighters[1 - s], l.piece)) || (l && gone(rs.fighters[s], holder))) {
              const gj = B.grips[s][h];
              if (gj) B.world.removeImpulseJoint(gj, true);
              B.grips[s][h] = null; rs.fighters[s].links[h] = null; rs.fighters[s].grips[h] = false;
              events.push({ t: 'release', step, side: s, hand: h, broke: true });
            }
          }
          cut = -1;
        }
      }
    }
    rs.accum = keep;
    // cooldowns: start when a pair separates, count down while apart
    for (const k of prev) if (!now.has(k)) rs.cooldown[k] = K.HIT_COOLDOWN_STEPS;
    for (const k of Object.keys(rs.cooldown)) {
      if (now.has(k)) continue;
      if (--rs.cooldown[k] <= 0) delete rs.cooldown[k];
    }
    prev.clear(); now.forEach(k => prev.add(k));

    // grips
    for (const side of [0, 1] as Side[]) {
      const f = rs.fighters[side];
      for (const h of [0, 1] as const) {
        const holder = h === 0 ? P.faF : P.faB;
        if (!f.grips[h] || gone(f, holder)) continue;
        const gj = B.grips[side][h];
        if (gj) {
          const l = f.links[h]!;
          const [ax, ay] = toWorld(B.rb[side][holder], l.la[0], l.la[1]);
          const [bx, by] = toWorld(B.rb[1 - side][l.piece], l.lb[0], l.lb[1]);
          const force = K.GRIP_STIFFNESS * Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
          f.gripAvg[h] = f.gripAvg[h] + K.GRIP_AVG_ALPHA * (force - f.gripAvg[h]);
          if (f.gripAvg[h] > K.GRIP_BREAK_FORCE) {
            B.world.removeImpulseJoint(gj, true);
            B.grips[side][h] = null; f.links[h] = null; f.grips[h] = false; f.gripAvg[h] = 0;
            events.push({ t: 'release', step, side, hand: h, broke: true });
          }
          continue;
        }
        // try to close a grip: hand point near an opponent piece in contact with the forearm
        const [hx, hy] = toWorld(B.rb[side][holder], HAND_LOCAL[0], HAND_LOCAL[1]);
        let best: { piece: number; x: number; y: number; d: number } | null = null;
        for (const col of B.cols) {
          if (col.side !== side || col.piece !== holder) continue;
          B.world.contactPairsWith(col.c, other => {
            const info = B.colInfo.get(other.handle);
            if (!info || info.side === side || gone(rs.fighters[1 - side], info.piece)) return;
            B.world.contactPair(col.c, other, m => {
              for (let i = 0; i < m.numSolverContacts(); i++) {
                if (m.solverContactDist(i) > TOUCH) continue;
                const pt = m.solverContactPoint(i)!;
                const d = Math.sqrt((pt.x - hx) * (pt.x - hx) + (pt.y - hy) * (pt.y - hy));
                if (d <= K.GRIP_REACH + 0.05 && (!best || d < best.d || (d === best.d && info.piece < best.piece))) {
                  best = { piece: info.piece, x: pt.x, y: pt.y, d };
                }
              }
            });
          });
        }
        if (best) {
          const b = best as { piece: number; x: number; y: number };
          const link = { piece: b.piece, la: HAND_LOCAL, lb: localPoint(B.rb[1 - side][b.piece], b.x, b.y) };
          f.links[h] = { piece: link.piece, la: [link.la[0], link.la[1]], lb: link.lb };
          f.gripAvg[h] = 0;
          makeGrip(B, side, h, f.links[h]!);
          events.push({ t: 'grip', step, side, hand: h, piece: b.piece });
        }
      }
    }

    // floor: falls and exits
    const lost: [EndReason | null, EndReason | null] = [null, null];
    for (const side of [0, 1] as Side[]) {
      const f = rs.fighters[side];
      if (f.detached[P.thF] || f.detached[P.thB]) {
        lost[side] = 'ko';
        lostPiece[side] = f.detached[P.thF] ? P.thF : P.thB;
      }
    }
    for (const col of B.cols) {
      const f = rs.fighters[col.side];
      if (gone(f, col.piece) || lost[col.side]) continue;
      B.world.contactPair(B.ground, col.c, m => {
        for (let i = 0; i < m.numSolverContacts(); i++) {
          if (m.solverContactDist(i) > TOUCH) continue;
          const pt = m.solverContactPoint(i)!;
          if (Math.abs(pt.x) > rs.width / 2) { lost[col.side] = 'salida'; lostPiece[col.side] = col.piece; return; }
          if (!FLOOR_OK.has(col.tag)) { lost[col.side] = 'caida'; lostPiece[col.side] = col.piece; return; }
        }
      });
    }
    if (lost[0] || lost[1]) {
      for (const side of [0, 1] as Side[]) {
        const l = lost[side];
        if (l === 'ko') events.push({ t: 'ko', step, side });
        else if (l === 'salida') events.push({ t: 'out', step, side, piece: lostPiece[side] });
        else if (l === 'caida') events.push({ t: 'fall', step, side, piece: lostPiece[side] });
      }
      readBack(B, rs);
      result = lossResult(rs, lost, lostPiece, turn, step);
    }
  }

  if (!result) readBack(B, rs);
  rs.contacts = [...now].sort();
  B.world.free();

  if (!result && turn >= K.TURNS_PER_ROUND) {
    const p0 = rs.fighters[0].points, p1 = rs.fighters[1].points;
    if (sudden) result = centreTieBreak(rs, turn, K.STEPS_PER_TURN, undefined);
    else if (p0 !== p1) {
      const w: Side = p0 > p1 ? 0 : 1;
      result = { winner: w, reason: 'puntos', turn, step: K.STEPS_PER_TURN, loserReason: 'puntos', detail: `${w === 0 ? 'Rojo' : 'Azul'} gana por puntos (${Math.max(p0, p1)} a ${Math.min(p0, p1)})` };
    }
  }
  return finishTurn(input, match, moves, result, events, frames);
}

function finishTurn(input: MatchState, match: MatchState, moves: [Move, Move], result: RoundResult | null, events: GameEvent[], frames: Frame[]): TurnOutput {
  const rs = match.rs;
  const detachedAt = [rs.fighters[0].detached.map((_, p) => gone(rs.fighters[0], p)), rs.fighters[1].detached.map((_, p) => gone(rs.fighters[1], p))];
  const turn = rs.turn;
  rs.turn++;
  if (result) {
    rs.result = result;
    events.push({ t: 'round', step: result.step, result });
    match.rounds.push(result);
    if (result.replay) {
      match.rs = newRound(match.seed, match.round, rs.attempt + 1);
    } else {
      match.wins[result.winner]++;
      if (match.wins[result.winner] >= K.ROUNDS_TO_WIN) match.winner = result.winner;
      else { match.round++; match.rs = newRound(match.seed, match.round, 0); }
    }
  }
  match.history.push({ round: input.round, turn, moves: [cloneMove(moves[0]), cloneMove(moves[1])], hash: '' });
  match.history[match.history.length - 1].hash = hashMatch(match);
  return { match, events, frames, detachedAt };
}

function readBack(B: Built, rs: RoundState) {
  for (const side of [0, 1] as Side[]) {
    for (let p = 0; p < NPIECES; p++) {
      const b = B.rb[side][p];
      const t = b.translation(), v = b.linvel();
      const st = rs.fighters[side].bodies[p];
      st.x = t.x; st.y = t.y; st.a = b.rotation(); st.vx = v.x; st.vy = v.y; st.w = b.angvel();
      if ([st.x, st.y, st.a, st.vx, st.vy, st.w].some(Number.isNaN)) throw new Error('NaN in physics state');
    }
  }
}

function pairImpulse(B: Built, key: string): number {
  const [p0, p1] = key.split(':').map(Number);
  let sum = 0;
  for (const a of B.cols) {
    if (a.side !== 0 || a.piece !== p0) continue;
    for (const b of B.cols) {
      if (b.side !== 1 || b.piece !== p1) continue;
      B.world.contactPair(a.c, b.c, m => { for (let i = 0; i < m.numContacts(); i++) sum += m.contactImpulse(i); });
    }
  }
  return sum;
}

function frameFrom(B: Built): Frame {
  const f = new Float32Array(2 * NPIECES * 3);
  let k = 0;
  for (const side of [0, 1]) for (let p = 0; p < NPIECES; p++) {
    const b = B.rb[side][p], t = b.translation();
    f[k++] = t.x; f[k++] = t.y; f[k++] = b.rotation();
  }
  return f;
}

export function poseFrame(rs: RoundState): Frame {
  const f = new Float32Array(2 * NPIECES * 3);
  let k = 0;
  for (const side of [0, 1] as Side[]) for (let p = 0; p < NPIECES; p++) {
    const b = rs.fighters[side].bodies[p];
    f[k++] = b.x; f[k++] = b.y; f[k++] = b.a;
  }
  return f;
}

export function validMove(m: Move | undefined | null): m is Move {
  if (!m || !Array.isArray(m.joints) || m.joints.length !== NJOINTS) return false;
  if (!m.joints.every(x => x === 'c' || x === 'e' || x === 'h' || x === 'r')) return false;
  return Array.isArray(m.grips) && m.grips.length === 2;
}

/** The move a player has "on" right now: their current modes and grips. */
export function currentMove(m: MatchState, side: Side): Move {
  const f = m.rs.fighters[side];
  return { joints: [...f.modes], grips: [f.grips[0], f.grips[1]] };
}
