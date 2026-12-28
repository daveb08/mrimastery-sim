// DOM-free settings for the k-space explorer: reading and writing them in the page address, and translating the
// contrast simulator's parameters into explorer settings (used by its "Open in k-space explorer" button), and the
// explorer's settings into builder parameters.
import { DEFAULTS, DEFAULT_LIMITS } from "../shared/sequence.js";
import { dixonAutoTimes, dixonDefaultBW } from "../contrast/dixon.js";

export const EPI_MIN_TIMING_BW = 1500; // Hz/px: EPI reads each line in well under a millisecond
export const SEQS = ["SE", "GRE", "FSE", "EPI", "DIXON"];
export const DIXON_FIELD = "3.0T"; // the explorer's tissue values are for 3 T, so its fat-water timing is too
export const MATRICES = [32, 64, 128, 256];
export const INVERSIONS = ["none", "IR", "DIR"];
export const INVERSION_SEQS = ["SE", "FSE"]; // spin-echo readouts, as in FLAIR, STIR and DIR
export const ORDERS = ["sequential", "interleaved"];
export const RANGES = {
  TE: [1, 200], TR: [10, 12000], flip: [5, 90], ETL: [2, 32], fov: [120, 400], bw: [50, 3000], sliceMm: [1, 10],
  TI: [20, 4000], TI1: [300, 5000], TI2: [20, 2500], slices: [1, 32], gapPct: [0, 100],
  invThick: [1, 3], // inversion thickness in slice thicknesses (one inversion with several slices)
  TEop: [0.5, 60], TEip: [0.5, 60], b0Hz: [0, 600], // two-point Dixon: echo times set by hand, peak of the B0 map
};
const KEYS = {
  seq: "seq", TE: "te", TR: "tr", flip: "flip", ETL: "etl", inversion: "inv", TI: "ti", TI1: "ti1", TI2: "ti2", invThick: "invt",
  ny: "matrix", fov: "fov", bw: "bw", sliceMm: "slice", gMax: "gmax", slew: "slew", from: "from",
  slices: "slices", gapPct: "gap", sliceOrder: "order", conc: "conc", sel: "sel", phantom: "phantom",
  dixAuto: "auto", TEop: "teop", TEip: "teip", b0Hz: "b0", // Dixon: auto=0 and the two times only when set by hand; b0 only when on
  allPasses: "passes", // passes=all: Play carries on through every pass (absent: it stops at the end of the pass shown)
  field: "field", // only what the contrast simulator was set to, for a note: the explorer's tissue values are for 3 T
};
// Colin27 is the default and is left out of the address; the other two are named in it.
export const PHANTOMS = ["colin27", "generated", "brainweb"];
const NUMERIC = ["TE", "TR", "flip", "ETL", "TI", "TI1", "TI2", "fov", "bw", "sliceMm", "slices", "gapPct", "invThick", "TEop", "TEip", "b0Hz"];
export const INV_THICK_DEFAULT = 2; // a Siemens-like default for head FLAIR, which the explorer's inversion defaults are

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
// The selected slice (an index into the stack of n): an integer in 0..n-1, else the middle one.
export const clampSel = (sel, n) => (Number.isInteger(sel) && sel >= 0 && sel < n ? sel : Math.floor((n - 1) / 2));
// The selected slice after the number of slices changed to n. Until the visitor has picked a slice (a click, or an
// address that names one: s.selPicked), the middle slice is shown, because the ends of a tall stack lie outside the head.
export const selAfterCount = (s, n) => clampSel(s.selPicked ? s.sel : undefined, n);
// What the page says when the selected slice (index sel of n) holds no tissue; nothing with one slice.
export const emptySliceNote = (empty, sel, n) => (empty && n > 1
  ? `No tissue in slice ${sel + 1} of ${n}: it lies outside the head, so its k-space and image stay empty. Click another slice under “Slices in spatial order” to show it.` : "");
export const nearestMatrix = (n) => MATRICES.reduce((best, m) => (Math.abs(Math.log(m / n)) < Math.abs(Math.log(best / n)) ? m : best), 128);

