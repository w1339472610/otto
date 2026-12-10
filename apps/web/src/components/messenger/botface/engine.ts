// @ts-nocheck -- copied as is from Agent Hub, whose tsconfig is less strict
// oxlint-disable t3code/no-low-value-comments -- copied as is from Agent Hub's avatar engine so the two stay diffable
/**
 * Agent Hub avatar engine.
 *
 * A small procedural character renderer: no sprite sheets, no animation
 * library, no CSS keyframes. Every frame the whole figure is recomputed and
 * written as one SVG path.
 *
 *  - body      a radial contour r(θ); changing shape = interpolating two contours
 *  - eyes      holes cut out of the body (even-odd fill), so whatever is behind
 *              the avatar shows through
 *  - head      the eyes live on a sphere that turns with the head, then get
 *              projected flat — the far eye narrows and slides round the edge
 *  - acting    hand-written keyframe clips, each segment with its own cubic
 *              Bézier easing (overshoot allowed)
 *  - reacting  critically-tunable springs for anything whose target can move
 *              at any time: gaze, pokes, status ornaments, shape changes
 */

const TAU = Math.PI * 2;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const outCubic = (t: number) => 1 - (1 - t) ** 3;

// ---------- easing ----------

export type Ease = [number, number, number, number];
const E_STD: Ease = [0.42, 0, 0.58, 1];
const E_SOFT: Ease = [0.45, 0, 0.25, 1];
const E_OUT: Ease = [0.16, 1, 0.3, 1];
const E_IN: Ease = [0.55, 0, 0.9, 0.45];
const E_BACK: Ease = [0.34, 1.56, 0.64, 1];
const E_LIN: Ease = [0, 0, 1, 1];

/** CSS-style cubic-bezier, solved with Newton steps. y may leave [0,1]. */
function bezier(e: Ease, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * e[0];
  const bx = 3 * (e[2] - e[0]) - cx;
  const ax = 1 - cx - bx;
  let t = x;
  for (let i = 0; i < 6; i++) {
    const f = ((ax * t + bx) * t + cx) * t - x;
    const d = (3 * ax * t + 2 * bx) * t + cx;
    if (Math.abs(d) < 1e-6) break;
    t -= f / d;
  }
  t = clamp(t, 0, 1);
  const cy = 3 * e[1];
  const by = 3 * (e[3] - e[1]) - cy;
  const ay = 1 - cy - by;
  return ((ay * t + by) * t + cy) * t;
}

// ---------- springs ----------

/** Damped spring, semi-implicit Euler. w = stiffness (rad/s), z = damping ratio. */
class Spring {
  v = 0;
  target: number;
  constructor(
    public x: number,
    public w: number,
    public z: number,
  ) {
    this.target = x;
  }
  step(dt: number) {
    this.v += (-2 * this.z * this.w * this.v - this.w * this.w * (this.x - this.target)) * dt;
    this.x += this.v * dt;
  }
  get resting() {
    return Math.abs(this.v) < 0.002 && Math.abs(this.x - this.target) < 0.002;
  }
}
const SUBSTEP = 1 / 120;

// ---------- body shapes ----------

const N = 96;
type Profile = Float32Array;

const sample = (f: (th: number) => number): Profile => {
  const p = new Float32Array(N);
  for (let i = 0; i < N; i++) p[i] = f((i / N) * TAU);
  return p;
};
const soften = (p: Profile, passes: number): Profile => {
  let a = p;
  for (let k = 0; k < passes; k++) {
    const b = new Float32Array(N);
    for (let i = 0; i < N; i++) b[i] = (a[(i + N - 1) % N] + 2 * a[i] + a[(i + 1) % N]) / 4;
    a = b;
  }
  return a;
};
const superellipse = (a: number, b: number, n: number) => (th: number) =>
  (Math.abs(Math.cos(th) / a) ** n + Math.abs(Math.sin(th) / b) ** n) ** (-1 / n);
const polygon = (k: number, th0: number) => (th: number) => {
  const seg = TAU / k;
  const d = ((((th - th0) % seg) + seg) % seg) - seg / 2;
  return Math.cos(Math.PI / k) / Math.cos(d);
};
const UP = -Math.PI / 2;
const angDist = (a: number, b: number) =>
  Math.abs(((((a - b) % TAU) + TAU + Math.PI) % TAU) - Math.PI);

interface Shape {
  r: Profile;
  /** face centre (y, in body radii) and the radius of the sphere the eyes ride on */
  fy: number;
  fs: number;
  /** eye spacing multiplier */
  gap: number;
}

function shape(raw: Profile, fy = 0, gap = 1): Shape {
  let max = 0;
  for (let i = 0; i < N; i++) max = Math.max(max, raw[i]);
  const r = raw.map((v) => v / max);
  let min = 9;
  for (let i = 0; i < N; i++) {
    const th = (i / N) * TAU;
    min = Math.min(min, Math.hypot(r[i] * Math.cos(th), r[i] * Math.sin(th) - fy));
  }
  return { r, fy, fs: min * 0.95, gap };
}

