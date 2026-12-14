// DOM-free: the contrast simulator's settings mapped onto the shared slice timing (shared/sequence.js) and cross-talk.
import { sliceTiming, irSliceTiming, BUILDERS, DEFAULTS } from "../shared/sequence.js";
import { shotRows, ONE_ROW } from "../kspace/scan.js";
import { crossTalk, irShiftOf } from "../shared/crosstalk.js";
import { tissuesAt } from "./physics.js";
import { EPI_MIN_TIMING_BW } from "../kspace/settings.js";
import { EXTRA_TISSUES } from "./image.js";

export { EPI_MIN_TIMING_BW };
export const PROTOCOL_DEFAULTS = { slices: 1, gapPct: 20, sliceOrder: "interleaved", concatenations: "auto", crossTalkOn: true, invThick: 1 };

const MODES = { FSE: "packed", GRE: "packed", Dixon: "packed", "EPI (single-shot)": "packed", DWI: "packed", bSSFP: "sequential",
  FLAIR: "ir", STIR: "ir", DIR: "single", MPRAGE: "3d" };
// "ir": one inversion per slice, interleaved (shared/sequence.js irSchedule). DIR waits for its own stage.
export const protocolMode = (seq) => MODES[seq] ?? "single";

// Inversion thickness in slice thicknesses: 2 for FLAIR (a Siemens-like default for head FLAIR), otherwise 1.
export const defaultInvThick = (seq) => (seq === "FLAIR" ? 2 : 1);
export function invThickOf(p) {
  const v = p.invThick;
  return typeof v === "number" && Number.isFinite(v) ? Math.min(3, Math.max(1, v)) : defaultInvThick(p.seq);
}

export function builderName(p) {
  if (p.seq === "FSE" || protocolMode(p.seq) === "ir") return p.ETL === 1 ? "SE" : "FSE";
  if (p.seq === "Dixon") return "DIXON"; // one excitation, two read-outs
  if (p.seq === "GRE") return "GRE";
  return "EPI"; // EPI (single-shot) and DWI
}

export function builderParams(p) {
  const ir = protocolMode(p.seq) === "ir";
  return { ...DEFAULTS, seq: builderName(p), nx: p.freqMatrix, ny: p.phaseMatrix, fovRead: p.fovRead, fovPhase: p.fovPhase,
    bw: builderName(p) === "EPI" ? Math.max(p.BW, EPI_MIN_TIMING_BW) : p.BW, TE: p.seq === "Dixon" ? Math.min(p.TEop, p.TEip) : p.TE, ...(p.seq === "Dixon" ? { TE2: Math.max(p.TEop, p.TEip) } : {}), TR: p.TR, ETL: p.ETL, flip: p.FA ?? 90, sliceMm: p.sliceMm,
    slices: p.slices ?? 1, gapPct: p.gapPct ?? 20, sliceOrder: p.sliceOrder ?? "interleaved",
    concatenations: p.concatenations ?? "auto", overflow: "passes",
    ...(ir ? { inversion: "IR", TI: p.TI, invThick: invThickOf(p) } : { inversion: "none" }) };
}

const nSlices = (p) => Math.max(1, Math.floor(p.slices ?? 1));
const KEYS = ["seq", "field", "freqMatrix", "phaseMatrix", "fovRead", "fovPhase", "BW", "TE", "TR", "ETL", "FA", "sliceMm",
  "slices", "gapPct", "sliceOrder", "concatenations", "crossTalkOn", "TI", "TEop", "TEip"];
const keyOf = (p) => KEYS.map((k) => p[k]).join("|") + "|" + invThickOf(p);

const CACHE_MAX = 32;
function memo(cache, key, make) {
  if (cache.has(key)) return cache.get(key);
  if (cache.size > CACHE_MAX) cache.clear();
  const v = make();
  cache.set(key, v);
  return v;
}

const timingCache = new Map(), factorCache = new Map(), shiftCache = new Map();