// Settings found in a query string (unknown or out-of-range values are ignored or clamped).
export function fromQuery(search) {
  const q = new URLSearchParams(search), out = {};
  const seq = q.get(KEYS.seq);
  if (SEQS.includes(seq)) out.seq = seq;
  if (INVERSIONS.includes(q.get(KEYS.inversion))) out.inversion = q.get(KEYS.inversion);
  for (const key of NUMERIC) {
    const v = Number(q.get(KEYS[key]));
    if (q.has(KEYS[key]) && Number.isFinite(v)) out[key] = clamp(v, RANGES[key]);
  }
  if (out.invThick !== undefined) out.invThick = Math.round(out.invThick * 4) / 4;
  if (q.get(KEYS.dixAuto) === "0") out.dixAuto = false;
  if (out.b0Hz !== undefined) { out.b0Hz = Math.round(out.b0Hz / 10) * 10; out.b0On = out.b0Hz > 0; if (!out.b0On) delete out.b0Hz; }
  if (ORDERS.includes(q.get(KEYS.sliceOrder))) out.sliceOrder = q.get(KEYS.sliceOrder);
  // concatenations: "auto", or any whole number of passes from 1 (a linked protocol may need more than the control's 4)
  const conc = q.get(KEYS.conc);
  if (conc === "auto") out.conc = "auto";
  else if (conc !== null && /^\d+$/.test(conc) && Number(conc) >= 1) out.conc = Math.min(Number(conc), RANGES.slices[1]);
  if (q.has(KEYS.sel) && Number.isFinite(Number(q.get(KEYS.sel)))) { out.sel = clamp(Math.round(Number(q.get(KEYS.sel))), [0, 31]); out.selPicked = true; }
  if (q.has(KEYS.ny)) { const n = nearestMatrix(Number(q.get(KEYS.ny)) || 128); out.nx = out.ny = n; }
  if (["20", "40", "80"].includes(q.get(KEYS.gMax))) out.gMax = Number(q.get(KEYS.gMax));
  if (["70", "150", "200"].includes(q.get(KEYS.slew))) out.slew = Number(q.get(KEYS.slew));
  if (q.get(KEYS.allPasses) === "all") out.allPasses = true;
  if (PHANTOMS.includes(q.get(KEYS.phantom))) out.phantom = q.get(KEYS.phantom);
  if (q.has(KEYS.from)) out.from = q.get(KEYS.from).slice(0, 40);
  if (/^\d{1,2}(\.\d{1,3})?T$/.test(q.get(KEYS.field) ?? "")) out.field = q.get(KEYS.field);
  return out;
}

// Whether a setting applies to the chosen sequence (and inversion).
export function applies(key, s) {
  const inv = INVERSION_SEQS.includes(s.seq) ? s.inversion ?? "none" : "none";
  const multi = (s.slices ?? 1) > 1;
  if (key === "slices") return multi;
  if (key === "gapPct" || key === "sliceOrder" || key === "sel" || key === "conc" || key === "allPasses") return multi;
  if (key === "invThick") return multi && inv === "IR";
  if (multi && (key === "TI1" || key === "TI2")) return false; // double inversion with several slices is not modelled yet
  if (key === "dixAuto" || key === "b0On") return s.seq === "DIXON";
  if (key === "TEop" || key === "TEip") return s.seq === "DIXON" && s.dixAuto === false;
  if (key === "b0Hz") return s.seq === "DIXON" && !!s.b0On;
  if (key === "TE") return s.seq !== "DIXON"; // Dixon has its two echo times instead
  if (key === "flip") return s.seq === "GRE" || s.seq === "DIXON";
  if (key === "ETL") return s.seq === "FSE";
  if (key === "inversion") return inv !== "none";
  if (key === "TI") return inv === "IR";
  if (key === "TI1" || key === "TI2") return inv === "DIR";
  return true;
}

export function toQuery(s) {
  const q = new URLSearchParams();
  for (const [key, name] of Object.entries(KEYS)) {
    if (s[key] === undefined || s[key] === null || !applies(key, s)) continue;
    if (key === "sel" && !s.selPicked) continue; // the middle slice by default: only a picked slice is named
    if (key === "dixAuto") { if (s.dixAuto === false) q.set(name, "0"); continue; } // automatic is the default
    if (key === "allPasses") { if (s.allPasses === true) q.set(name, "all"); continue; } // stopping is the default
    q.set(name, String(s[key]));
  }
  return q.toString();
}

// The contrast simulator's sequences mapped to what the explorer can build, with a note when it is an approximation.
const FROM_CONTRAST = {
  FSE: { seq: "FSE" },
  GRE: { seq: "GRE" },
  "EPI (single-shot)": { seq: "EPI" },
  FLAIR: { seq: "FSE", inversion: "IR" },
  STIR: { seq: "FSE", inversion: "IR" },
  DIR: { seq: "FSE", inversion: "DIR" },
  bSSFP: { seq: "GRE", note: "Balanced SSFP is not modelled here yet; this is a spoiled gradient echo with the same timing." },
  MPRAGE: { seq: "GRE", note: "The MPRAGE inversion and 3D encoding are not modelled here yet; this is one gradient-echo readout." },
  DWI: { seq: "EPI", note: "The diffusion gradients are not modelled here yet; this is the EPI readout." },
  Dixon: { seq: "DIXON" },
};
export const contrastNote = (from) => FROM_CONTRAST[from]?.note ?? "";

