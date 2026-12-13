// DOM-free numbers for two-point Dixon water-fat imaging: the fat-water frequency difference, the echo times a
// gradient echo can reach at a given bandwidth, and the original two-point combination. Times in ms, frequencies in Hz.
// (This module imports nothing from physics.js: physics.js imports it.)

export const FAT_PPM = 3.5; // one fat peak, this far below water
export const GAMMA_MHZ_PER_T = 42.577;
// Shortest first echo: a short RF pulse, the slice rephaser and the read-out prephaser (about 0.7 ms) plus half the
// read-out. Two echoes after one excitation are at least one read-out plus a gradient reversal (about 0.3 ms) apart.
export const DIXON_TE_OVERHEAD_MS = 0.7;
export const DIXON_GAP_MS = 0.3;
export const DIXON_BW_RANGE = [50, 2000]; // Hz/px
const BW_STEP = 10;

export const fieldTesla = (field) => parseFloat(field);
export const fatShiftHz = (field) => FAT_PPM * GAMMA_MHZ_PER_T * fieldTesla(field);
const halfPeriodMs = (field) => 500 / fatShiftHz(field);

export function dixonLimits(BW) {
  return { minTE: DIXON_TE_OVERHEAD_MS + 500 / BW, minSpacing: 1000 / BW + DIXON_GAP_MS };
}

// Echoes sit at k half-periods of the fat-water beat: opposed-phase at odd k, in-phase at even k. The first echo is the
// earliest one the bandwidth allows; the second is the next one of the other kind that leaves room for a read-out.
export function dixonAutoTimes(field, BW) {
  const half = halfPeriodMs(field), { minTE, minSpacing } = dixonLimits(BW);
  const k1 = Math.max(1, Math.ceil(minTE / half - 1e-9));
  let k2 = k1 + 1;
  while ((k2 - k1) * half < minSpacing - 1e-9) k2 += 2;
  const [kOp, kIp] = k1 % 2 === 1 ? [k1, k2] : [k2, k1];
  return { TEop: kOp * half, TEip: kIp * half };
}

// The lowest bandwidth (on the slider's grid) at which the first opposed-phase and the first in-phase echo both fit.
// Range of the two echo-time sliders: 0.01 ms steps (0.5 ms where the fat-water cycle is slow, at low field), up to
// 12 half-periods or, at a low bandwidth with its long read-outs, far enough for the automatic pair and for a pair set by hand.
export function dixonTeRange(field, BW) {
  const half = 500 / fatShiftHz(field), step = half >= 5 ? 0.5 : 0.01;
  const a = dixonAutoTimes(field, BW), lim = dixonLimits(BW);
  const need = Math.max(12 * half, a.TEop, a.TEip, lim.minTE + lim.minSpacing + 2 * half);
  return { step, max: Math.round((Math.ceil(need / step) + 1) * step * 100) / 100 };
}

export function dixonDefaultBW(field) {
  const half = halfPeriodMs(field), [lo, hi] = DIXON_BW_RANGE;
  for (let bw = lo; bw <= hi; bw += BW_STEP) {
    const { minTE, minSpacing } = dixonLimits(bw);
    if (minTE <= half + 1e-9 && minSpacing <= half + 1e-9) return bw;
  }
  return hi;
}

// The pair actually played (automatic or set by hand), in time order, with the page's messages for a broken limit.
export function dixonTiming({ field, BW, TR, TEop, TEip }) {
  const { minTE, minSpacing } = dixonLimits(BW), shiftHz = fatShiftHz(field), half = 500 / shiftHz;
  const TE1 = Math.min(TEop, TEip), TE2 = Math.max(TEop, TEip), messages = [];
  const err = (text) => messages.push({ level: "error", text });
  if (TE1 < minTE - 1e-9) err(`TE too short: at this bandwidth the first echo cannot be before ${minTE.toFixed(2)} ms`);
  if (TE2 - TE1 < minSpacing - 1e-9) {
    err(`Echoes too close: at this bandwidth two echoes after one excitation must be at least ${minSpacing.toFixed(2)} ms apart`);
  }
  const minTR = TE2 + 500 / BW + 0.5;
  if (TR < minTR - 1e-9) err(`TR too short: minimum TR for the second echo is ${minTR.toFixed(1)} ms`);
  const adjacent = Math.abs(TE2 - TE1 - half) < 1e-6 && Math.abs(TE1 - half) < 1e-6;
  return { TE1, TE2, minTE, minSpacing, minTR, shiftHz, halfPeriodMs: half, adjacent, messages };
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