const SHAPES = {
  squircle: shape(sample(superellipse(1, 1, 3.4))),
  capsule: shape(sample(superellipse(0.76, 1, 2.6)), -0.12, 0.82),
  hexagon: shape(soften(sample(polygon(6, UP)), 5)),
  shield: shape(
    soften(
      sample((th) => lerp(polygon(3, -UP)(th), 0.78, 0.42)),
      7,
    ),
    -0.1,
    0.92,
  ),
  clover: shape(sample((th) => 0.85 + 0.15 * Math.cos(4 * (th - Math.PI / 4)))),
  pebble: shape(sample(superellipse(1, 0.78, 2.5)), 0, 1.12),
  diamond: shape(soften(sample(superellipse(1, 1, 1.35)), 3)),
  arch: shape(
    soften(
      sample((th) => (Math.sin(th) > 0 ? superellipse(1, 0.92, 5)(th) : 1)),
      3,
    ),
    -0.06,
  ),
  orb: shape(sample(() => 1)),
  drop: shape(
    soften(
      sample((th) => 0.8 + 0.36 * Math.exp(-(angDist(th, UP) ** 2) / 0.15)),
      2,
    ),
    0.14,
  ),
  star: shape(sample((th) => 0.86 + 0.14 * Math.cos(5 * (th - UP)))),
} satisfies Record<string, Shape>;
export type ShapeName = keyof typeof SHAPES;

// ---------- faces (eye shapes) ----------

/** All sizes are angles on the eye sphere (radians). */
interface Face {
  w: number; // half width
  h: number; // half height
  tilt: number; // lean, mirrored between the eyes
  arc: number; // bend: >0 ∩ (smile), <0 ∪ (asleep)
  cross: number; // 0..1 morph into ×
  gap: number; // half the angle between the eyes
  lift: number; // elevation above the equator
  skew: number; // right eye bigger than left
}
const face = (f: Partial<Face>): Face => ({
  w: 0.12,
  h: 0.28,
  tilt: 0,
  arc: 0,
  cross: 0,
  gap: 0.34,
  lift: 0.06,
  skew: 0,
  ...f,
});
const FACES = {
  neutral: face({}),
  wide: face({ w: 0.15, h: 0.32, gap: 0.37, lift: 0.08 }),
  focus: face({ w: 0.12, h: 0.2, gap: 0.33, lift: 0 }),
  think: face({ w: 0.115, h: 0.24, gap: 0.33, lift: 0.1, skew: 0.2 }),
  ask: face({ w: 0.135, h: 0.3, gap: 0.36, lift: 0.1, tilt: 0.1 }),
  happy: face({ w: 0.2, h: 0.085, arc: 1, gap: 0.38, lift: 0.12 }),
  sleepy: face({ w: 0.19, h: 0.055, arc: -0.6, gap: 0.38, lift: -0.04 }),
  dead: face({ w: 0.18, h: 0.18, cross: 1, gap: 0.38, lift: 0.02 }),
} satisfies Record<string, Face>;
type FaceName = keyof typeof FACES;
const FACE_KEYS = ["w", "h", "tilt", "arc", "cross", "gap", "lift", "skew"] as const;

// ---------- clips ----------

type Key = [t: number, v: number, ease?: Ease];
type TrackName = "x" | "y" | "rot" | "sq" | "zoom" | "yaw" | "pitch" | "lid";
type Clip = { dur: number; blinks?: number[] } & Partial<Record<TrackName, Key[]>>;
type Pose = Record<TrackName, number>;
const REST: Pose = { x: 0, y: 0, rot: 0, sq: 0, zoom: 1, yaw: 0, pitch: 0, lid: 1 };
const TRACKS = Object.keys(REST) as TrackName[];

function track(keys: Key[] | undefined, t: number, rest: number): number {
  if (!keys) return rest;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i];
    if (t <= b[0]) {
      const a = keys[i - 1];
      return lerp(a[1], b[1], bezier(b[2] ?? E_STD, (t - a[0]) / (b[0] - a[0])));
    }
  }
  return keys[keys.length - 1][1];
}

const BLINK = 0.24;
const BLINK_SHUT = 0.09;
/** Eyelid multiplier for a blink that started `dt` seconds ago. */
function blinkAt(dt: number): number {
  if (dt < 0 || dt > BLINK) return 1;
  return dt < BLINK_SHUT
    ? 1 - bezier(E_STD, dt / BLINK_SHUT)
    : bezier(E_STD, (dt - BLINK_SHUT) / (BLINK - BLINK_SHUT));
}

