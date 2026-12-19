// Rules and physics parameters. Changing anything here changes the balance,
// so it changes RULES_VERSION too.
import { DEG } from './math';

export const RULES_VERSION = 'rd-0.1.0';

export const STEPS_PER_TURN = 60;
export const SUBSTEPS = 2;
export const SOLVER_ITERATIONS = 4;
export const PGS_ITERATIONS = 2;
// Feet weigh 3 kg (spec v0: 0.8) so the solver can carry the body's weight on them.
export const DT = 1 / 60;
export const GRAVITY = 10;
export const TURNS_PER_ROUND = 6;
export const SHRINK_FROM_TURN = 3;
export const TATAMI_START = 4.5;
export const TATAMI_SHRINK = 0.5;
export const TATAMI_SUDDEN_DEATH = 2.0;
export const FLOOR_BEYOND = 2.0;
export const ROUNDS_TO_WIN = 2;

export const FOOT_FRICTION = 0.9;
export const BODY_FRICTION = 0.6;
export const MOTOR_SPEED = 9; // rad/s

export const HOLD_STIFFNESS = 2600;
export const HOLD_DAMPING = 120;
export const RELAX_FRICTION = 4; // N·m of joint friction when relaxed
export const ANKLE_STIFFNESS = 4000;
export const ANKLE_DAMPING = 60;
export const ANKLE_MAX_TORQUE = 3000;
export const ANKLE_RANGE = 35 * DEG;

// Balance parameters (calibrated with the AI-vs-AI harness).
export const HIT_SPEED = 2.2; // m/s of relative normal speed for a contact to be a hit
export const POINTS_PER_NS = 1.0; // points per N·s of impulse over the first 3 steps
export const DISMEMBER_ARM = 95; // N·s
export const DISMEMBER_LEG = 160; // N·s
export const DISMEMBER_BONUS = 50;
export const HIT_COOLDOWN_STEPS = 10;
export const HIT_ACCUM_STEPS = 3;

export const GRIP_STIFFNESS = 3000;
export const GRIP_DAMPING = 90;
export const GRIP_BREAK_FORCE = 700; // N, averaged
export const GRIP_AVG_ALPHA = 0.15; // EMA weight per step (≈ several steps)
export const GRIP_REACH = 0.05; // m: hand point to opponent surface to close a grip

export const START_GAP_MIN = 0.05;
export const START_GAP_MAX = 0.15;

export type JointKey = 'w' | 'sh' | 'el' | 'hi' | 'kn';

/** Flexion range (degrees from standing straight) and max torque per joint. */
export const JOINT_SPEC: Record<JointKey, { lo: number; hi: number; torque: number; sign: number }> = {
  // sign: how flexion maps to the counter-clockwise relative angle for a
  // fighter facing +x (Rojo). Facing -x flips it.
  w: { lo: -30, hi: 60, torque: 400, sign: -1 },
  sh: { lo: -90, hi: 150, torque: 150, sign: +1 },
  el: { lo: 0, hi: 145, torque: 100, sign: +1 },
  hi: { lo: -30, hi: 110, torque: 450, sign: +1 },
  kn: { lo: 0, hi: 140, torque: 350, sign: -1 },
};

/** Guards: waist, shoulders F/B, elbows F/B, hips F/B, knees F/B (degrees). */
export const GUARDS = {
  base: { w: 10, sh: [40, 20], el: [90, 110], hi: [25, -15], kn: [15, 10] },
  baja: { w: 25, sh: [30, 30], el: [100, 100], hi: [35, -10], kn: [40, 35] },
  abierta: { w: 5, sh: [60, -10], el: [60, 120], hi: [35, -25], kn: [10, 10] },
  cerrada: { w: 15, sh: [50, 40], el: [120, 120], hi: [15, -5], kn: [20, 20] },
} as const;
export type GuardName = keyof typeof GUARDS;
export const GUARD_NAMES: GuardName[] = ['base', 'baja', 'abierta', 'cerrada'];