// p: the contrast simulator's parameters ({ seq, TR, TE, TI, TI1, TI2, FA, ETL, phaseMatrix, fovRead, BW, sliceMm,
// slices, gapPct, sliceOrder }); timing: its protocolTiming(p). A packed stack of more than one slice carries over with
// the resolved number of concatenations (not "auto") and the middle slice selected; anything else opens one slice.
export function fromContrast(p, timing) {
  const map = FROM_CONTRAST[p.seq] ?? { seq: "GRE" };
  let seq = map.seq;
  if (seq === "FSE" && (p.ETL ?? 1) <= 1) seq = "SE"; // a one-echo train is a spin echo (FSE, and FLAIR, STIR, DIR)
  const out = {
    seq, TE: clamp(p.TE, RANGES.TE), TR: clamp(p.TR, RANGES.TR), ny: nearestMatrix(p.phaseMatrix ?? 128),
    fov: clamp(Math.round((p.fovRead ?? 240) / 10) * 10, RANGES.fov), bw: clamp(p.BW ?? 260, RANGES.bw),
    sliceMm: clamp(p.sliceMm ?? 5, RANGES.sliceMm), from: p.seq,
  };
  out.nx = out.ny;
  if (p.phantom === "brainweb" || p.phantom === "generated") out.phantom = p.phantom;
  if (p.field && p.field !== "3.0T") out.field = p.field;
  if (seq === "GRE" || seq === "DIXON") out.flip = clamp(p.FA ?? 30, RANGES.flip);
  if (seq === "DIXON") {
    if (p.dixAuto === false) Object.assign(out, { dixAuto: false, TEop: clamp(p.TEop, RANGES.TEop), TEip: clamp(p.TEip, RANGES.TEip) });
    // from another field strength, or a matrix or field of view the explorer cannot hold (it is square, on four matrix
    // sizes), the automatic times are the explorer's own, so its own bandwidth goes with them
    else if ((p.field && p.field !== DIXON_FIELD) || out.ny !== (p.freqMatrix ?? p.phaseMatrix) || out.ny !== p.phaseMatrix
      || out.fov !== p.fovRead || (p.fovPhase ?? p.fovRead) !== p.fovRead) out.bw = dixonBw({ ...out, gMax: DEFAULT_LIMITS.gMax, slew: DEFAULT_LIMITS.slew });
    if (p.b0On && p.b0Hz > 0) Object.assign(out, { b0On: true, b0Hz: clamp(Math.round(p.b0Hz / 10) * 10, RANGES.b0Hz) });
  }
  if (seq === "FSE") out.ETL = clamp(p.ETL ?? 8, RANGES.ETL);
  if (seq === "EPI") out.bw = Math.max(out.bw, EPI_MIN_TIMING_BW);
  if (map.inversion === "IR") Object.assign(out, { inversion: "IR", TI: clamp(p.TI, RANGES.TI) });
  if (map.inversion === "DIR") Object.assign(out, { inversion: "DIR", TI1: clamp(p.TI1, RANGES.TI1), TI2: clamp(p.TI2, RANGES.TI2) });
  if ((timing?.mode === "packed" || (timing?.mode === "ir" && map.inversion === "IR")) && timing.N > 1) {
    const N = clamp(timing.N, RANGES.slices);
    Object.assign(out, { slices: N, gapPct: clamp(Math.round((p.gapPct ?? 20) / 10) * 10, RANGES.gapPct),
      sliceOrder: ORDERS.includes(p.sliceOrder) ? p.sliceOrder : "interleaved", conc: timing.concatenations, sel: Math.floor((N - 1) / 2) });
    if (timing.mode === "ir") {
      const t = Number.isFinite(p.invThick) ? p.invThick : p.seq === "FLAIR" ? 2 : 1;
      out.invThick = Math.round(clamp(t, RANGES.invThick) * 4) / 4;
    }
  }
  return out;
}

export const explorerUrl = (base, p, timing) => `${base}?${toQuery(fromContrast(p, timing))}`;