// Positions are in body radii (y down), rot in degrees, yaw/pitch in radians.
const IDLE: Clip[] = [
  {
    // look left, look right
    dur: 5.6,
    yaw: [
      [0.6, 0],
      [1, -0.42, E_SOFT],
      [2.2, -0.42],
      [2.75, 0.38, E_SOFT],
      [3.9, 0.38],
      [4.5, 0, E_SOFT],
    ],
    rot: [
      [0.6, 0],
      [1.05, -4, E_BACK],
      [2.2, -4],
      [2.8, 4, E_BACK],
      [3.9, 4],
      [4.6, 0, E_BACK],
    ],
    pitch: [
      [0, 0],
      [1, -0.06],
      [2.75, 0.04],
      [4.5, 0],
    ],
    blinks: [0.72, 2.42, 4.2],
  },
  {
    // a little hop
    dur: 4.2,
    y: [
      [0.8, 0],
      [1.02, 0.07, E_SOFT],
      [1.24, -0.22, E_OUT],
      [1.5, 0, E_IN],
      [1.62, 0.05, E_OUT],
      [1.95, 0, E_BACK],
    ],
    sq: [
      [0.8, 0],
      [1.02, -0.1, E_SOFT],
      [1.2, 0.1, E_OUT],
      [1.5, 0.02],
      [1.62, -0.12, E_OUT],
      [2, 0, E_BACK],
    ],
    pitch: [
      [0.8, 0],
      [1, 0.1],
      [1.24, -0.16],
      [1.7, 0],
    ],
    blinks: [1.75, 3.3],
  },
  {
    // tilt the head and peek up
    dur: 5,
    rot: [
      [0.5, 0],
      [1.1, 10, E_BACK],
      [3, 10],
      [3.6, 0, E_BACK],
    ],
    pitch: [
      [0.5, 0],
      [1.1, -0.3, E_SOFT],
      [3, -0.3],
      [3.6, 0, E_SOFT],
    ],
    yaw: [
      [0.5, 0],
      [1.1, 0.26, E_SOFT],
      [2, 0.26],
      [2.3, -0.1, E_SOFT],
      [3, -0.1],
      [3.6, 0],
    ],
    x: [
      [0.5, 0],
      [1.1, 0.04],
      [3, 0.04],
      [3.6, 0],
    ],
    blinks: [1.9, 2.18, 4.1],
  },
  {
    // a slow breath, eyes half closed
    dur: 4.6,
    zoom: [
      [0, 1],
      [1.6, 1.035, E_SOFT],
      [3.4, 1, E_SOFT],
    ],
    sq: [
      [0, 0],
      [1.6, 0.03, E_SOFT],
      [3.4, 0, E_SOFT],
    ],
    lid: [
      [2, 1],
      [2.5, 0.55, E_SOFT],
      [3.2, 0.55],
      [3.5, 1, E_OUT],
    ],
    blinks: [1, 4],
  },
  {
    // glance down and across
    dur: 3.8,
    pitch: [
      [0.4, 0],
      [0.75, 0.34, E_SOFT],
      [1.7, 0.34],
      [2.1, 0, E_BACK],
    ],
    yaw: [
      [0.4, 0],
      [0.75, -0.3, E_SOFT],
      [1.2, -0.3],
      [1.45, 0.2, E_SOFT],
      [1.7, 0.2],
      [2.1, 0, E_BACK],
    ],
    y: [
      [0.4, 0],
      [0.75, 0.03],
      [1.7, 0.03],
      [2.1, 0],
    ],
    blinks: [2.3],
  },
];

const LISTENING: Clip = {
  dur: 3.2,
  rot: [[0, 7]],
  pitch: [[0, -0.12]],
  zoom: [[0, 1.05]],
  y: [
    [1.2, 0],
    [1.4, 0.05, E_SOFT],
    [1.65, 0, E_BACK],
  ],
  blinks: [2.4],
};
const THINKING: Clip = {
  dur: 4,
  rot: [
    [0, -3],
    [2, 3, E_SOFT],
    [4, -3, E_SOFT],
  ],
  blinks: [1.3, 3.4],
};
const WORKING: Clip = {
  // eyes down, scanning line after line, with a typing bob
  dur: 2.8,
  pitch: [[0, 0.26]],
  yaw: [
    [0, -0.3],
    [1, 0.3, E_LIN],
    [1.15, -0.3, E_SOFT],
    [2.15, 0.3, E_LIN],
    [2.3, -0.3, E_SOFT],
  ],
  y: [
    [0, 0],
    [0.25, 0.035],
    [0.5, 0],
    [0.75, 0.035],
    [1, 0],
    [1.4, 0],
    [1.65, 0.035],
    [1.9, 0],
    [2.15, 0.035],
    [2.4, 0],
  ],
  blinks: [1.2, 2.5],
};
const WAITING: Clip = {
  // two quick hops, then a tilted stare
  dur: 3,
  y: [
    [0, 0],
    [0.18, -0.16, E_OUT],
    [0.38, 0, E_IN],
    [0.56, -0.11, E_OUT],
    [0.76, 0, E_IN],
  ],
  sq: [
    [0, 0],
    [0.18, 0.07],
    [0.38, -0.08],
    [0.56, 0.05],
    [0.76, -0.07],
    [1.05, 0, E_BACK],
  ],
  rot: [
    [1, 0],
    [1.4, 8, E_BACK],
    [2.4, 8],
    [2.8, 0, E_BACK],
  ],
  blinks: [1.2, 2.1],
};
const FINISHED: Clip = {
  // crouch, jump with a full turn, land
  dur: 1.5,
  y: [
    [0, 0],
    [0.12, 0.08, E_SOFT],
    [0.42, -0.34, E_OUT],
    [0.74, 0, E_IN],
    [0.86, 0.05, E_OUT],
    [1.2, 0, E_BACK],
  ],
  sq: [
    [0, 0],
    [0.12, -0.14],
    [0.36, 0.14, E_OUT],
    [0.74, 0],
    [0.86, -0.14, E_OUT],
    [1.25, 0, E_BACK],
  ],
  rot: [
    [0.12, 0],
    [0.74, 360, [0.3, 0, 0.2, 1]],
  ],
};
const FAILED: Clip = {
  // shake the head, then sag
  dur: 1.4,
  yaw: [
    [0, 0],
    [0.14, -0.5, E_SOFT],
    [0.34, 0.46, E_SOFT],
    [0.54, -0.34, E_SOFT],
    [0.74, 0.2, E_SOFT],
    [0.95, 0, E_SOFT],
  ],
  y: [
    [1, 0],
    [1.4, 0.07, E_SOFT],
  ],
  sq: [
    [1, 0],
    [1.4, -0.06, E_SOFT],
  ],
  pitch: [
    [1, 0],
    [1.4, 0.15],
  ],
};
const SLEEPING: Clip = {
  dur: 5,
  rot: [[0, 9]],
  x: [[0, -0.06]],
  y: [[0, 0.08]],
  pitch: [[0, 0.22]],
  zoom: [
    [0, 1],
    [2.5, 1.04, E_SOFT],
    [5, 1, E_SOFT],
  ],
  sq: [
    [0, 0],
    [2.5, 0.035, E_SOFT],
    [5, 0, E_SOFT],
  ],
};
const WAKING: Clip = {
  dur: 1.3,
  sq: [
    [0, -0.12],
    [0.3, 0.14, E_OUT],
    [0.6, -0.04, E_SOFT],
    [0.9, 0, E_BACK],
  ],
  y: [
    [0, 0.06],
    [0.3, -0.12, E_OUT],
    [0.6, 0, E_IN],
  ],
  lid: [
    [0, 0.1],
    [0.35, 1, E_OUT],
  ],
  blinks: [0.75, 1],
};

