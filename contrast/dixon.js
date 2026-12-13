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
