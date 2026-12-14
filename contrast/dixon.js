// DOM-free numbers for two-point Dixon water-fat imaging: the fat-water frequency difference, the echo times a
// gradient echo can reach on the scanner's gradients, and the original two-point combination. Times in ms, frequencies in Hz.
// (This module imports nothing from physics.js: physics.js imports it.)
import { dixonEcho, gradEnd, DEFAULT_LIMITS } from "../shared/sequence.js";

export const FAT_PPM = 3.5; // one fat peak, this far below water
export const GAMMA_MHZ_PER_T = 42.577;
export const DIXON_BW_RANGE = [50, 2000]; // Hz/px
const BW_STEP = 10;

export const fieldTesla = (field) => parseFloat(field);
export const fatShiftHz = (field) => FAT_PPM * GAMMA_MHZ_PER_T * fieldTesla(field);
const halfPeriodMs = (field) => 500 / fatShiftHz(field);

// ---- timing: what the to-scale sequence (shared/sequence.js dixonEcho) can play ----
// g: what sets the gradients. A bandwidth in Hz/px, or { BW, freqMatrix, phaseMatrix, fovRead, fovPhase, sliceMm, limits }
// (the contrast simulator's parameters are such an object); anything missing takes the contrast simulator's default.
const geometry = (g) => {
  const o = typeof g === "number" ? { BW: g } : g;
  return { BW: o.BW, freqMatrix: o.freqMatrix ?? 256, phaseMatrix: o.phaseMatrix ?? 256, fovRead: o.fovRead ?? 280, fovPhase: o.fovPhase ?? 280,
    sliceMm: o.sliceMm ?? 5, limits: o.limits ?? DEFAULT_LIMITS };
};
const keyOf = (g) => [g.BW, g.freqMatrix, g.phaseMatrix, g.fovRead, g.fovPhase, g.sliceMm, g.limits.gMax, g.limits.slew].join("|");
const build = (g, TE, TE2) => dixonEcho({ nx: g.freqMatrix, ny: g.phaseMatrix, fovRead: g.fovRead, fovPhase: g.fovPhase, bw: g.BW,
  sliceMm: g.sliceMm, limits: g.limits, TE, TE2, TR: Infinity }, Math.floor(g.phaseMatrix / 2));
const TIMING_ERROR = /^(TE too short|Echoes too close|TR too short)/; // said in this module's own words

// The earliest first echo, the smallest spacing of the two echoes, and any gradient limit the read-out or the slice
// selection breaks (errors: sentences without a full stop).
const limitsCache = new Map();
export function dixonLimits(g0) {
  const g = geometry(g0), key = keyOf(g);
  if (!limitsCache.has(key)) {
    if (limitsCache.size > 4000) limitsCache.clear();
    const seq = build(g, 0);
    limitsCache.set(key, { minTE: seq.info.minTE, minSpacing: seq.info.minSpacing, errors: seq.errors.filter((e) => !TIMING_ERROR.test(e)) });
  }
  return limitsCache.get(key);
}

// Echoes sit at k half-periods of the fat-water beat: opposed-phase at odd k, in-phase at even k. The first echo is the
// earliest one the gradients allow; the second is the next one of the other kind that leaves room for a read-out.
function pairOf(field, lim) {
  const half = halfPeriodMs(field);
  const k1 = Math.max(1, Math.ceil(lim.minTE / half - 1e-9));
  let k2 = k1 + 1;
  while ((k2 - k1) * half < lim.minSpacing - 1e-9) k2 += 2;
  return { k1, k2 };
}
export function dixonAutoTimes(field, g) {
  const half = halfPeriodMs(field), { k1, k2 } = pairOf(field, dixonLimits(g));
  const [kOp, kIp] = k1 % 2 === 1 ? [k1, k2] : [k2, k1];
  return { TEop: kOp * half, TEip: kIp * half };
}

// The best pair any bandwidth on the slider's grid gives with this matrix, FOV and slice: the earliest first echo, then
// the earliest second echo, at the lowest bandwidth that reaches them (a low bandwidth has the least noise). Bandwidths
// that break a gradient limit are passed over unless every one does. Returns { BW, k1, k2 } (k: half-periods).
const bestCache = new Map();
export function dixonBest(field, g0) {
  const g = geometry(g0), key = field + "|" + keyOf({ ...g, BW: 0 });
  if (!bestCache.has(key)) {
    if (bestCache.size > 64) bestCache.clear();
    let best = null;
    for (const clean of [true, false]) {
      for (let BW = DIXON_BW_RANGE[0]; BW <= DIXON_BW_RANGE[1]; BW += BW_STEP) {
        const lim = dixonLimits({ ...g, BW });
        if (clean && lim.errors.length) continue;
        const { k1, k2 } = pairOf(field, lim);
        if (!best || k1 < best.k1 || (k1 === best.k1 && k2 < best.k2)) best = { BW, k1, k2 };
      }
      if (best) break;
    }
    bestCache.set(key, best);
  }
  return bestCache.get(key);
}
export const dixonDefaultBW = (field, g = {}) => dixonBest(field, typeof g === "number" ? g : { ...g, BW: 0 }).BW;