// ---------- states ----------

type Deco = "comet" | "ring" | "ripple" | "burst" | "bubbles";
interface StateDef {
  clips: Clip[];
  face: FaceName;
  /** ornament drawn around the body while in this state */
  deco?: Deco;
  /** body scale while the ornament is up */
  scale?: number;
  /** how much the eyes follow the pointer */
  gaze: number;
  /** play the clip once and hold its last frame */
  once?: boolean;
  /** move on by itself: [state, after seconds] */
  next?: [BotState, number];
}
export type BotState =
  | "idle"
  | "listening"
  | "thinking"
  | "working"
  | "waiting"
  | "finished"
  | "failed"
  | "sleeping"
  | "waking";
const STATES: Record<BotState, StateDef> = {
  idle: { clips: IDLE, face: "neutral", gaze: 1 },
  listening: { clips: [LISTENING], face: "wide", gaze: 0.8 },
  thinking: { clips: [THINKING], face: "think", deco: "comet", scale: 0.56, gaze: 0 },
  working: { clips: [WORKING], face: "focus", deco: "ring", scale: 0.6, gaze: 0.12 },
  waiting: { clips: [WAITING], face: "ask", deco: "ripple", scale: 0.62, gaze: 0.5 },
  finished: {
    clips: [FINISHED],
    face: "happy",
    deco: "burst",
    scale: 0.8,
    gaze: 0.4,
    once: true,
    next: ["idle", 2.8],
  },
  failed: { clips: [FAILED], face: "dead", gaze: 0, once: true },
  sleeping: { clips: [SLEEPING], face: "sleepy", deco: "bubbles", scale: 0.84, gaze: 0 },
  waking: { clips: [WAKING], face: "wide", gaze: 0.5, once: true, next: ["idle", 1.3] },
};

// ---------- drawing helpers ----------

const R0 = 40; // body radius in the 100×100 view box
const n1 = (v: number) => Math.round(v * 10) / 10;

/** Closed smooth curve through the points (quadratic through midpoints). */
function closed(xs: Float32Array, ys: Float32Array, n: number): string {
  let d = `M${n1((xs[n - 1] + xs[0]) / 2)} ${n1((ys[n - 1] + ys[0]) / 2)}`;
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    d += `Q${n1(xs[i])} ${n1(ys[i])} ${n1((xs[i] + xs[j]) / 2)} ${n1((ys[i] + ys[j]) / 2)}`;
  }
  return d + "Z";
}
const dot = (cx: number, cy: number, r: number) =>
  r < 0.15
    ? ""
    : `M${n1(cx - r)} ${n1(cy)}a${n1(r)} ${n1(r)} 0 1 0 ${n1(2 * r)} 0a${n1(r)} ${n1(r)} 0 1 0 ${n1(-2 * r)} 0Z`;