export function protocolTiming(p) {
  return memo(timingCache, keyOf(p), () => {
    const mode = protocolMode(p.seq);
    if (mode === "single" || mode === "3d" || (mode === "ir" && nSlices(p) <= 1)) return { mode, N: 1, maxSlices: null, concatenations: 1, passes: [[0]], slotMs: null, scanFactor: 1, messages: [] };
    const N = nSlices(p);
    if (mode === "sequential") {
      return { mode, N, maxSlices: null, concatenations: 1, passes: [Array.from({ length: N }, (_, i) => i)], slotMs: null, scanFactor: N, messages: [] };
    }
    const P = builderParams(p), name = builderName(p);
    const rows = shotRows(name, { ...P, slices: 1 }).rowsPerShot[0];
    const t = (mode === "ir" ? irSliceTiming : sliceTiming)(P, ONE_ROW.has(name) ? rows[0] : rows);
    return { mode, N, maxSlices: t.maxSlices, concatenations: t.concatenations, passes: t.passes, slotMs: t.slotMs, scanFactor: t.scanFactor, messages: t.messages,
      ...(mode === "ir" ? { ir: t.ir } : {}) };
  });
}

// The cross-talk result for the middle slice of the stack (in the pass that holds it).
function middleSlice(p) {
  const N = nSlices(p), mid = Math.floor((N - 1) / 2);
  const t = protocolTiming(p);
  const pass = Math.max(0, t.passes.findIndex((s) => s.includes(mid)));
  const P = builderParams(p), name = builderName(p);
  const rows = shotRows(name, { ...P, slices: 1 }).rowsPerShot[0];
  const seq = BUILDERS[name]({ ...P, pass }, ONE_ROW.has(name) ? rows[0] : rows);
  const T1 = {};
  for (const [n, v] of Object.entries(tissuesAt(p.field))) T1[n] = v.T1;
  for (const [n, v] of Object.entries(EXTRA_TISSUES)) T1[n] = v.T1;
  return crossTalk(seq, T1).slices.find((s) => s.index === mid);
}

export function middleSliceFactors(p) {
  if (protocolMode(p.seq) !== "packed" || nSlices(p) <= 1 || !p.crossTalkOn) return null;
  return memo(factorCache, keyOf(p), () => middleSlice(p).factor);
}

// FLAIR and STIR with several slices: per tissue, what the other slices' inversions and read-outs add to the signed Mz
// of the middle slice just before its excitation (level with all slices − level of the slice alone). The page adds it to
// the textbook longitudinal term (physics.js flairSignal), so one slice stays exactly the textbook equation.
export function middleSliceIrShift(p) {
  if (protocolMode(p.seq) !== "ir" || nSlices(p) <= 1 || !p.crossTalkOn) return null;
  return memo(shiftCache, keyOf(p), () => irShiftOf(middleSlice(p)));
}

// How much of the nulled tissue is left (FLAIR: CSF, STIR: fat), as a fraction of its signal at this TR without the
// inversion: |1 − 2e^(−TI/T1) + e^(−TR/T1) + shift| / (1 − e^(−TR/T1)). `alone` is the same for one slice (shift 0).
// `added` is the size of the neighbours' contribution on the same scale. It is not value − alone: below the null TI the
// lone-slice term is negative, so the neighbours can lower the residual while disturbing the slice just as much.
export function irResidual(p, shift = 0) {
  if (p.seq !== "FLAIR" && p.seq !== "STIR") return null;
  const tissue = p.seq === "FLAIR" ? "CSF" : "Fat", T1 = tissuesAt(p.field)[tissue].T1;
  const L = 1 - 2 * Math.exp(-p.TI / T1) + Math.exp(-p.TR / T1), den = 1 - Math.exp(-p.TR / T1);
  return { tissue, value: Math.abs(L + shift) / den, alone: Math.abs(L) / den, added: Math.abs(shift) / den };
}
