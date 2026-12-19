// Deterministic math helpers. The simulation must not depend on the host's
// Math.sin/cos/atan2 (their last bits differ between engines), so everything
// here uses only + - * / and sqrt, which IEEE 754 defines exactly.

export const PI = 3.141592653589793;
export const DEG = PI / 180;

function reduce(x: number): number {
  // Bring x into [-PI, PI].
  const tau = 2 * PI;
  let k = Math.trunc(x / tau);
  let r = x - k * tau;
  if (r > PI) r -= tau;
  else if (r < -PI) r += tau;
  return r;
}

/** sin(x) with a fixed polynomial; error < 1e-9 rad over the whole range. */
export function dsin(x: number): number {
  let r = reduce(x);
  // Fold into [-PI/2, PI/2] using sin(PI - r) = sin(r).
  if (r > PI / 2) r = PI - r;
  else if (r < -PI / 2) r = -PI - r;
  const r2 = r * r;
  // Taylor series to r^15: plenty for |r| <= PI/2.
  let t = r, s = r;
  for (let n = 1; n <= 7; n++) {
    t *= -r2 / ((2 * n) * (2 * n + 1));
    s += t;
  }
  return s;
}

export function dcos(x: number): number {
  return dsin(x + PI / 2);
}

/** Wrap an angle difference into (-PI, PI]. */
export function wrap(a: number): number {
  return reduce(a);
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Small seeded RNG (mulberry32) — integer ops only, deterministic everywhere. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mix two integers into a new seed. */
export function mixSeed(a: number, b: number): number {
  let h = (a ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Distance between segments p1-q1 and p2-q2 (2D). */
export function segSegDist(
  p1x: number, p1y: number, q1x: number, q1y: number,
  p2x: number, p2y: number, q2x: number, q2y: number,
): number {
  const d1x = q1x - p1x, d1y = q1y - p1y, d2x = q2x - p2x, d2y = q2y - p2y;
  const rx = p1x - p2x, ry = p1y - p2y;
  const a = d1x * d1x + d1y * d1y, e = d2x * d2x + d2y * d2y, f = d2x * rx + d2y * ry;
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) {
    // both points
  } else if (a <= 1e-12) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= 1e-12) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y, den = a * e - b * b;
      s = den !== 0 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); }
      else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  const cx = p1x + d1x * s - (p2x + d2x * t), cy = p1y + d1y * s - (p2y + d2y * t);
  return Math.sqrt(cx * cx + cy * cy);
}