/** A thick arc with round ends, as a filled outline. */
function band(rho: number, half: number, a0: number, a1: number): string {
  if (half < 0.15) return "";
  const p = (a: number, r: number) => `${n1(r * Math.cos(a))} ${n1(r * Math.sin(a))}`;
  const big = a1 - a0 > Math.PI ? 1 : 0;
  const ro = rho + half;
  const ri = rho - half;
  const h = n1(half);
  return `M${p(a0, ro)}A${n1(ro)} ${n1(ro)} 0 ${big} 1 ${p(a1, ro)}A${h} ${h} 0 0 1 ${p(a1, ri)}A${n1(ri)} ${n1(ri)} 0 ${big} 0 ${p(a0, ri)}A${h} ${h} 0 0 1 ${p(a0, ro)}Z`;
}

/** Distance from the centre of a capsule (half length L, radius k) to its edge, at angle b from its axis. */
function capsule(b: number, L: number, k: number): number {
  const c = Math.abs(Math.cos(b));
  const s = Math.abs(Math.sin(b));
  const cc = L - k;
  if (s > 1e-6 && (k / s) * c <= cc) return k / s;
  return cc * c + Math.sqrt(Math.max(0, k * k - cc * cc * s * s));
}

function ornament(kind: Deco, w: number, t: number, since: number, spin: number): string {
  if (w < 0.02) return "";
  let d = "";
  switch (kind) {
    case "comet": {
      const a = cometAngle(t, spin);
      const sizes = [5.2, 3.9, 2.7];
      for (let i = 0; i < 3; i++)
        d += dot(34 * Math.cos(a - i * 0.52), 34 * Math.sin(a - i * 0.52), sizes[i] * w);
      break;
    }
    case "ring": {
      const a = 3.6 * t + spin;
      const sweep = 2.1 + 1.5 * Math.sin(1.9 * t);
      d = band(35, 3.1 * w, a, a + sweep);
      break;
    }
    case "ripple":
      for (let i = 0; i < 2; i++) {
        const p = (t / 1.7 + i / 2) % 1;
        const r = lerp(27, 43, outCubic(p));
        const half = 2.3 * (1 - p) * w;
        if (half > 0.5) d += dot(0, 0, r + half) + dot(0, 0, r - half);
      }
      break;
    case "burst": {
      const p = clamp(since / 1.1, 0, 1);
      if (p < 1)
        for (let i = 0; i < 8; i++) {
          const a = spin + (i / 8) * TAU + 0.2;
          const r = lerp(24, i % 2 ? 40 : 44, outCubic(p));
          d += dot(r * Math.cos(a), r * Math.sin(a), (i % 2 ? 3.2 : 4.8) * (1 - p) ** 0.6 * w);
        }
      break;
    }
    case "bubbles":
      for (let i = 0; i < 3; i++) {
        const p = (t / 3.2 + i / 3) % 1;
        d += dot(
          24 + 12 * p + 3 * Math.sin(6 * p + i),
          -22 - 22 * p,
          4.4 * Math.sin(Math.PI * p) * (0.55 + 0.45 * p) * w,
        );
      }
      break;
  }
  return d;
}
const cometAngle = (t: number, spin: number) => 2.3 * t + spin;

// ---------- seeded randomness ----------

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ---------- the shared clock ----------

const live = new Set<BotInstance>();
let raf = 0;
let lastNow = 0;
const pointer = { x: -1e4, y: -1e4, at: -1e9 };
let wired = false;
let io: IntersectionObserver | undefined;
const reduced = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function wire() {
  if (wired || typeof window === "undefined") return;
  wired = true;
  window.addEventListener(
    "pointermove",
    (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.at = performance.now();
    },
    { passive: true },
  );
  document.addEventListener("visibilitychange", kick);
  if (typeof IntersectionObserver === "function")
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const inst = (e.target as SVGSVGElement & { __bot?: BotInstance }).__bot;
        if (inst) inst.visible = e.isIntersecting;
      }
      kick();
    });
}
function kick() {
  if (!raf && live.size && !document.hidden) {
    lastNow = performance.now();
    raf = requestAnimationFrame(loop);
  }
}
function loop(now: number) {
  raf = 0;
  const dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  let any = false;
  for (const inst of live)
    if (inst.visible) {
      inst.frame(dt, now);
      any = true;
    }
  if (any && !document.hidden) raf = requestAnimationFrame(loop);
}

// ---------- one avatar ----------

export interface BotOptions {
  seed: string;
  shape: ShapeName;
  size: number;
  state?: BotState;
}

class BotInstance {
  visible = true;
  private body: SVGPathElement;
  private deco: SVGPathElement;
  private rng: () => number;
  private size: number;
  private stride: number;
  private eyeN: number;
  private slow: boolean;
  private skip = false;

  private t = 0;
  private state: BotState = "idle";
  private def = STATES.idle;
  private stateT = 0;
  private clip: Clip = IDLE[0];
  private clipT = 0;
  private rest = 0;
  private order: number[] = [];

  private from: Pose = { ...REST };
  private bridge = 1; // 0..1, 1 = done
  private bridgeDur = 0.32;
  private pose: Pose = { ...REST };

  private faceFrom: Face = { ...FACES.neutral };
  private faceTo: Face = FACES.neutral;
  private faceK = 1;
  private faceNow: Face = { ...FACES.neutral };