// Range of the two echo-time sliders: 0.01 ms steps (0.5 ms where the fat-water cycle is slow, at low field), up to
// 12 half-periods or, with long read-outs, far enough for the automatic pair and for a pair set by hand.
export function dixonTeRange(field, g) {
  const half = halfPeriodMs(field), step = half >= 5 ? 0.5 : 0.01;
  const a = dixonAutoTimes(field, g), lim = dixonLimits(g);
  const need = Math.max(12 * half, a.TEop, a.TEip, lim.minTE + lim.minSpacing + 2 * half);
  return { step, max: Math.round((Math.ceil(need / step) + 1) * step * 100) / 100 };
}

// The pair actually played (automatic or set by hand), in time order, with the page's messages for a broken limit.
// p: { field, BW, TR, TEop, TEip } and the geometry (see above). adjacent: the pair is the best one any bandwidth gives.
export function dixonTiming(p) {
  const lim = dixonLimits(p), { minTE, minSpacing } = lim, shiftHz = fatShiftHz(p.field), half = 500 / shiftHz;
  const TE1 = Math.min(p.TEop, p.TEip), TE2 = Math.max(p.TEop, p.TEip), messages = [];
  const err = (text) => messages.push({ level: "error", text });
  for (const e of lim.errors) err(e);
  if (TE1 < minTE - 1e-9) err(`TE too short: with these gradients the first echo cannot be before ${minTE.toFixed(2)} ms`);
  if (TE2 - TE1 < minSpacing - 1e-9) {
    err(`Echoes too close: at this bandwidth two echoes after one excitation must be at least ${minSpacing.toFixed(2)} ms apart`);
  }
  // the sequence as it would be played (an impossible echo moves later): its last gradient ends at the minimum TR
  const minTR = Math.max(...build(geometry(p), Math.max(TE1, minTE), Math.max(TE2, Math.max(TE1, minTE) + minSpacing)).events.filter((e) => e.kind === "grad").map(gradEnd));
  if (p.TR < minTR - 1e-9) err(`TR too short: minimum TR for the second echo is ${minTR.toFixed(1)} ms`);
  const best = dixonBest(p.field, p);
  const adjacent = Math.abs(TE1 - best.k1 * half) < 1e-6 && Math.abs(TE2 - best.k2 * half) < 1e-6;
  return { TE1, TE2, minTE, minSpacing, minTR, shiftHz, halfPeriodMs: half, adjacent, best, messages };
}

// The original two-point method. Both echoes are complex images { re, im }. The in-phase image's phase is removed from
// both, then water = |IP + OP| / 2 and fat = |IP - OP| / 2. It assumes the only phase difference between the echoes is
// fat's; a B0 offset adds its own and moves signal between the two results (see leak).
export function combineTwoPoint(ipC, opC) {
  const n = ipC.re.length;
  const ip = new Float32Array(n), op = new Float32Array(n), water = new Float32Array(n), fat = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = ipC.re[i], b = ipC.im[i], c = opC.re[i], d = opC.im[i];
    const mag = Math.hypot(a, b);
    ip[i] = mag; op[i] = Math.hypot(c, d);
    // OP times the conjugate of IP's unit phasor; with no in-phase signal there is no phase to remove
    const re = mag > 0 ? (c * a + d * b) / mag : c, im = mag > 0 ? (d * a - c * b) / mag : d;
    water[i] = Math.hypot(mag + re, im) / 2;
    fat[i] = Math.hypot(mag - re, im) / 2;
  }
  return { ip, op, water, fat };
}

// Where a pure-water pixel ends up when B0 is off by deltaHz and the echoes are dTEms apart (fractions of its signal).
export function leak(deltaHz, dTEms) {
  const a = Math.PI * deltaHz * dTEms / 1000;
  return { water: Math.abs(Math.cos(a)), fat: Math.abs(Math.sin(a)) };
}

// ---- B0 map ----
// How far B0 is off at a point of the head, as a shape between -1 and 1 (the page multiplies it by a peak in Hz).
// Smooth bumps where air meets tissue and a real head is worst: above the frontal sinus, above the sphenoid sinus and
// beside each ear canal and mastoid; plus a gentle head-to-foot ramp for an imperfect shim. Patient millimetres in the
// phantoms' frame (+x left, +y anterior, +z superior); the generated phantom and the atlases agree to a few mm there.
const B0_BLOBS = [ // [centre x, y, z, width (sd, mm), height]
  [0, 70, 0, 28, 1.0], // inferior frontal lobes, above the frontal sinus
  [0, 24, -22, 22, 0.6], // above the sphenoid sinus
  [52, -12, -42, 20, 0.8], [-52, -12, -42, 20, 0.8], // inferior temporal lobes, beside the ear canals
];
const B0_RAMP_PER_MM = 0.0005; // along z
function b0Raw(x, y, z) {
  let v = B0_RAMP_PER_MM * z;
  for (const [cx, cy, cz, sd, h] of B0_BLOBS) v += h * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) / (2 * sd * sd));
  return v;
}
let b0Peak = 0; // the highest value, found once near the tallest bump
export function b0Shape(x, y, z) {
  if (!b0Peak) {
    const [cx, cy, cz] = B0_BLOBS[0];
    for (let dx = -8; dx <= 8; dx++) for (let dy = -8; dy <= 8; dy++) for (let dz = -8; dz <= 8; dz++) {
      b0Peak = Math.max(b0Peak, b0Raw(cx + dx, cy + dy, cz + dz));
    }
  }
  return Math.max(-1, Math.min(1, b0Raw(x, y, z) / b0Peak));
}
