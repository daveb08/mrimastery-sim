// DOM-free signal-versus-parameter sweeps for the curves tab. They call the same tissueSignal() as the model,
// so a curve always passes through the value shown in the bars. Signals are physics values (before voxel scaling).
import { tissuesAt, tissueSignal, TISSUE_NAMES } from "./physics.js";
import { fatShiftHz } from "./dixon.js";

// Which parameter each curve sweeps, per sequence.
export function sweepSpec(seq, p) {
  const first = ["FLAIR", "STIR", "MPRAGE"].includes(seq)
    ? { key: "TI", label: "TI (ms)", max: Math.max(2 * p.TI, 600) }
    : { key: "TR", label: "TR (ms)", max: seq === "bSSFP" ? 20 : Math.max(2 * p.TR, 1000) };
  const second = seq === "bSSFP"
    ? { key: "FA", label: "Flip angle (°)", max: 90 }
    : { key: "TE", label: "TE (ms)", max: Math.max(2.5 * p.TE, 40) };
  return { first, second };
}

// shift: the model's irShift (multi-slice FLAIR and STIR), held at its current values along the sweep.
export function sweep(seq, p, key, max, n = 120, shift = null) {
  const tissues = tissuesAt(p.field);
  const x = Array.from({ length: n }, (_, i) => (max * (i + 1)) / n);
  const y = {};
  for (const name of TISSUE_NAMES) {
    y[name] = x.map((v) => tissueSignal(seq, { ...p, [key]: v, ...(seq === "bSSFP" && key === "TR" ? { TE: v / 2 } : {}) },
      tissues[name], name === "Fat", shift?.[name] ?? 0));
  }
  return { x, y };
}

// ---- CNR curves: the difference in SNR between two tissues, swept over the same parameter as the signal curves ----
export const CNR_PAIRS = [
  { key: "wmGm", a: "WM", b: "GM", label: "WM–GM" },
  { key: "wmCsf", a: "WM", b: "CSF", label: "WM–CSF" },
  { key: "gmCsf", a: "GM", b: "CSF", label: "GM–CSF" },
];

// CNR against one parameter, in the model's own CNR units: signal difference x voxel-volume scale / noise. TR, TE, TI and
// flip angle do not change the noise, so one scale serves the whole sweep. Cross-talk factors and inversion shifts are held at their current
// values, so the curve passes exactly through the CNR numbers on the page.
// peak is the highest point of the WM-GM curve, or null when that is at either end of the sweep (still rising or falling).
export function cnrSweep(p, model, key, max, n = 120) {
  const { x, y: s } = sweep(p.seq, p, key, max, n, model.irShift);
  const scale = (model.volScale * Math.sqrt(p.pfFraction ?? 1)) / model.noiseFloor;
  const ct = model.crossTalk ?? {};
  const y = {};
  for (const { key: k, a, b } of CNR_PAIRS) y[k] = x.map((_, i) => Math.abs(s[a][i] * (ct[a] ?? 1) - s[b][i] * (ct[b] ?? 1)) * scale);
  let top = 0;
  for (let i = 1; i < n; i++) if (y.wmGm[i] > y.wmGm[top]) top = i;
  return { x, y, peak: top > 0 && top < n - 1 ? { x: x[top], y: y.wmGm[top] } : null };
}

// ---- Dixon: the signal of one voxel that holds both water and fat, against TE ----
// |(1 - ff) S_water(TE) + ff S_fat(TE) e^(-i 2 pi df TE)|, with white matter standing in for the water tissue and each
// tissue's own spoiled gradient-echo magnitude (T1, T2*, proton density) at the current TR and flip angle. The curve runs
// over four fat-water periods, or past the later echo if that is further. marks: the two echoes on the same curve.
export function voxelCurve(p, fatFraction, n = 240) {
  const t = tissuesAt(p.field), df = fatShiftHz(p.field), period = 1000 / df;
  const at = (te) => {
    const w = (1 - fatFraction) * tissueSignal("Dixon", { ...p, TE: te }, t.WM, false);
    const f = fatFraction * tissueSignal("Dixon", { ...p, TE: te }, t.Fat, true);
    const ph = 2 * Math.PI * df * te / 1000;
    return Math.hypot(w + f * Math.cos(ph), f * Math.sin(ph));
  };
  const max = Math.max(4 * period, 1.5 * Math.max(p.TEop, p.TEip));
  const x = Array.from({ length: n }, (_, i) => (max * i) / (n - 1));
  return { x, y: x.map(at), marks: [{ te: p.TEop, kind: "op", y: at(p.TEop) }, { te: p.TEip, kind: "ip", y: at(p.TEip) }] };
}

// The fat fraction at which white matter and fat give the same signal at the opposed-phase echo, so the voxel nulls there.
export function voxelNullFraction(p) {
  const t = tissuesAt(p.field), q = { ...p, TE: p.TEop };
  const w = tissueSignal("Dixon", q, t.WM, false), f = tissueSignal("Dixon", q, t.Fat, true);
  return w / (w + f);
}