  private shapeFrom: Shape;
  private shapeTo: Shape;
  private morph = new Spring(1, 10, 0.8);

  private amount = new Spring(0, 14, 0.75);
  private swap = new Spring(1, 11, 1);
  private spin = new Spring(0, 14, 0.9);
  private gx = new Spring(0, 10, 0.85);
  private gy = new Spring(0, 10, 0.85);
  private jelly = new Spring(0, 22, 0.3);
  private decoKind: Deco | undefined;
  private decoPrev: Deco | undefined;
  private decoSince = 0;
  private spinDir = 1;
  private scaleTo = 1;

  private blinkT = -9;
  private acc = 0;
  private held = 0;
  private cx = 0;
  private cy = 0;
  private rectAt = -1e9;
  private lastBody = "";
  private lastDeco = "";
  private xs = new Float32Array(N);
  private ys = new Float32Array(N);
  private off: (() => void)[] = [];

  constructor(
    private svg: SVGSVGElement,
    o: BotOptions,
  ) {
    wire();
    const paths = svg.querySelectorAll("path");
    this.deco = paths[0];
    this.body = paths[1];
    this.rng = mulberry(hashSeed(o.seed) ^ Math.floor(Math.random() * 0xffff));
    this.size = o.size;
    this.stride = o.size >= 48 ? 1 : 2;
    this.eyeN = o.size >= 48 ? 28 : 16;
    this.slow = o.size < 28;
    this.shapeFrom = this.shapeTo = SHAPES[o.shape] ?? SHAPES.orb;
    this.enter(o.state ?? "idle", true);
    (svg as SVGSVGElement & { __bot?: BotInstance }).__bot = this;
    io?.observe(svg);
    const enter = () => this.poke(0.35);
    const down = () => this.poke(1);
    svg.addEventListener("pointerenter", enter);
    svg.addEventListener("pointerdown", down);
    this.off.push(
      () => svg.removeEventListener("pointerenter", enter),
      () => svg.removeEventListener("pointerdown", down),
    );
    live.add(this);
    this.render();
    if (!reduced()) kick();
  }

  destroy() {
    live.delete(this);
    io?.unobserve(this.svg);
    for (const f of this.off) f();
    delete (this.svg as SVGSVGElement & { __bot?: BotInstance }).__bot;
  }

  setState(s: BotState) {
    if (s === this.state) return;
    this.enter(s, false);
    if (reduced()) this.settle();
    else kick();
  }

  setShape(name: ShapeName) {
    const to = SHAPES[name] ?? SHAPES.orb;
    if (to === this.shapeTo) return;
    this.shapeFrom = this.blendShape();
    this.shapeTo = to;
    this.morph.x = 0;
    this.morph.v = 0;
    this.morph.target = 1;
    if (reduced()) this.settle();
    else kick();
  }

  /** A nudge: blink and wobble. */
  poke(force = 1) {
    this.blinkT = this.t;
    this.jelly.v -= 2.6 * force;
    kick();
  }

  // -- state machine --

  private enter(s: BotState, first: boolean) {
    const def = STATES[s];
    this.state = s;
    this.def = def;
    this.stateT = 0;
    // bridge from wherever the body is right now
    this.from = { ...this.pose, rot: ((((this.pose.rot + 180) % 360) + 360) % 360) - 180 };
    this.bridge = first ? 1 : 0;
    this.bridgeDur = 0.32;
    this.faceFrom = { ...this.faceNow };
    this.faceTo = FACES[def.face];
    this.faceK = first ? 1 : 0;
    this.order = [];
    this.rest = 0;
    this.pick(first);

    const kind = def.deco;
    if (kind) {
      if (this.decoKind && this.decoKind !== kind && this.amount.x > 0.05) {
        this.decoPrev = this.decoKind;
        this.swap.x = 0;
        this.swap.v = 0;
      } else if (!this.decoKind || this.amount.x <= 0.05) {
        this.spinDir = this.rng() < 0.5 ? -1 : 1;
        this.spin.target += this.spinDir * Math.PI;
      }
      this.decoKind = kind;
      this.decoSince = this.t;
      this.amount.target = 1;
      this.scaleTo = def.scale ?? 1;
    } else if (this.amount.target !== 0) {
      this.amount.target = 0;
      this.spin.target += this.spinDir * Math.PI;
    }
    if (first) {
      this.amount.x = this.amount.target;
      this.spin.x = this.spin.target;
    }
  }

  private pick(first: boolean) {
    const pool = this.def.clips;
    if (pool.length === 1) {
      this.clip = pool[0];
      this.clipT = 0;
      return;
    }
    if (!this.order.length) {
      this.order = pool.map((_, i) => i);
      for (let i = this.order.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
      }
      if (pool[this.order[this.order.length - 1]] === this.clip && this.order.length > 1)
        this.order.reverse();
    }
    this.clip = pool[this.order.pop()!];
    // the first clip starts with a random pause so a list of avatars never moves in step
    this.clipT = 0;
    this.rest = first ? this.rng() * 4 : 0;
  }

  // -- per frame --