// ---- the explorer's state and its builder parameters ----
export const SEQ_DEFAULTS = {
  SE: { TE: 20, TR: 500, nx: 128, ny: 128 },
  GRE: { TE: 5, TR: 50, flip: 30, nx: 128, ny: 128 },
  FSE: { TE: 80, TR: 3000, ETL: 8, nx: 128, ny: 128 },
  EPI: { TE: 40, TR: 3000, bw: 1500, nx: 64, ny: 64 },
  DIXON: { TR: 200, flip: 40, nx: 128, ny: 128, dixAuto: true, b0On: false, b0Hz: 150 }, // the bandwidth follows the gradients (dixonBw)
};

// ---- two-point Dixon: what sets its gradients, its default bandwidth and its echo times ----
export const dixonGeometry = (s) => ({ BW: s.bw, freqMatrix: s.ny, phaseMatrix: s.ny, fovRead: s.fov, fovPhase: s.fov, sliceMm: s.sliceMm,
  limits: { gMax: +s.gMax, slew: +s.slew } });
// The lowest bandwidth that gives the earliest, closest echo pair with these settings (contrast/dixon.js), within the slider's range.
export const dixonBw = (s) => clamp(dixonDefaultBW(DIXON_FIELD, dixonGeometry(s)), RANGES.bw);
// { TEop, TEip } in ms: automatic, or as set by hand.
// The automatic echo times moved onto the sliders' 0.01 ms grid, for taking them over by hand: both are rounded up, the
// later one from the earlier one's rounded value, so neither the first echo nor the spacing drops below what the gradients allow.
export function dixonHandTimes(s) {
  const t = dixonAutoTimes(DIXON_FIELD, dixonGeometry(s)), up = (v) => Math.ceil(v * 100 - 1e-6) / 100;
  const [first, second] = t.TEop < t.TEip ? ["TEop", "TEip"] : ["TEip", "TEop"];
  const a = up(t[first]);
  return { [first]: a, [second]: up(a + t[second] - t[first]) };
}

export const dixonTimes = (s) => (s.dixAuto === false && Number.isFinite(s.TEop) && Number.isFinite(s.TEip)
  ? { TEop: s.TEop, TEip: s.TEip } : dixonAutoTimes(DIXON_FIELD, dixonGeometry(s)));

// The explorer's settings on opening, from its address (search: location.search).
export function initialState(search) {
  let state = { seq: "SE", ...DEFAULTS, ...SEQ_DEFAULTS.SE, fov: 240, gMax: DEFAULT_LIMITS.gMax, slew: DEFAULT_LIMITS.slew };
  const q = fromQuery(search);
  if (q.seq) state = { ...state, ...SEQ_DEFAULTS[q.seq], seq: q.seq };
  state = { ...state, ...q };
  if (state.slices !== undefined) state.slices = Math.round(state.slices);
  if (state.gapPct !== undefined) state.gapPct = Math.round(state.gapPct / 10) * 10;
  state.invThick = q.invThick ?? INV_THICK_DEFAULT; // not the builder's single-slice default of 1
  if (state.seq === "DIXON") {
    if (q.bw === undefined) state.bw = dixonBw(state);
    Object.assign(state, { b0Hz: SEQ_DEFAULTS.DIXON.b0Hz, ...dixonTimes(state), ...(q.b0Hz !== undefined ? { b0Hz: q.b0Hz } : {}) }); // the sliders' starting values
  }
  return state;
}

// One inversion (FLAIR, STIR) plays with any number of slices; two inversions (DIR) only with one slice for now.
const inversionOf = (s) => {
  const inv = INVERSION_SEQS.includes(s.seq) ? s.inversion ?? "none" : "none";
  return (s.slices ?? 1) > 1 && inv === "DIR" ? "none" : inv;
};
// Builder parameters for the explorer's settings s (no pass: kspace/scan.js buildShots picks the selected slice's).
// Concatenations 1 keeps one pass and raises TR to fit; Auto or 2 and more make more passes when the slices do not fit.
export function explorerParams(s) {
  const conc = s.conc ?? "auto";
  const t = s.seq === "DIXON" ? dixonTimes(s) : null;
  const dixon = t ? { TE: Math.min(t.TEop, t.TEip), TE2: Math.max(t.TEop, t.TEip), dixon: t } : {};
  return { ...explorerBase(s, conc), ...dixon };
}
function explorerBase(s, conc) {
  return { ...s, slices: s.slices ?? 1, gapPct: s.gapPct ?? 20, sliceOrder: s.sliceOrder ?? "interleaved",
    concatenations: conc, overflow: conc === 1 ? "tr" : "passes",
    inversion: inversionOf(s), invThick: (s.slices ?? 1) > 1 ? s.invThick ?? INV_THICK_DEFAULT : 1, nx: s.ny, fovRead: s.fov, fovPhase: s.fov, limits: { gMax: +s.gMax, slew: +s.slew } };
}