  frame(dt: number, now: number) {
    if (this.slow) {
      // small avatars run at half rate
      if ((this.skip = !this.skip)) {
        this.held = dt;
        return;
      }
      dt += this.held;
    }
    this.advance(dt, now);
    this.render();
  }

  private advance(dt: number, now: number): void {
    this.t += dt;
    this.stateT += dt;
    const def = this.def;
    if (def.next && this.stateT >= def.next[1]) {
      this.enter(def.next[0], false);
      return this.advance(0, now);
    }

    // clip clock
    if (this.rest > 0) this.rest -= dt;
    else {
      this.clipT += dt;
      if (this.clipT >= this.clip.dur) {
        if (def.once) this.clipT = this.clip.dur;
        else if (def.clips.length > 1) {
          this.pick(false);
          // idle: breathe between clips; small avatars rest longer
          this.rest = (this.size < 40 ? 1.6 : 0.5) + this.rng() * (this.size < 40 ? 4 : 2);
        } else this.clipT %= this.clip.dur;
      }
    }
    const c = this.clip;
    const ct = this.clipT;
    const p = this.pose;
    for (const k of TRACKS) p[k] = track(c[k], ct, REST[k]);
    let lid = p.lid;
    if (c.blinks) for (const b of c.blinks) lid *= blinkAt(ct - b);
    lid *= blinkAt(this.t - this.blinkT);

    if (this.bridge < 1) {
      this.bridge = Math.min(1, this.bridge + dt / this.bridgeDur);
      const k = bezier(E_SOFT, this.bridge);
      for (const key of TRACKS) p[key] = lerp(this.from[key], p[key], k);
    }

    // face morph, closing the eyes half way through
    if (this.faceK < 1) {
      this.faceK = Math.min(1, this.faceK + dt / 0.3);
      const k = bezier(E_SOFT, this.faceK);
      for (const key of FACE_KEYS)
        this.faceNow[key] = lerp(this.faceFrom[key], this.faceTo[key], k);
      lid *= 1 - 0.7 * Math.sin(Math.PI * this.faceK);
    }
    p.lid = lid;

    // where the pointer is, relative to this avatar
    let tx = 0;
    let ty = 0;
    if (def.gaze > 0 && !this.slow && now - pointer.at < 4000) {
      if (now - this.rectAt > 400) {
        const r = this.svg.getBoundingClientRect();
        this.cx = r.left + r.width / 2;
        this.cy = r.top + r.height / 2;
        this.rectAt = now;
      }
      const dx = pointer.x - this.cx;
      const dy = pointer.y - this.cy;
      const dist = Math.hypot(dx, dy);
      const near = 1 - clamp((dist - 140) / 420, 0, 1);
      const k = (near * near * (3 - 2 * near) * def.gaze) / (dist + this.size * 0.9);
      tx = 0.62 * dx * k;
      ty = 0.5 * dy * k;
    }
    this.gx.target = tx;
    this.gy.target = ty;

    this.acc += dt;
    while (this.acc >= SUBSTEP) {
      this.acc -= SUBSTEP;
      this.amount.step(SUBSTEP);
      this.swap.step(SUBSTEP);
      this.spin.step(SUBSTEP);
      this.gx.step(SUBSTEP);
      this.gy.step(SUBSTEP);
      this.jelly.step(SUBSTEP);
      this.morph.step(SUBSTEP);
    }
    if (this.decoPrev && this.swap.x > 0.98) this.decoPrev = undefined;
    if (this.decoKind && this.amount.target === 0 && this.amount.x < 0.02 && this.amount.resting)
      this.decoKind = undefined;
  }

  /** Jump straight to the resting look of the current state (reduced motion). */
  private settle() {
    for (const s of [this.amount, this.swap, this.spin, this.morph]) {
      s.x = s.target;
      s.v = 0;
    }
    this.bridge = 1;
    this.faceK = 1;
    for (const key of FACE_KEYS) this.faceNow[key] = this.faceTo[key];
    this.decoPrev = undefined;
    const t = this.def.once ? this.clip.dur : 0;
    for (const k of TRACKS) this.pose[k] = track(this.clip[k], t, REST[k]);
    this.render();
  }

  private blendShape(): Shape {
    const m = this.morph.x;
    if (m >= 0.999 && this.morph.resting) return this.shapeTo;
    const a = this.shapeFrom;
    const b = this.shapeTo;
    const r = new Float32Array(N);
    for (let i = 0; i < N; i++) r[i] = Math.max(0.2, lerp(a.r[i], b.r[i], m));
    const k = clamp(m, 0, 1);
    return { r, fy: lerp(a.fy, b.fy, k), fs: lerp(a.fs, b.fs, k), gap: lerp(a.gap, b.gap, k) };
  }

  private render() {
    const p = this.pose;
    const sh = this.blendShape();
    const amt = this.amount.x;
    const a01 = clamp(amt, 0, 1);

    // a tiny avatar keeps a bigger body so the face stays readable
    const shrink = this.size < 40 ? lerp(this.scaleTo, 1, 0.22) : this.scaleTo;
    const R = R0 * p.zoom * lerp(1, shrink, amt);
    const sq = p.sq + this.jelly.x * 0.05 + 0.012 * Math.sin(this.t * 1.7);
    const sy = 1 + sq;
    const sx = 1 - sq * 0.7;
    const rot = (p.rot * Math.PI) / 180;
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);

    // head turn = clip + pointer + (while thinking) the comet
    let yaw = p.yaw + this.gx.x;
    let pitch = p.pitch + this.gy.x;
    if (this.decoKind === "comet") {
      const a = cometAngle(this.t, this.spin.x);
      yaw += 0.46 * Math.cos(a) * a01;
      pitch += 0.38 * Math.sin(a) * a01;
    }
    yaw = clamp(yaw, -0.8, 0.8);
    pitch = clamp(pitch, -0.62, 0.62);
    const ox = p.x * R0 + yaw * 1.8 * (R / R0);
    const oy = p.y * R0 + pitch * 1.4 * (R / R0);

    const xs = this.xs;
    const ys = this.ys;
    const put = (i: number, x: number, y: number) => {
      x *= sx;
      y *= sy;
      xs[i] = x * cr - y * sr + ox;
      ys[i] = x * sr + y * cr + oy;
    };

    // body contour
    const n = N / this.stride;
    for (let i = 0; i < n; i++) {
      const th = ((i * this.stride) / N) * TAU;
      const r = sh.r[i * this.stride] * R;
      put(i, r * Math.cos(th), r * Math.sin(th));
    }
    let d = closed(xs, ys, n);

    // eyes
    const f = this.faceNow;
    const lid = clamp(p.lid, 0, 1.2);
    const cyaw = Math.cos(yaw);
    const syaw = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    // narrow bodies have a small eye sphere: open the eyes up so they read the same
    const big = (this.size < 24 ? 1.3 : this.size < 40 ? 1.12 : 1) * (0.95 / sh.fs) ** 0.6;
    const S = sh.fs * R;
    const fy = sh.fy * R;
    const m = this.eyeN;
    for (let side = -1; side <= 1; side += 2) {
      const mult = big * (1 + side * f.skew * 0.5);
      const w = f.w * mult * (1 + 0.2 * (1 - Math.min(1, lid)));
      const h = Math.max(f.h * mult * lid, 0.02);
      const az = side * f.gap * sh.gap;
      const el = f.lift;
      // tangent frame at the eye centre (east, south) on the unit sphere
      const sa = Math.sin(az);
      const ca = Math.cos(az);
      const se = Math.sin(el);
      const ce = Math.cos(el);
      const c0 = sa * ce;
      const c1 = -se;
      const c2 = ca * ce;
      const ct = Math.cos(side * f.tilt);
      const st = Math.sin(side * f.tilt);
      const cl = Math.max(f.w, f.h) * mult * 1.2;
      for (let j = 0; j < m; j++) {
        const a = ((j + 0.5) / m) * TAU;
        let rho = h >= w ? capsule(a - Math.PI / 2, h, w) : capsule(a, w, h);
        if (f.cross > 0.001)
          rho = lerp(
            rho,
            Math.max(
              capsule(a - Math.PI / 4, cl, cl * 0.34),
              capsule(a + Math.PI / 4, cl, cl * 0.34),
            ),
            f.cross,
          );
        let u = rho * Math.cos(a);
        let v = rho * Math.sin(a);
        if (f.cross > 0.001) v *= lerp(1, Math.max(lid, 0.12), f.cross);
        if (f.arc) v += f.arc * w * ((u / w) ** 2 - 0.45);
        const u2 = u * ct - v * st;
        v = u * st + v * ct;
        u = u2;
        // exponential map onto the sphere
        const ang = Math.hypot(u, v);
        const sinc = ang < 1e-5 ? 1 : Math.sin(ang) / ang;
        const cosA = Math.cos(ang);
        let x = c0 * cosA + (u * ca + v * sa * se) * sinc;
        let y = c1 * cosA + v * ce * sinc;
        let z = c2 * cosA + (-u * sa + v * ca * se) * sinc;
        // turn the head: pitch, then yaw
        const y1 = y * cp + z * sp;
        const z1 = -y * sp + z * cp;
        const x2 = x * cyaw + z1 * syaw;
        z = -x * syaw + z1 * cyaw;
        x = x2;
        y = y1;
        if (z < 0) {
          // past the horizon: pinned to the rim
          const l = Math.hypot(x, y) || 1;
          x /= l;
          y /= l;
        }
        put(j, x * S, fy + y * S);
      }
      d += closed(xs, ys, m);
    }
    if (d !== this.lastBody) this.body.setAttribute("d", (this.lastBody = d));

    // ornaments: the new one grows in while the old one shrinks out
    let o = "";
    if (this.decoKind) {
      const sw = clamp(this.swap.x, 0, 1);
      const since = this.t - this.decoSince;
      o = ornament(this.decoKind, a01 * (this.decoPrev ? sw : 1), this.t, since, this.spin.x);
      if (this.decoPrev) o += ornament(this.decoPrev, a01 * (1 - sw), this.t, 9, this.spin.x);
    }
    if (o !== this.lastDeco) this.deco.setAttribute("d", (this.lastDeco = o));
  }
}
