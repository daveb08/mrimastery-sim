import { DEFAULTS, gradEnd, msShown, errorNote } from "../shared/sequence.js";
import { traceTrajectory } from "../shared/ktraj.js";
import { diagramSvg, diagramGeometry, gpeValueSvg } from "../shared/seqdiagram.js";
import { textScale, draw, layout, axisStyle, COLORS } from "../shared/plot.js";
import { defaultParams, computeModel, tissuesAt, csfNullTi, dirNullTi2 } from "../contrast/physics.js";
import { sampleSlice, composeSignal, labelSignals, toRgba, sampleB0, dixonLuts, dixonEchoImage } from "../contrast/image.js";
import { kspaceOf, reconstruct, reconstructComplex, toInferno, autoWindowLevelObject, reconWindowLevel } from "../contrast/kspace.js";
import { combineTwoPoint, fatShiftHz, dixonLimits, dixonBest, dixonTeRange, leak } from "../contrast/dixon.js";
import { thumbMatrix, thumbRow, createSampleCache, pump, kspaceSlices, excitesOf, playingSlice, sliceSpan, passSlice } from "./strip.js";
import { TISSUE_T1, labelFactors } from "../shared/crosstalk.js";
import { sliceLabelSignals, sliceResidual } from "./slicesignal.js";
import { createPhantom } from "../phantom/phantom.js";
import { atlasAvailable, makePhantom, ATLASES } from "../phantom/brainweb.js";
import { buildShots, stackCrossTalk, trReadout } from "./scan.js";
import { toQuery, contrastNote, applies, clampSel, selAfterCount, emptySliceNote, initialState, explorerParams, SEQ_DEFAULTS, RANGES, INVERSION_SEQS,
  dixonBw, dixonTimes, dixonHandTimes, dixonGeometry, DIXON_FIELD } from "./settings.js";

const $ = (id) => document.getElementById(id);

const NAMES = { SE: "Spin echo", GRE: "Gradient echo (spoiled)", FSE: "Fast spin echo", EPI: "Single-shot EPI", DIXON: "Dixon (2-point GRE)" };
const CONTRAST_SEQ = { SE: "FSE", GRE: "GRE", FSE: "FSE", EPI: "EPI (single-shot)", DIXON: "Dixon" }; // tissue signal model to use
const INVERSION_MODEL = { IR: "FLAIR", DIR: "DIR" }; // ... or with an inversion (FLAIR's equation is the same as STIR's)
const INVERSION_TR = { IR: 9000, DIR: 8000 }; // TR raised to at least this when an inversion is switched on

// settings given in the page address (a shared link, or the contrast simulator's "Open in k-space explorer" button)
let state = initialState(location.search);

const CONTROLS = [
  { key: "seq", label: "Sequence", type: "select", options: Object.entries(NAMES) },
  { key: "TE", label: "TE (ms)", min: 1, max: 200, step: 0.5 },
  { key: "TR", label: "TR (ms)", min: RANGES.TR[0], max: RANGES.TR[1], step: 10 },
  { key: "flip", label: "Flip angle (°)", min: 5, max: 90, step: 1 },
  // two-point Dixon: the echo-time sliders are disabled while the times are automatic, the peak while B0 is uniform
  { key: "dixAuto", label: "Set echo times automatically", type: "check", when: ["DIXON"] },
  { key: "TEop", label: "TE opposed-phase (ms)", min: 0.5, max: 14, step: 0.01, digits: 2, when: ["DIXON"] },
  { key: "TEip", label: "TE in-phase (ms)", min: 0.5, max: 14, step: 0.01, digits: 2, when: ["DIXON"] },
  { key: "b0On", label: "B0 non-uniformity", type: "check", when: ["DIXON"] },
  { key: "b0Hz", label: "Peak off-resonance (Hz)", min: RANGES.b0Hz[0], max: RANGES.b0Hz[1], step: 10, when: ["DIXON"] },
  { key: "ETL", label: "Echo train length", min: 2, max: 32, step: 1 },
  { key: "inversion", label: "Inversion", type: "select", when: INVERSION_SEQS,
    options: [["none", "None"], ["IR", "One inversion (FLAIR, STIR)"], ["DIR", "Two inversions (DIR)"]] },
  { key: "TI", label: "TI (ms)", min: RANGES.TI[0], max: RANGES.TI[1], step: 10 },
  { key: "invThick", label: "Inversion thickness (× slice)", min: RANGES.invThick[0], max: RANGES.invThick[1], step: 0.25 },
  { key: "TI1", label: "TI1: first inversion (ms)", min: RANGES.TI1[0], max: RANGES.TI1[1], step: 10 },
  { key: "TI2", label: "TI2: second inversion (ms)", min: RANGES.TI2[0], max: RANGES.TI2[1], step: 10 },
  { key: "matrix", label: "Matrix (square)", type: "select", options: [[32, "32 × 32"], [64, "64 × 64"], [128, "128 × 128"], [256, "256 × 256"]] },
  { key: "fov", label: "FOV (mm)", min: 120, max: 400, step: 10 },
  { key: "bw", label: "Bandwidth (Hz/pixel)", min: 50, max: 3000, step: 10 },
  { key: "sliceMm", label: "Slice (mm)", min: 1, max: 10, step: 0.5 },
  { key: "slices", label: "Slices", min: RANGES.slices[0], max: RANGES.slices[1], step: 1, always: true },
  { key: "gapPct", label: "Slice gap (% of thickness)", min: RANGES.gapPct[0], max: RANGES.gapPct[1], step: 10 },
  { key: "sliceOrder", label: "Slice order", type: "select", options: [["sequential", "Sequential"], ["interleaved", "Interleaved"]] },
  // Auto, 1-4, and a linked protocol's value when it is above 4
  { key: "conc", label: "Concatenations", type: "select", options: (s) => [["auto", "Auto"], ...[1, 2, 3, 4].map((c) => [c, `${c}`]),
    ...(Number.isInteger(s.conc) && s.conc > 4 ? [[s.conc, `${s.conc}`]] : [])] },
  { key: "gMax", label: "Max gradient (mT/m)", type: "select", options: [[20, "20"], [40, "40"], [80, "80"]] },
  { key: "slew", label: "Max slew rate (T/m/s)", type: "select", options: [[70, "70"], [150, "150"], [200, "200"]] },
];

const params = () => explorerParams(state);

// ---- the scan: one sequence per TR, with its k-space samples and path ----
let scan = null;

// Cross-talk of the whole stack, one crossTalk per pass. It does not depend on which pass is shown, so selecting a
// slice in another pass reuses it.
const xtCache = new Map();
function stackXt(P) {
  const key = JSON.stringify([state.seq, { ...P, sel: undefined, pass: undefined, from: undefined }]);
  if (!xtCache.has(key)) {
    if (xtCache.size > 4) xtCache.clear();
    xtCache.set(key, stackCrossTalk(state.seq, P, TISSUE_T1()));
  }
  return xtCache.get(key);
}

function buildScan() {
  const P = params();
  state.sel = clampSel(state.sel, P.slices);
  // single-slice shots for every TR of the pass that holds the selected slice; the full N-block sequence of a TR
  // only when it is shown (kspace/scan.js)
  const { first, eff, N, C, pass, shots, offset, full, scanMs } = buildShots(state.seq, P, state.sel);
  // FSE: the effective TE is the echo that crosses ky = 0 (the same echo number in every train)
  const te = state.seq === "FSE" ? first.info.esp * (eff + 1) : first.te;
  scan = { P, N, C, pass, shots, full, offset, eff, scanMs, nx: P.nx, ny: P.ny, errors: first.errors, info: first.info, te, tr: first.tr };
  scan.xt = N > 1 ? stackXt(P) : null; // steady-state cross-talk between the slices of each pass
  if (state.seq === "DIXON") { // the echoes as played, and which is which: kinds[0] is the first echo's
    scan.echoes = first.info.echoes;
    scan.kinds = P.dixon.TEop < P.dixon.TEip ? ["op", "ip"] : ["ip", "op"];
  }
  loadKspace();
  // largest gradient on each axis over the whole scan, so every TR's diagram uses the same heights
  // (every slice block repeats the single-slice gradients; an inversion's own lobes are not in these shots, and the
  // diagram takes the larger of these peaks and the sequence's own, which is the same in every TR)
  scan.peaks = { x: 0, y: 0, z: 0 };
  for (const s of shots) for (const g of s.seq.events) if (g.kind === "grad") scan.peaks[g.axis] = Math.max(scan.peaks[g.axis], Math.abs(g.amp));
}

// one inversion per slice with several slices (FLAIR, STIR): the neighbours act through their inversions
const invertedStack = (P) => P.inversion === "IR" && (P.slices ?? 1) > 1;
const residualText = (r) => `${r.tissue === "CSF" ? "CSF" : "fat"} ${(r.value * 100).toFixed(0)}%`;

// k-space of the noise-free phantom slice with this sequence's contrast
// Generated is the default; BrainWeb replaces it once its data has loaded (choosePhantom). Every cache that depends on
// the image carries the phantom's source in its key.
let phantom = createPhantom({ seed: 1, sulcalDepthMm: 14 }), phantomSource = "generated";
const kCache = new Map(), K_CACHE = 40; // room for every slice with a small k-space in the strip, and a few settings back
// the contrast model's parameters for this scan (shared by the main image and the strip thumbnails)
function modelParams(P, seq) {
  const name = INVERSION_MODEL[P.inversion] ?? CONTRAST_SEQ[state.seq];
  const [ti1, ti2] = seq.ti ?? [];
  const p = { ...defaultParams(name, "3.0T"), TR: seq.tr, TE: seq.te ?? P.TE, FA: P.flip ?? 90, freqMatrix: P.nx, phaseMatrix: P.ny,
    fovRead: P.fovRead, fovPhase: P.fovPhase, sliceMm: P.sliceMm, ETL: P.ETL ?? 1, TI: ti1 ?? 0, TI1: ti1 ?? 0, TI2: ti2 ?? 0 };
  // Dixon: TE is the in-phase echo (as on the contrast simulator); both echo times as played
  if (name === "Dixon") Object.assign(p, { BW: P.bw, dixAuto: false, TEip: p.TE, TEop: seq.teOp ?? p.TE, fatSat: false });
  return { name, p };
}
function phantomKspace(P, seq, j = state.sel, peek = false) {
  const z = scan.xt ? scan.xt.slices[j].zMm : 14;
  const { name, p } = modelParams(P, seq);
  // this slice's signals: scaled by its neighbours' pulses, or (one inversion per slice) shifted by their inversions
  const lut = sliceLabelSignals(p, scan.xt ? scan.xt.slices[j] : null, invertedStack(P));
  const factors = scan.xt ? lut : null;
  const key = [phantomSource, name, p.TR.toFixed(1), p.TE.toFixed(2), p.FA, p.TI1.toFixed(1), p.TI2.toFixed(1), P.nx, P.fovRead, P.sliceMm, z.toFixed(4), factors ? Array.from(factors, (f) => f.toFixed(6)).join(",") : "-"].join("|");
  if (!kCache.has(key)) {
    if (peek) return null;
    const sampled = sampleSlice(phantom, "axial", z, { nx: P.nx, ny: P.ny, fovRead: P.fovRead, fovPhase: P.fovPhase, thicknessMm: P.sliceMm });
    const v = composeSignal(sampled, lut);
    const K = kspaceOf(v, P.nx, P.ny);
    let max = 0;
    for (let i = 0; i < K.re.length; i++) max = Math.max(max, Math.hypot(K.re[i], K.im[i]));
    if (kCache.size > K_CACHE) kCache.clear();
    kCache.set(key, { ...K, max });
  }
  return kCache.get(key);
}

// The times the contrast model needs for this scan; Dixon: its two echoes as played, by kind.
const dixTe = () => ({ [scan.kinds[0]]: scan.echoes[0], [scan.kinds[1]]: scan.echoes[1] });
const scanTimes = () => (state.seq === "DIXON" ? { tr: scan.tr, te: dixTe().ip, teOp: dixTe().op } : { tr: scan.tr, te: scan.te, ti: scan.info.ti });

// Two-point Dixon: the two echoes of the slice shown, each a complex image with its own k-space, and the B0 map.
// Echo e (0 = first) is of kind scan.kinds[e], at the time actually played (scan.echoes[e]).
function dixonKspaces(P, j = state.sel, peek = false) {
  const z = scan.xt ? scan.xt.slices[j].zMm : 14;
  const te = dixTe(), { p } = modelParams(P, scanTimes());
  const factors = scan.xt ? labelFactors(scan.xt.slices[j].factor) : null;
  const b0Hz = P.b0On ? P.b0Hz : 0;
  const key = ["DIXON", phantomSource, p.TR.toFixed(1), te.op.toFixed(4), te.ip.toFixed(4), p.FA, b0Hz, P.nx, P.fovRead, P.sliceMm, z.toFixed(4), factors ? Array.from(factors, (f) => f.toFixed(6)).join(",") : "-"].join("|");
  if (!kCache.has(key)) {
    if (peek) return null;
    const spec = { nx: P.nx, ny: P.ny, fovRead: P.fovRead, fovPhase: P.fovPhase, thicknessMm: P.sliceMm };
    const sampled = sampleSlice(phantom, "axial", z, spec), shape = sampleB0("axial", z, spec);
    const luts = dixonLuts(p), t = { shiftHz: fatShiftHz(DIXON_FIELD), b0Hz, sigma: 0, seed: 1 };
    const out = { shape: shape[Math.floor(shape.length / 2)] }; // the map's shape inside the field of view
    for (const kind of ["op", "ip"]) {
      if (factors) for (let i = 0; i < luts[kind].length; i++) luts[kind][i] *= factors[i];
      const img = dixonEchoImage(sampled, shape, luts[kind], te[kind], t), K = kspaceOf(img.re, P.nx, P.ny, img.im);
      let max = 0;
      for (let i = 0; i < K.re.length; i++) max = Math.max(max, Math.hypot(K.re[i], K.im[i]));
      out[kind] = { ...K, max };
    }
    if (kCache.size > K_CACHE) kCache.clear();
    kCache.set(key, out);
  }
  return kCache.get(key);
}

// Slice j's k-space at the full matrix, as a list: one, or for Dixon the two echoes in the order played.
// peek: only if it has been computed already (null otherwise), so a redraw never waits for it.
function sliceKspaces(j, peek = false) {
  if (state.seq === "DIXON") { const d = dixonKspaces(scan.P, j, peek); return d && scan.kinds.map((kind) => d[kind]); }
  const K = phantomKspace(scan.P, { tr: scan.tr, te: scan.te, ti: scan.info.ti }, j, peek);
  return K && [K];
}

// The k-space (Dixon: the two k-spaces) of the slice shown.
function loadKspace() {
  if (state.seq === "DIXON") {
    scan.dix = dixonKspaces(scan.P);
    scan.KE = scan.kinds.map((kind) => scan.dix[kind]);
    scan.K = scan.KE[0];
  } else {
    scan.dix = scan.KE = null;
    scan.K = phantomKspace(scan.P, { tr: scan.tr, te: scan.te, ti: scan.info.ti }); // the inversion times actually played
  }
}

// ---- playback state: TR index and time within that TR ----
const play = { shot: 0, t: 0, playing: false, lastT: 0 };
const shotNow = () => scan.full(play.shot); // this TR with every slice block

// The k-space path of a TR as points (the path's corners, see traceTrajectory). With several slices in the TR, slice j
// gets the points of its own part of the TR (from its excitation to the next one), so each k-space draws only its own.
function pathOf(shot, j) {
  const ex = excitesOf(shot.seq.events), span = j !== undefined && ex.length > 1 ? sliceSpan(ex, j) : null;
  if (!span) return shot.path ??= traceTrajectory(shot.seq, 0, shot.activeEnd, shot.prep);
  shot.paths ??= new Map();
  if (!shot.paths.has(j)) shot.paths.set(j, traceTrajectory(shot.seq, Math.max(0, span[0]), Math.min(shot.activeEnd, span[1]), shot.prep));
  return shot.paths.get(j);
}

// slice j's samples taken so far: the single-slice samples, offset to the slice's block in the current TR
// (Dixon: of one echo, 0 or 1; every other sequence has only echo 0). A slice in another pass: an earlier pass is
// finished (everything), a later one has not started (nothing).
function mask(echo = 0, j = state.sel) {
  const m = new Uint8Array(scan.nx * scan.ny), dt = scan.offset(j);
  if (dt === null) return scan.xt.slices[j].pass < scan.pass ? m.fill(1) : m;
  for (let s = 0; s < play.shot; s++) for (const p of scan.shots[s].samples) if (p.echo === echo) m[p.row * scan.nx + p.col] = 1;
  for (const p of scan.shots[play.shot].samples) if (p.echo === echo && p.t + dt <= play.t) m[p.row * scan.nx + p.col] = 1;
  return m;
}

// ---- controls ----
// whether control c is shown for settings s
const shown = (c, s) => (c.when ? c.when.includes(s.seq) : c.always || applies(c.key, s));
// settings s with the slice count on the other side of 1 (the controls the Slices slider can show or hide)
const otherSide = (s) => ({ ...s, slices: (s.slices ?? 1) > 1 ? 1 : 2 });

// Controls that only the slice count hides are built too, hidden, so that dragging the Slices slider across 1 can
// show or hide them (syncControls) without rebuilding the slider being dragged.
function buildControls() {
  const box = $("controls");
  box.innerHTML = "";
  for (const c of CONTROLS) {
    if (!shown(c, state) && !shown(c, otherSide(state))) continue;
    const wrap = document.createElement("div"), id = `k_${c.key}`;
    wrap.dataset.key = c.key;
    wrap.hidden = !shown(c, state);
    const value = c.key === "matrix" ? state.ny : c.key === "conc" ? state.conc ?? "auto" : state[c.key] ?? 0;
    if (c.type === "check") {
      wrap.className = "check";
      wrap.innerHTML = `<input type="checkbox" id="${id}"><label for="${id}">${c.label}</label>`;
      wrap.querySelector("input").checked = !!state[c.key];
      wrap.querySelector("input").addEventListener("change", (e) => set(c.key, e.target.checked));
    } else if (c.type === "select") {
      const options = typeof c.options === "function" ? c.options(state) : c.options;
      wrap.innerHTML = `<label for="${id}">${c.label}</label><select id="${id}">${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>`;
      wrap.querySelector("select").value = value;
      wrap.querySelector("select").addEventListener("change", (e) => set(c.key, e.target.value));
    } else {
      wrap.innerHTML = `<label for="${id}">${c.label} <span class="v" id="${id}V">${value}</span></label>`
        + `<input id="${id}" type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${value}">`;
      wrap.querySelector("input").addEventListener("input", (e) => { $(`${id}V`).textContent = c.digits ? Number(e.target.value).toFixed(c.digits) : e.target.value; set(c.key, Number(e.target.value), false); });
    }
    box.append(wrap);
  }
  syncDixonControls();
}

// Dixon controls that follow other settings: the echo-time sliders show the automatic times and are disabled while
// "automatic" is ticked (their range follows the read-out length); the peak slider is disabled while B0 is uniform.
function syncDixonControls() {
  if (state.seq !== "DIXON" || !$("k_TEop")) return;
  const t = dixonTimes(state), { max } = dixonTeRange(DIXON_FIELD, dixonGeometry(state));
  for (const k of ["TEop", "TEip"]) {
    const el = $(`k_${k}`);
    el.disabled = state.dixAuto !== false;
    el.max = max; el.value = t[k];
    $(`k_${k}V`).textContent = t[k].toFixed(2);
  }
  $("k_b0Hz").disabled = !state.b0On;
}

function syncControls() {
  for (const wrap of $("controls").children) wrap.hidden = !shown(CONTROLS.find((c) => c.key === wrap.dataset.key), state);
  syncDixonControls();
}

function set(key, value, rebuildControls = true) {
  if (key === "seq") state = { ...state, ...DEFAULTS, ...SEQ_DEFAULTS[value], seq: value, invThick: state.invThick, slices: state.slices, gapPct: state.gapPct, sliceOrder: state.sliceOrder, conc: state.conc, sel: state.sel, fov: state.fov, gMax: state.gMax, slew: state.slew, from: undefined };
  else if (key === "dixAuto") { // times set by hand start from the automatic ones, on the sliders' 0.01 ms grid
    if (!value) Object.assign(state, dixonHandTimes(state));
    state.dixAuto = !!value;
  }
  else if (key === "matrix") state.nx = state.ny = Number(value);
  else if (key === "inversion") { state.inversion = value; if (value !== "none") state.TR = Math.max(state.TR, INVERSION_TR[value]); }
  else if (key === "slices") {
    state.slices = Math.max(RANGES.slices[0], Math.min(RANGES.slices[1], Math.round(Number(value))));
    state.sel = selAfterCount(state, state.slices); // the middle slice until the visitor has picked one
  }
  else if (key === "gapPct") state.gapPct = Math.round(Number(value) / 10) * 10;
  else state[key] = typeof value === "string" && !isNaN(value) ? Number(value) : value;
  // Dixon starts at the lowest bandwidth that gives the earliest, closest echo pair on these gradients
  if (key === "seq" && value === "DIXON") state.bw = dixonBw(state);
  if (rebuildControls) buildControls();
  else syncControls(); // a slider: only the slice count changes which controls are shown
  history.replaceState(null, "", `?${toQuery(state)}`); // the address always describes what is shown, so it can be shared
  stop();
  buildScan();
  play.shot = 0; play.t = 0;
  renderAll();
}

// ---- drawing ----
let geom = null;
function diagramWindow() {
  const seq = shotNow().seq;
  if (document.querySelector("input[name=view]:checked").value !== "echo") return { window: [0, seq.tr], note: "" };
  const adcs = seq.events.filter((e) => e.kind === "adc");
  const mine = adcs.filter((a) => (a.slice ?? 0) === state.sel);
  const c = mine.find((a) => a.row === scan.ny / 2) ?? mine[Math.floor(mine.length / 2)];
  const w = Math.max(4 * (c.n / 2 + 1) * c.dwell, 4);
  const row = mine.filter((a) => a.row === c.row); // Dixon reads the line twice: show both echoes
  const window = [Math.max(0, row[0].tc - w), Math.min(seq.tr, row[row.length - 1].tc + w)];
  return { window, note: `Showing ${window[0].toFixed(1)}–${window[1].toFixed(1)} ms around the ${row.length > 1 ? "echoes" : "echo"} of line ${c.row}${scan.xt ? ` of slice ${state.sel + 1}` : ""}.` };
}

// k-spaces the diagram's echoes still need: one slice per frame, then the diagram is drawn again
const echoFill = { queue: [], raf: 0 };
function echoFrame() {
  echoFill.raf = 0;
  const j = echoFill.queue.shift();
  if (j === undefined || !scan.xt || j >= scan.xt.slices.length) return;
  sliceKspaces(j);
  if (echoFill.queue.length) echoFill.raf = requestAnimationFrame(echoFrame);
  else renderDiagram();
}

function renderDiagram() {
  const shot = shotNow(), seq = shot.seq;
  const { window, note } = diagramWindow();
  $("viewNote").textContent = note;
  // received signal: |S| at each sample, from the k-space of the slice that ADC window belongs to (square root so weak
  // echoes stay visible). One scale for the TR: the strongest slice played in it, so a slice with less tissue gives a
  // smaller echo and a slice in air none. Slices not computed yet are drawn flat, computed in the background, then redrawn.
  const mine = scan.KE ?? [scan.K], Kof = new Map(), missing = [];
  for (const p of shot.samples) if (!Kof.has(p.slice)) {
    const Ks = !scan.xt || p.slice === state.sel ? mine : sliceKspaces(p.slice, true);
    if (!Ks) missing.push(p.slice);
    Kof.set(p.slice, Ks);
  }
  let top = 0;
  for (const Ks of Kof.values()) if (Ks) for (const K of Ks) top = Math.max(top, K.max);
  const signal = shot.samples.map((p) => {
    const Ks = Kof.get(p.slice), K = Ks && Ks[p.echo], i = p.row * scan.nx + p.col;
    return { t: p.t, v: K ? Math.sqrt(Math.hypot(K.re[i], K.im[i]) / (top || 1)) : 0 }; // top is 0 when every slice is in air
  });
  echoFill.queue = missing;
  if (missing.length && !echoFill.raf) echoFill.raf = requestAnimationFrame(echoFrame);
  const width = Math.max(700, $("diagram").clientWidth || 1000);
  const opts = { width, rowHeight: 42, window, fontScale: textScale(), scale: $("scale").value, signal, peaks: scan.peaks, ladder: true, readout: true, sliceSelect: true };
  $("diagram").innerHTML = diagramSvg(seq, opts);
  geom = diagramGeometry(seq, opts);
  $("cursor").setAttribute("viewBox", `0 0 ${geom.W} ${geom.H}`);
}

function renderCursor() {
  if (!geom) return;
  const t = play.t;
  $("cursor").innerHTML = (t >= geom.t0 && t <= geom.t1
    ? `<line x1="${geom.X(t).toFixed(1)}" y1="${geom.top - 6}" x2="${geom.X(t).toFixed(1)}" y2="${geom.top + 5 * geom.rowH}" stroke="#7fd8ff" stroke-width="2.5"/>` : "")
    + gpeValueSvg(shotNow().seq, geom, t, textScale()); // this moment's phase encode, under the Gpe label
}

// Dixon draws two of these: each echo's own samples, and the part of the path that belongs to it (`mine(t)`).
// The finished k-space K as colours (one 32-bit pixel per sample), kept for as long as K is.
const tilePics = new WeakMap(), INFERNO_ZERO = new Uint32Array(toInferno(new Float32Array(1)).buffer)[0];
function tilePicture(K) {
  let pic = tilePics.get(K);
  if (!pic) {
    const logs = new Float32Array(K.re.length);
    for (let i = 0; i < logs.length; i++) logs[i] = Math.log1p(Math.hypot(K.re[i], K.im[i]));
    pic = new Uint32Array(toInferno(logs).buffer);
    tilePics.set(K, pic);
  }
  return pic;
}

// `small`: a strip tile (no axis text, a smaller dot). Sets cv.dataset.dot while the dot is drawn.
// j: the slice this k-space belongs to (its own part of the path).
function drawKspace(cv = $("kCanvas"), K = scan.K, m = mask(), mine = () => true, small = false, j = state.sel) {
  const ctx = cv.getContext("2d"), S = cv.width;
  const { nx, ny } = scan, shot = shotNow(), path = pathOf(shot, scan.xt ? j : undefined);
  // scale: the grid plus any excursion of this TR's path (prephasers reach a little past the edge)
  let ext = Math.max(nx, ny) / 2;
  for (let i = 0; i < path.t.length; i++) ext = Math.max(ext, Math.abs(path.kx[i] / scan.info.dkx), Math.abs(path.ky[i] / scan.info.dky));
  const px = (S * 0.46) / ext, c = S / 2;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, S, S);
  // filled k-space (log magnitude), drawn into the grid square
  const logs = small ? null : new Float32Array(nx * ny);
  let taken = 0, img;
  if (small) { // a strip tile: the finished k-space's colours (kept), shown where sampled, so a redraw costs little
    const pic = tilePicture(K), out = new Uint32Array(nx * ny);
    for (let i = 0; i < m.length; i++) if (m[i]) { out[i] = pic[i]; taken++; } else out[i] = INFERNO_ZERO;
    img = new Uint8ClampedArray(out.buffer);
  } else {
    for (let i = 0; i < m.length; i++) if (m[i]) { logs[i] = Math.log1p(Math.hypot(K.re[i], K.im[i])); taken++; }
    img = toInferno(logs);
  }
  cv.dataset.samples = String(taken); // read by the page checks
  cv.dataset.grid = [c - (nx / 2) * px, c - (ny / 2) * px, nx * px, ny * px].map((v) => v.toFixed(1)).join(","); // the sampled box: left, top, width, height
  const off = new OffscreenCanvas(nx, ny);
  off.getContext("2d").putImageData(new ImageData(img, nx, ny), 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, c - (nx / 2) * px, c - (ny / 2) * px, nx * px, ny * px);
  ctx.strokeStyle = "#555"; ctx.lineWidth = 1;
  ctx.strokeRect(c - (nx / 2) * px, c - (ny / 2) * px, nx * px, ny * px);
  ctx.strokeStyle = "#333"; ctx.beginPath(); ctx.moveTo(c, 0); ctx.lineTo(c, S); ctx.moveTo(0, c); ctx.lineTo(S, c); ctx.stroke();
  if (!small) {
    ctx.fillStyle = "#888"; ctx.font = `${Math.round(12 * textScale())}px system-ui`;
    ctx.fillText("kx →", S - 44, c - 6); ctx.fillText("ky ↓", c + 6, 16);
  }
  // this TR's path up to now (points are sample positions are in units of the grid spacing)
  const X = (k) => c + (k / scan.info.dkx) * px, Y = (k) => c + (k / scan.info.dky) * px;
  // a refocusing pulse moves k instantly from k to -k: draw that as a dashed jump, not as part of the path
  const jumps = shot.seq.events.filter((e) => e.kind === "rf" && e.role === "refocus").map((e) => e.center);
  const dashed = [];
  ctx.strokeStyle = "rgba(127,216,255,.9)"; ctx.lineWidth = small ? 2.5 : 1.6; ctx.beginPath();
  let last = null;
  for (let i = 0; i < path.t.length && path.t[i] <= play.t; i++) {
    if (!mine(path.t[i])) { last = null; continue; } // the other echo's part of the path
    const x = X(path.kx[i]), y = Y(path.ky[i]);
    const jumped = i > 0 && jumps.some((tj) => path.t[i - 1] < tj && path.t[i] >= tj);
    if (!last || jumped) { if (last) dashed.push([last, [x, y]]); ctx.moveTo(x, y); } else ctx.lineTo(x, y);
    last = [x, y];
  }
  // the points are the path's corners, so the stretch from the last corner to now is drawn to the exact position
  // (cv.dataset.tip: where the drawn path ends, for the page checks)
  delete cv.dataset.tip;
  if (last && mine(play.t) && play.t > 0 && play.t <= path.t[path.t.length - 1]) {
    const k = shot.prep.kAt(play.t);
    last = [X(k[0]), Y(k[1])]; ctx.lineTo(...last);
    cv.dataset.tip = last.map((v) => v.toFixed(1)).join(",");
  }
  ctx.stroke();
  ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.lineWidth = 1.2;
  for (const [a, b] of dashed) { ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); }
  ctx.restore();
  delete cv.dataset.dot;
  if (!mine(play.t)) return; // the dot is in another slice's k-space, or the other echo's
  const k = shot.prep.kAt(play.t);
  const [dx, dy] = last && play.t > 0 ? [X(k[0]), Y(k[1])] : [c, c];
  ctx.fillStyle = "#7fd8ff"; ctx.strokeStyle = "#fff"; ctx.lineWidth = small ? 2 : 1.5;
  ctx.beginPath(); ctx.arc(dx, dy, small ? 8 : 5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
  cv.dataset.dot = "1";
}

// Several slices in the TR: (t) => t is in slice j's own part of it, from its excitation to the next one. Always true
// with one slice; always false when slice j is not played in this TR (another pass).
function sliceMine(shot, j) {
  const ex = excitesOf(shot.seq.events);
  if (!ex.length) return () => true;
  const span = sliceSpan(ex, j);
  return span ? (t) => t >= span[0] && t < span[1] : () => false;
}

// Dixon: (t) => t is in a second echo's part of the path. After each excitation (every slice of the TR), the first
// echo's part runs to the moment between that slice's two sampling windows, the second from then to the next excitation.
function echoSplit(shot) {
  const ev = shot.seq.events;
  const adcs = ev.filter((e) => e.kind === "adc").sort((a, b) => a.tc - b.tc);
  const excites = ev.filter((e) => e.kind === "rf" && e.role === "excite").map((e) => e.center).sort((a, b) => a - b);
  const spans = []; // [from, to): one per slice excited in this TR
  for (let i = 1; i < adcs.length; i++) if (adcs[i].echo === 1 && adcs[i - 1].echo !== 1) {
    const from = (adcs[i - 1].tc + adcs[i].tc) / 2;
    spans.push([from, excites.find((t) => t > from) ?? Infinity]);
  }
  return (t) => spans.some(([a, b]) => t >= a && t < b);
}

// The large panels: the selected slice's samples, and its path and dot only during its own part of the TR (the other
// slices' paths are in their small k-spaces in the strip). Dixon: one panel per echo; also names the two pictures.
function drawKspaces() {
  const dix = !!scan.KE, own = sliceMine(shotNow(), state.sel);
  $("kpanels").classList.toggle("dixon", dix);
  $("kPanel2").hidden = !dix;
  if (!dix) { $("kTitle").textContent = "K-space: the path so far and the samples taken"; drawKspace($("kCanvas"), scan.K, mask(), own); return; }
  const name = (e) => `Echo ${e + 1}: ${KIND_NAMES[scan.kinds[e]].toLowerCase()}, ${scan.echoes[e].toFixed(2)} ms`;
  $("kTitle").textContent = `${name(0)} (read →)`;
  $("kTitle2").textContent = `${name(1)} (read ←)`;
  const second = echoSplit(shotNow());
  drawKspace($("kCanvas"), scan.KE[0], mask(0), (t) => own(t) && !second(t));
  drawKspace($("kCanvas2"), scan.KE[1], mask(1), (t) => own(t) && second(t));
}

// ---- Dixon images: in-phase, opposed-phase, water, fat, and the B0 map the simulator assumed ----
const KIND_NAMES = { ip: "In-phase", op: "Opposed-phase", water: "Water", fat: "Fat", b0: "B0 map" };
const DIX_KINDS = Object.keys(KIND_NAMES);
let dixView = "ip";
for (const kind of DIX_KINDS) $(`dix_${kind}`).addEventListener("click", () => { dixView = kind; drawRecon(true); refreshStrip(true); });

// The four images from the filled parts of the two k-spaces (m0, m1: echo 1's and echo 2's masks): each echo is rebuilt
// as a complex image, then the two are combined (contrast/dixon.js). KE, kinds and n default to the slice shown.
function dixonCombine(m0, m1, KE = scan.KE, kinds = scan.kinds, n = scan.nx) {
  const c = [reconstructComplex(KE[0], m0, n, n), reconstructComplex(KE[1], m1, n, n)];
  return combineTwoPoint(c[kinds.indexOf("ip")], c[kinds.indexOf("op")]);
}

// The finished Dixon images of the slice shown (cached with its k-spaces, as completeRecon), and the mean water and
// fat signal where the B0 map is strongest, which the page check reads.
function completeDixon() {
  const d = scan.dix;
  if (d.completeShots !== scan.shots) {
    const m = [new Uint8Array(scan.nx * scan.ny), new Uint8Array(scan.nx * scan.ny)];
    for (const shot of scan.shots) for (const p of shot.samples) m[p.echo][p.row * scan.nx + p.col] = 1;
    d.complete = dixonCombine(m[0], m[1]);
    let fat = 0, water = 0, n = 0;
    for (let i = 0; i < d.shape.length; i++) if (d.shape[i] > 0.5) { fat += d.complete.fat[i]; water += d.complete.water[i]; n++; }
    d.frontal = { fat: n ? fat / n : 0, water: n ? water / n : 0 };
    d.completeShots = scan.shots;
  }
  return d.complete;
}

// Shows or hides the image buttons, and marks the one chosen.
function syncDixonBar() {
  const dix = !!scan.KE;
  $("dixonBar").hidden = !dix;
  if (!dix) { $("rTitle").textContent = "Image from the samples taken so far"; return; }
  if (dixView === "b0" && !scan.P.b0On) dixView = "water"; // the map was on show when B0 non-uniformity was switched off
  $("dix_b0").hidden = !scan.P.b0On;
  for (const kind of DIX_KINDS) $(`dix_${kind}`).setAttribute("aria-pressed", kind === dixView);
  $("dixonBar").dataset.view = dixView;
  $("rTitle").textContent = dixView === "b0" ? "B0 map assumed (not measured)" : `${KIND_NAMES[dixView]} image (samples so far)`;
}

function drawDixonRecon(m0, m1, empty) {
  const cv = $("rCanvas"), n = scan.nx * scan.ny;
  const done = completeDixon(), part = empty ? null : dixonCombine(m0, m1);
  // one grey scale for the four images, from the in-phase image; the B0 map runs from -peak (black) to +peak (white)
  const wl = part ? reconWindowLevel(part.ip, done.ip, $("fixedWl").checked) : null;
  const black = () => { const out = new Uint8ClampedArray(n * 4); for (let i = 3; i < out.length; i += 4) out[i] = 255; return out; };
  const rgba = (kind) => {
    if (kind === "b0") return toRgba(Float32Array.from(scan.dix.shape, (v) => v * scan.P.b0Hz), 2 * Math.max(1, scan.P.b0Hz), 0);
    return part ? imageRgba(part[kind], wl) : black();
  };
  const put = (canvas, kind) => { canvas.width = scan.nx; canvas.height = scan.ny; canvas.getContext("2d").putImageData(new ImageData(rgba(kind), scan.nx, scan.ny), 0, 0); };
  put(cv, dixView);
  for (const kind of DIX_KINDS) if (kind !== "b0" || scan.P.b0On) put($(`dix_${kind}`).querySelector("canvas"), kind);
  $("dixonBar").dataset.fatFrontal = scan.dix.frontal.fat.toFixed(5);
  $("dixonBar").dataset.waterFrontal = scan.dix.frontal.water.toFixed(5);
}

let lastRecon = 0, reconCount = -1;
function drawRecon(force = false) {
  syncDixonBar();
  const m = mask(), m1 = scan.KE ? mask(1) : null, count = m.reduce((s, v) => s + v, 0) + (m1 ? m1.reduce((s, v) => s + v, 0) : 0);
  const now = performance.now();
  if (!force && (count === reconCount || now - lastRecon < 120)) return;
  lastRecon = now; reconCount = count;
  if (scan.KE) { drawDixonRecon(m, m1, count === 0); return; }
  const cv = $("rCanvas");
  cv.width = scan.nx; cv.height = scan.ny;
  const ctx = cv.getContext("2d");
  if (count === 0) { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, scan.nx, scan.ny); return; } // nothing acquired yet
  const rec = reconstruct(scan.K, m, scan.nx, scan.ny, 0);
  ctx.putImageData(new ImageData(imageRgba(rec, reconWindowLevel(rec, completeRecon(), $("fixedWl").checked)), scan.nx, scan.ny), 0, 0);
}

// The finished image of the slice shown, with its window and level: every sample this scan acquires. scan.K is a cached
// k-space shared by scans with the same contrast (phantomKspace), so the result is tagged with the shots it was made from
// and rebuilt when they change.
function completeRecon() {
  const K = scan.K;
  if (K.completeShots !== scan.shots) {
    const m = new Uint8Array(scan.nx * scan.ny);
    for (const shot of scan.shots) for (const p of shot.samples) m[p.row * scan.nx + p.col] = 1;
    K.complete = reconstruct(K, m, scan.nx, scan.ny, 0);
    K.completeShots = scan.shots;
  }
  return K.complete;
}

function renderStatus() {
  const shot = shotNow(), n = scan.shots.length;
  $("time").value = Math.round((play.t / shot.seq.tr) * 1000);
  const k = shot.prep.kAt(play.t);
  // one read-out: the TR and its line(s), then the moment within it
  const readout = n > 1 ? trReadout(state.seq, scan.shots[play.shot].rows, play.shot, n, scan.ny) : `TR 1 of 1`;
  $("clock").textContent = `${readout} · t = ${play.t.toFixed(2)} ms · k = (${(k[0] / scan.info.dkx).toFixed(1)}, ${(k[1] / scan.info.dky).toFixed(1)}) Δk`;
  $("play").textContent = play.playing ? "❚❚ Pause" : "▶ Play";
  $("prevTr").disabled = play.shot === 0;
  $("nextTr").disabled = play.shot >= n - 1;
  // with several slices, the k-space and image panels show the selected one: say which
  for (const el of document.querySelectorAll(".kpanels .slice-of")) el.textContent = scan.N > 1 ? ` · slice ${state.sel + 1} of ${scan.N}` : "";
  const jump = $("trJump");
  jump.max = n; jump.value = play.shot + 1; jump.hidden = n <= 1; jump.parentElement.hidden = n <= 1; // the whole TR row, label too
  jump.setAttribute("aria-valuetext", readout); // screen readers hear "TR 65 of 128 · line 64 (centre)", not "65"
  // what the gradients are doing at this moment
  const g = shot.prep.gAt(play.t);
  const active = shot.seq.events.filter((e) => e.kind === "grad" && play.t > e.start && play.t < gradEnd(e)).map((e) => e.label);
  const rf = shot.seq.events.find((e) => e.kind === "rf" && Math.abs(play.t - e.center) <= e.duration / 2);
  const adc = shot.seq.events.find((e) => e.kind === "adc" && Math.abs(play.t - e.tc) <= (e.n / 2 + 0.5) * e.dwell);
  const parts = [];
  if (rf) {
    const where = rf.slice !== undefined ? ` of slice ${rf.slice + 1} (offset ${rf.freqHz.toFixed(0)} Hz)` : "";
    parts.push(rf.role === "excite" ? `RF excitation${where} (${rf.flip}°): k is set to 0`
      : rf.role === "invert" ? `180° inversion pulse${where}: Mz is flipped to −Mz; there is no transverse signal yet, so k is not involved`
        : `180° refocusing pulse${where}: k jumps to −k`);
  }
  if (active.length) parts.push(`gradients on: ${[...new Set(active)].join(", ")} (Gx ${g[0].toFixed(1)}, Gy ${g[1].toFixed(1)}, Gz ${g[2].toFixed(1)} mT/m)`);
  if (adc) parts.push(`ADC sampling line ${adc.row}${adc.slice !== undefined ? ` of slice ${adc.slice + 1}` : ""}`
    + (scan.KE ? ` (echo ${adc.echo + 1}, ${KIND_NAMES[scan.kinds[adc.echo]].toLowerCase()}, read ${adc.dir > 0 ? "left to right" : "right to left"})` : ""));
  $("kNote").textContent = parts.length ? parts.join(" · ") : "No gradients or RF at this moment.";
}

function renderInfo() {
  const i = scan.info, scanSec = scan.scanMs / 1000; // TR x TRs x concatenations
  const items = [
    ["TE", scan.te !== null ? `${scan.te.toFixed(2)} ms` : "—"], ["TR", `${msShown(scan.tr)} ms`],
    ["Readout gradient", `${i.gRead.toFixed(2)} mT/m`], ["Sample spacing", `${(i.dwell * 1000).toFixed(1)} µs`],
    ["Readout duration", `${(i.dwell * i.nx).toFixed(2)} ms`],
  ];
  if (scan.KE) { // Dixon: both echo times as played, and what sets them
    const te = dixTe();
    items.splice(0, 1, ["TE in-phase", `${te.ip.toFixed(2)} ms`], ["TE opposed-phase", `${te.op.toFixed(2)} ms`]);
    items.push(["Minimum echo spacing", `${i.minSpacing.toFixed(2)} ms`], ["Fat–water shift (3 T)", `${fatShiftHz(DIXON_FIELD).toFixed(0)} Hz`]);
  }
  if (i.ti) {
    // inversion times that null a tissue at this TR (3 T relaxation times, as in the contrast simulator)
    const T = tissuesAt("3.0T");
    if (i.ti.length === 1) {
      items.splice(1, 0, ["TI", `${i.ti[0].toFixed(0)} ms`]);
      items.push(["CSF null TI", `${csfNullTi(scan.tr, T.CSF.T1).toFixed(0)} ms`], ["Fat null TI", `${csfNullTi(scan.tr, T.Fat.T1).toFixed(0)} ms`]);
    } else {
      items.splice(1, 0, ["TI1", `${i.ti[0].toFixed(0)} ms`], ["TI2", `${i.ti[1].toFixed(0)} ms`]);
      const wm = dirNullTi2(scan.tr, i.ti[0], T.WM.T1);
      items.push(["WM null TI2", wm ? `${wm.toFixed(0)} ms` : "n/a"]);
    }
    items.push(["Minimum TI", `${i.minTI.toFixed(1)} ms`]);
  }
  if (scan.xt) {
    const N = scan.N, sl = scan.xt.slices[state.sel], th = i.sliceMm, gap = state.gapPct * th / 100;
    const pct = (t) => { const d = (sl.factor[t] - 1) * 100; return `${Math.abs(d) < 0.05 ? "" : d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} %`; };
    items.push(["Slices", `${N} · max ${i.maxSlices} slices per TR`], ["Concatenations", scan.C > 1 ? `${scan.C} (showing pass ${scan.pass + 1})` : "1"],
      ["Slice spacing", `${(th + gap).toFixed(1)} mm`],
      ["Coverage", `${(N * th + (N - 1) * gap).toFixed(1)} mm`], ["Selected slice", `${state.sel + 1}`],
      ["RF offset", `${sl.freqHz.toFixed(0)} Hz`]);
    if (invertedStack(scan.P)) {
      const r = sliceResidual(modelParams(scan.P, { tr: scan.tr, te: scan.te, ti: i.ti }).p, sl), name = r.tissue === "CSF" ? "CSF" : "fat";
      items.push([`Residual ${name}, this slice`, `${(r.value * 100).toFixed(0)} % of its signal without the inversion`], [`Residual ${name}, one slice alone`, `${(r.alone * 100).toFixed(0)} %`]);
    } else for (const t of ["WM", "GM", "CSF"]) items.push([`Cross-talk signal change, ${t}`, pct(t)]);
  }
  if (i.minTE !== undefined) items.push(["Minimum TE", `${i.minTE.toFixed(2)} ms`]);
  if (i.esp !== undefined) items.push(["Echo spacing", `${i.esp.toFixed(2)} ms`]);
  if (scan.eff !== undefined) items.push(["Effective echo", `${scan.eff + 1} of ${state.ETL}`]);
  items.push(["TRs to fill k-space", `${scan.shots.length}`], ["Scan time", `${Math.floor(scanSec / 60)}:${String(Math.round(scanSec % 60)).padStart(2, "0")}${scan.C > 1 ? ` (TR × TRs × ${scan.C} concatenations)` : ""}`]);
  $("info").innerHTML = items.map(([k, v]) => `<span>${k} <b>${v}</b></span>`).join("");
  const multiInv = (state.slices ?? 1) > 1 && INVERSION_SEQS.includes(state.seq) ? state.inversion ?? "none" : "none";
  const note = multiInv === "DIR" ? `<div class="info">Two inversions (DIR) are off with more than one slice: that is not modelled yet. One inversion (FLAIR, STIR) is.</div>`
    : multiInv === "IR" ? `<div class="info">Every slice has its own inversion, one TI before its read-out. While a slice waits out its TI, the inversions and read-outs of other slices are played. `
      + `An inversion thicker than the slice also inverts part of its neighbours, which spoils their null: compare the residual under each slice, then try more concatenations, a wider gap or a thinner inversion.</div>` : "";
  const fieldNote = state.field ? ` The contrast simulator was set to ${state.field.replace("T", " T")}; the explorer uses tissue values for 3 T, so its signals and residuals differ from that page's.` : "";
  const from = state.from ? `<div class="info">Opened from the contrast simulator (${state.from}) with its settings. ${contrastNote(state.from)}${fieldNote}</div>` : "";
  const passes = (i.messages ?? []).map((m) => `<div class="info">${m}.</div>`).join("");
  $("passNote").textContent = scan.C > 1 ? `Pass ${scan.pass + 1} of ${scan.C} · slices played in the order ${[...i.slices].sort((a, b) => a.acq - b.acq).map((s) => s.index + 1).join(", ")} (neighbouring slices go to ${scan.C === 2 ? "the other pass" : "other passes"})` : "";
  $("passNote").hidden = scan.C <= 1;
  $("restartScan").hidden = scan.C <= 1; // with several passes Reset restarts the pass shown, Restart scan the whole scan
  $("reset").textContent = scan.C > 1 ? "Reset pass" : "Reset";
  $("reset").title = scan.C > 1 ? "Back to the first TR of the pass shown" : "";
  $("passEndWrap").hidden = scan.C <= 1; // playing through the passes only means something when there are several
  $("passEnd").value = state.allPasses ? "all" : "stop";
  renderDixNote();
  // a slice in air (the ends of a tall stack): say why the panels are empty and what to do
  const air = emptySliceNote((scan.KE ?? [scan.K]).every((K) => !(K.max > 0)), state.sel, scan.N);
  const empty = air ? `<div class="info" id="emptySlice">${air}</div>` : "";
  $("messages").innerHTML = note + from + passes + empty + scan.errors.map((e) => `<div class="alert">${e}. ${errorNote(e)}</div>`).join("");
}

// Dixon: why these echo times, what the two k-spaces are, and what B0 does to the result.
function renderDixNote() {
  const el = $("dixNote");
  el.hidden = !scan.KE;
  if (!scan.KE) return;
  const g = dixonGeometry(state), lim = dixonLimits(g), shift = fatShiftHz(DIXON_FIELD), half = 500 / shift, cycle = 2 * half;
  const best = dixonBest(DIXON_FIELD, g), dTE = Math.abs(scan.echoes[1] - scan.echoes[0]), pct = (v) => `${(100 * v).toFixed(0)} %`;
  const isBest = Math.abs(scan.echoes[0] - best.k1 * half) < 1e-6 && Math.abs(scan.echoes[1] - best.k2 * half) < 1e-6;
  let text = `At 3 T fat precesses ${shift.toFixed(0)} Hz slower than water, so the two are opposed every ${cycle.toFixed(2)} ms starting at ${half.toFixed(2)} ms, `
    + `and in phase at multiples of ${cycle.toFixed(2)} ms. With these gradients, at ${state.bw} Hz/pixel the first echo can be no earlier than ${lim.minTE.toFixed(2)} ms `
    + `and the two echoes no closer than ${lim.minSpacing.toFixed(2)} ms. `;
  if (state.dixAuto !== false && !isBest) text += `At ${best.BW} Hz/pixel the pair would be the earliest and closest these gradients can play. `;
  text += "Each TR reads the same line twice: left to right for the first echo, then right to left for the second, because the read-out gradient is reversed. "
    + "Water = |in-phase + opposed-phase| / 2 and fat = |in-phase − opposed-phase| / 2, after the phase of the in-phase echo has been removed from both, "
    + "so the water and fat images exist only once both echoes have data. ";
  if (dTE > 0) {
    text += `The method assumes a uniform B0. With these echoes (${dTE.toFixed(2)} ms apart), an off-resonance of ${(250 / dTE).toFixed(0)} Hz puts a water pixel equally `
      + `into both images, and ${(500 / dTE).toFixed(0)} Hz swaps water and fat completely. `;
    if (scan.P.b0On) {
      const l = leak(scan.P.b0Hz, dTE);
      text += `At the present peak of ${scan.P.b0Hz} Hz (above the frontal sinus) a water pixel shows ${pct(l.water)} of its signal in the water image and ${pct(l.fat)} in the fat image.`;
    } else text += "Tick “B0 non-uniformity” to see this.";
  }
  el.textContent = text;
}

function renderFrame(forceRecon = false) {
  renderCursor(); drawKspaces(); drawRecon(forceRecon); renderStatus(); refreshStrip(); drawTiles(forceRecon);
}
function renderAll() {
  tiles.set = []; tiles.now = undefined; tiles.queue = []; // the strip is rebuilt below: its small k-spaces are the old scan's
  renderInfo(); renderDiagram(); renderFrame(true); drawProfiles(); buildStrip();
}
// ---- slice-profile panel (only with more than one slice) ----
function drawProfiles() {
  const panel = $("profilePanel");
  panel.hidden = !scan.xt || typeof Plotly === "undefined"; // without Plotly (CDN down) the strip still works
  if (panel.hidden) return;
  // the shown pass: its slices' profiles and the selected slice's Mz (slices in other passes do not act on it)
  const px = scan.xt.passes[scan.pass], members = px.slices, N = members.length, sel = state.sel, th = scan.info.sliceMm, tissue = $("profileTissue").value;
  const me = members.findIndex((s) => s.index === sel), other = scan.C > 1 ? "Other slices in this pass" : "Other slices";
  const traces = [];
  // legend: the selected slice, one entry for the other slices, one for the refocusing profiles, and Mz
  const firstOther = me === 0 ? 1 : 0;
  for (let j = 0; j < N; j++) {
    const n = members[j].index + 1;
    traces.push({ x: px.z, y: px.profiles.excite[j], mode: "lines", name: j === me ? `Slice ${n} (selected)` : other,
      legendgroup: j === me ? "sel" : "other", showlegend: j === me || j === firstOther,
      line: { color: COLORS.gold, width: j === me ? 3 : 1 }, opacity: j === me ? 1 : 0.7, hovertemplate: `Slice ${n}: |Mxy| %{y:.2f} at %{x:.1f} mm<extra></extra>` });
  }
  const refocus = px.profiles.refocus;
  for (let j = 0; j < refocus.length; j++) {
    traces.push({ x: px.z, y: Array.from(refocus[j], (zz) => (1 - zz) / 2), mode: "lines", name: "Refocusing", legendgroup: "refocus", showlegend: j === 0,
      line: { color: COLORS.red, width: j === me ? 2 : 1, dash: "dash" }, opacity: j === me ? 1 : 0.6, hovertemplate: `Slice ${members[j].index + 1} refocusing: %{y:.2f} at %{x:.1f} mm<extra></extra>` });
  }
  traces.push({ x: px.z, y: members[me].mzBefore[tissue], mode: "lines", name: `Mz just before slice ${sel + 1}'s excitation`,
    line: { color: COLORS.blue, width: 2.5 }, hovertemplate: "Mz %{y:.2f} at %{x:.1f} mm<extra></extra>" });
  // every slice of the stack as a band; those in other passes fainter
  const shapes = scan.xt.slices.filter((s) => s.zMm >= px.z[0] && s.zMm <= px.z[px.z.length - 1]).map((s) => ({ type: "rect", xref: "x", yref: "paper",
    x0: s.zMm - th / 2, x1: s.zMm + th / 2, y0: 0, y1: 1, line: { width: 0 }, layer: "below",
    fillcolor: s.index === sel ? "rgba(255,215,0,0.12)" : s.pass === scan.pass ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.02)" }));
  draw("profilePlot", traces, layout({
    xaxis: axisStyle({ title: { text: "Position along the slice direction (mm)" } }),
    // with one inversion per slice, Mz before the excitation can be negative (short TI): show the whole range and a zero line
    yaxis: axisStyle({ title: { text: "Mz, or |Mxy| after the pulse" }, range: invertedStack(scan.P) ? [-1.05, 1.1] : [-0.05, 1.1],
      zeroline: invertedStack(scan.P), zerolinecolor: "#888" }),
    shapes, legend: { orientation: "h", x: 0, y: 1.02, yanchor: "bottom", bgcolor: "rgba(26,26,26,0.85)", font: { size: 10 } },
    margin: { l: 56, r: 14, t: 56, b: 44 },
  }));
  const el = $("profilePlot");
  if (!el._clickWired) {
    el._clickWired = true;
    el.on("plotly_click", (e) => {
      const p = e.points?.[0], px = scan.xt?.passes[scan.pass];
      if (!px || !p || p.curveNumber >= px.profiles.excite.length + px.profiles.refocus.length) return;
      const N2 = px.slices.length;
      selectSlice(px.slices[p.curveNumber < N2 ? p.curveNumber : p.curveNumber - N2].index, false, true);
    });
  }
}
$("profileTissue").addEventListener("change", drawProfiles);


// ---- slice strip (only with more than one slice): every slice's image, filled in a few thumbnails per frame ----
// one thumbnail sample cache per phantom, so a switch never shows another phantom's slices
const stripCaches = {};
const stripCacheFor = (source, ph) => stripCaches[source] ??= createSampleCache((z, th, fov, m) =>
  sampleSlice(ph, "axial", z, { nx: m, ny: m, fovRead: fov[0], fovPhase: fov[1], thicknessMm: th }));
const K_SLICE_CAP = 12; // slices that get small k-spaces in the strip, at most (Dixon has two per slice, so up to 24 diagrams)
// which slices have small k-spaces ([lo, hi)), those still to draw, the TR they were drawn for and the slice playing then
const tiles = { set: [], queue: [], raf: 0, shot: -1, now: undefined };
const strip = { queue: [], key: null, K: [], mask: null, lut: null, wl: null, refP99: -1, drawn: new Set(), m: 0, raf: 0, cache: stripCacheFor("generated", phantom) };

function buildStrip() {
  const el = $("strip");
  $("stripPanel").hidden = !scan.xt;
  strip.queue = []; strip.key = null; strip.K = []; strip.mask = null; strip.wl = null; strip.refP99 = -1; strip.drawn.clear();
  if (!scan.xt) { el.innerHTML = ""; return; }
  const P = scan.P, N = scan.xt.slices.length, m = thumbMatrix(P.ny);
  const { p } = modelParams(P, scanTimes());
  strip.m = m;
  strip.p = p; strip.inverted = invertedStack(P);
  strip.lut = labelSignals(computeModel(p), p);
  if (strip.cache.size > 80) strip.cache.clear();
  // One window/level for every thumbnail, so a slice that loses signal looks dimmer. It comes from the brightest
  // slice without cross-talk (highest 99th percentile), found as the thumbnails are sampled (renderThumb).
  el.innerHTML = "";
  for (let j = 0; j < N; j++) {
    const fig = document.createElement("figure");
    fig.dataset.j = j;
    fig.innerHTML = `<canvas class="thumb" width="${m}" height="${m}"></canvas><figcaption></figcaption>`;
    fig.addEventListener("click", () => selectSlice(j, false, true));
    el.appendChild(fig);
  }
  tiles.set = []; tiles.now = undefined;
  markStrip();
  refreshStrip(true);
}

// ---- a small live k-space under each slice's thumbnail (Dixon: two), for the slices nearest the selected one ----
const TILE_PX = 224; // drawn at twice the 112 px they are shown at

// Give the slices in the window their canvases and take them from the others; says what they are under the strip.
function layoutTiles() {
  const N = scan.xt.slices.length, echoes = scan.KE ? 2 : 1, cap = K_SLICE_CAP;
  const set = kspaceSlices(scan.xt.slices, state.sel, cap), byPass = N > cap && scan.C > 1;
  $("stripKNote").textContent = (echoes === 2
    ? "The two small k-spaces under each image are that slice's own (echo 1 above echo 2): they fill, and show the path and the dot, only while that slice is being played (gold outline)."
    : "The small k-space under each image is that slice's own: it fills, and shows the path and the dot, only while that slice is being played (gold outline).");
  // why some slices have none: said above the strip, where it is seen
  $("stripWindowNote").hidden = N <= cap;
  $("stripWindowNote").textContent = (echoes === 2 ? `The page draws small k-spaces for at most ${cap} slices (${2 * cap} with Dixon's two echoes), so they are shown`
    : `The page draws at most ${cap} small k-spaces, so they are shown`) + ` for the selected slice and its ${cap - 1} nearest neighbours. Click a slice to move them.`;
  // several passes: the slices of the pass shown, the only ones that fill while it plays
  if (byPass) $("stripWindowNote").textContent = (echoes === 2 ? `The page draws small k-spaces for at most ${cap} slices (${2 * cap} with Dixon's two echoes).` : `The page draws at most ${cap} small k-spaces.`)
    + ` With several passes they are shown for the slices of the pass being played (pass ${scan.pass + 1})`
    + (scan.xt.slices.filter((s) => s.pass === scan.pass).length > cap ? `: the selected slice and its ${cap - 1} nearest slices in that pass.` : ".");
  const have = $("strip").querySelector("canvas.ktile");
  if (set.join() === tiles.set.join() && have && $("strip").children[set[0]].querySelectorAll("canvas.ktile").length === echoes) return;
  tiles.set = set;
  for (const fig of $("strip").children) {
    const j = Number(fig.dataset.j), want = set.includes(j) ? echoes : 0, got = fig.querySelectorAll("canvas.ktile");
    if (got.length === want) continue;
    for (const c of got) c.remove();
    for (let e = 0; e < want; e++) {
      const c = document.createElement("canvas");
      c.className = "ktile"; c.width = c.height = TILE_PX; c.dataset.echo = e;
      fig.appendChild(c); // under the caption, so every caption sits directly under its image
    }
  }
  drawTiles(true);
}

// slice j's small k-space(s): its own samples so far, and its path and dot during its own part of the TR
function renderTile(j) {
  const fig = $("strip").children[j], cvs = fig ? fig.querySelectorAll("canvas.ktile") : [];
  // (the strip can be a step behind the scan while the settings change: never draw a slice or an echo that is not there)
  if (!scan.xt || j >= scan.xt.slices.length || cvs.length !== (scan.KE ? 2 : 1)) return;
  const shot = shotNow(), own = sliceMine(shot, j), Ks = sliceKspaces(j);
  if (Ks.length === 1) { drawKspace(cvs[0], Ks[0], mask(0, j), own, true, j); return; }
  const second = echoSplit(shot);
  drawKspace(cvs[0], Ks[0], mask(0, j), (t) => own(t) && !second(t), true, j);
  drawKspace(cvs[1], Ks[1], mask(1, j), (t) => own(t) && second(t), true, j);
}

// Every frame: redraw the small k-spaces of the slice being played and of the one played just before (its dot goes),
// and mark the playing slice's figure. When the TR or the settings have changed, queue all of them a few per frame.
function drawTiles(force = false) {
  if (!scan.xt || !$("strip").children.length) return;
  const now = playingSlice(excitesOf(shotNow().seq.events), play.t);
  if (now !== tiles.now || force) for (const fig of $("strip").children) fig.classList.toggle("now", Number(fig.dataset.j) === now);
  const inWin = (j) => j !== undefined && tiles.set.includes(j);
  if (force || play.shot !== tiles.shot) {
    tiles.shot = play.shot;
    tiles.queue = [...tiles.set].sort((a, b) => (b === state.sel) - (a === state.sel));
  }
  for (const j of new Set([now, tiles.now])) if (inWin(j)) { renderTile(j); tiles.queue = tiles.queue.filter((k) => k !== j); }
  tiles.now = now;
  if (tiles.queue.length && !tiles.raf) tiles.raf = requestAnimationFrame(tileFrame);
}

function tileFrame() {
  tiles.raf = 0;
  pump(tiles.queue, renderTile, 40);
  if (tiles.queue.length) tiles.raf = requestAnimationFrame(tileFrame);
}

// signed WM change and acquisition order under each thumbnail; outline the selected slice
function markStrip() {
  const note = $("passOrderNote");
  note.hidden = !scan.xt || scan.C <= 1;
  note.textContent = (scan.C === 2 ? "On a scanner the passes run one after another: pass 1 is complete before pass 2 starts."
    : "On a scanner the passes run one after another: each is complete before the next starts.")
    + (state.allPasses ? ` This page is showing pass ${scan.pass + 1}; ${scan.pass < scan.C - 1 ? "Play carries on through the remaining passes" : "Play stops at the end of this pass, the last"}.`
      : ` This page plays one pass at a time: pass ${scan.pass + 1}, which holds the selected slice. Click a slice in another pass to play that pass, or set "At the end of a pass" to "continue to the next pass".`);
  if (!scan.xt) return;
  $("stripLabelNote").textContent = strip.inverted
    ? "Labels give the slice number, its place in the acquisition order and the residual signal of the nulled tissue (CSF or fat), as a percentage of that tissue's full signal: the neighbours' inversions raise it."
    : "Labels give the slice number, its place in the acquisition order and the white-matter signal change.";
  for (const fig of $("strip").children) {
    const j = Number(fig.dataset.j), sl = scan.xt.slices[j], d = (sl.factor.WM - 1) * 100;
    // one inversion per slice: how much of the nulled tissue this slice still shows; otherwise the signed WM change
    const effect = strip.inverted ? residualText(sliceResidual(strip.p, sl)) : `WM ${Math.abs(d) < 0.05 ? "" : d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}%`;
    const where = scan.C > 1 ? `P${sl.pass + 1} #${sl.acq + 1}` : `#${sl.acq + 1}`;
    // a slice in another pass: passes run one after another, so an earlier one is finished and a later one not started
    const passState = scan.C > 1 && sl.pass !== scan.pass ? `pass ${sl.pass + 1} · ${sl.pass < scan.pass ? "done" : "not started"}` : "";
    const cap = fig.querySelector("figcaption");
    // three parts, so the signal change never breaks inside ("WM −2.3" then a lone "%"); fitCaptions picks one line or two
    const part = (cls, text) => { const s = document.createElement("span"); s.className = cls; s.textContent = text; return s; };
    cap.replaceChildren(part("cap-where", `S${j + 1} · ${where}`), part("cap-sep", " · "), part("cap-val", effect));
    if (passState) { const s = document.createElement("span"); s.className = "pass-state"; s.textContent = passState; cap.append(s); }
    fig.classList.toggle("sel", j === state.sel);
    fig.classList.toggle("other", sl.pass !== scan.pass); // in another pass: not played in the TRs shown
    fig.title = sl.pass === scan.pass ? "" : sl.pass < scan.pass ? `Pass ${sl.pass + 1}: acquired before this pass` : `Pass ${sl.pass + 1}: acquired after this pass`;
  }
  fitCaptions();
  layoutTiles(); // the window follows the selected slice
}

// Captions are one line ("S9 · #5 · WM −1.9%") when every one of them fits, otherwise two lines for all of them: the place,
// then the signal change. With several passes the place is longer ("S10 · P1 #4"), so it is always two lines.
function fitCaptions() {
  const el = $("strip");
  el.classList.toggle("two-line", !!scan.xt && scan.C > 1);
  if (el.classList.contains("two-line")) return;
  const wraps = (cap) => { const w = cap.querySelector(".cap-where"), v = cap.querySelector(".cap-val");
    return !!w && !!v && (w.getClientRects().length > 1 || v.getBoundingClientRect().top >= w.getBoundingClientRect().bottom - 1) && w.getClientRects().length > 0; };
  el.classList.toggle("two-line", [...el.querySelectorAll("figcaption")].some(wraps));
}

// queue every thumbnail again when the acquired rows have changed (a TR boundary, Fill all, Reset)
function refreshStrip(force = false) {
  if (!scan.xt) return;
  const key = play.shot * 2 + (play.t >= shotNow().seq.tr ? 1 : 0);
  if (!force && key === strip.key) return;
  strip.key = key;
  strip.mask = thumbMask();
  // slices in other passes: an earlier pass is finished, a later one not started
  strip.done = new Uint8Array(strip.m * strip.m).fill(1); strip.none = new Uint8Array(strip.m * strip.m);
  // the selected slice first: usually inside the head, so the window rarely has to change during the fill
  strip.queue = [state.sel, ...Array.from({ length: scan.xt.slices.length }, (_, j) => j).filter((j) => j !== state.sel)];
  if (!strip.raf) strip.raf = requestAnimationFrame(stripFrame);
}

function stripFrame() {
  strip.raf = 0;
  pump(strip.queue, renderThumb, 40);
  if (strip.queue.length) strip.raf = requestAnimationFrame(stripFrame);
}

// rows taken so far, as thumbnail rows (every slice is read on the same phase-encode rows each TR)
function thumbMask() {
  const ny = scan.ny, m = strip.m, out = new Uint8Array(m * m), taken = new Uint8Array(ny);
  // (single-slice times; this is only called at the start or end of a TR, where every slice has the same rows)
  for (let s = 0; s < play.shot; s++) for (const p of scan.shots[s].samples) taken[p.row] = 1;
  for (const p of scan.shots[play.shot].samples) if (p.t <= play.t) taken[p.row] = 1;
  for (let r = 0; r < ny; r++) {
    const t = taken[r] ? thumbRow(r, ny, m) : -1;
    if (t >= 0) out.fill(1, t * m, (t + 1) * m);
  }
  return out;
}

function renderThumb(j) {
  const fig = $("strip").children[j];
  if (!fig || !strip.lut) return;
  const P = scan.P, m = strip.m, sl = scan.xt.slices[j];
  if (!strip.K[j]) { // the thumbnail's k-space does not depend on how much has been acquired
    const sampled = strip.cache.get(sl.zMm, P.sliceMm, [P.fovRead, P.fovPhase], m);
    if (scan.KE) { // Dixon: the two echoes of this slice, in the order played
      const shape = sampleB0("axial", sl.zMm, { nx: m, ny: m, fovRead: P.fovRead, fovPhase: P.fovPhase });
      const luts = dixonLuts(strip.p), f = labelFactors(sl.factor), t = { shiftHz: fatShiftHz(DIXON_FIELD), b0Hz: P.b0On ? P.b0Hz : 0, sigma: 0, seed: 1 };
      strip.K[j] = scan.kinds.map((kind) => {
        const lut = luts[kind].map((v, i) => v * f[i]);
        const img = dixonEchoImage(sampled, shape, lut, kind === "ip" ? strip.p.TEip : strip.p.TEop, t);
        return kspaceOf(img.re, m, m, img.im);
      });
    } else strip.K[j] = kspaceOf(composeSignal(sampled, sliceLabelSignals(strip.p, sl, strip.inverted)), m, m);
    // a brighter isolated slice than any so far sets the shared window; redraw the thumbnails drawn with the old one
    const alone = composeSignal(sampled, strip.lut), p99 = percentile99(alone);
    if (p99 > strip.refP99) {
      strip.refP99 = p99;
      const wl = autoWindowLevelObject(alone);
      strip.wl = { window: Math.max(wl.window, 0.25 * p99, 1e-6), level: wl.level }; // floor: never a near-zero window
      for (const k of strip.drawn) if (!strip.queue.includes(k)) strip.queue.push(k);
      strip.drawn.clear();
    }
  }
  const mk = sl.pass === scan.pass ? strip.mask : sl.pass < scan.pass ? strip.done : strip.none;
  // Dixon: the kind of image chosen with the buttons (in-phase while the B0 map is chosen)
  const rec = scan.KE ? dixonCombine(mk, mk, strip.K[j], scan.kinds, m)[dixView === "b0" ? "ip" : dixView] : reconstruct(strip.K[j], mk, m, m, 0);
  fig.querySelector("canvas.thumb").getContext("2d").putImageData(new ImageData(imageRgba(rec, strip.wl), m, m), 0, 0);
  strip.drawn.add(j);
}

function percentile99(values) {
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(0.99 * sorted.length))];
}

// grey levels of a reconstruction; all black when it is all zero (a slice in air, or nothing acquired)
function imageRgba(rec, wl) {
  let max = 0;
  for (const v of rec) if (v > max) max = v;
  if (!(max > 0)) { const out = new Uint8ClampedArray(rec.length * 4); for (let i = 3; i < out.length; i += 4) out[i] = 255; return out; }
  return toRgba(rec, wl.window, wl.level);
}

// choose which slice's k-space and image are shown (no new sequence or cross-talk calculation)
// keepPlaying: playback has reached the end of a pass and carries on in the pass that holds slice j
// picked: the visitor chose it (a click), so it is kept when the number of slices changes and named in the address
function selectSlice(j, keepPlaying = false, picked = false) {
  state.sel = clampSel(j, scan.N);
  if (picked) state.selPicked = true;
  history.replaceState(null, "", `?${toQuery(state)}`);
  if (!keepPlaying) stop();
  if (scan.xt && scan.xt.slices[state.sel].pass !== scan.pass) { // another pass: its own sequence (cross-talk is cached)
    buildScan(); play.shot = 0; play.t = 0; play.lastT = 0; renderAll(); return; // lastT: the rebuild is not playing time
  }
  loadKspace();
  renderInfo(); renderDiagram(); renderFrame(true); drawProfiles(); markStrip();
}

// ---- playback ----
function skipIdle(shot, t) {
  if (!geom || geom.t0 !== 0) return t; // only in the whole-TR view, where the breaks are known
  const seg = geom.axis.segments.find((s) => s.compressed && t >= s.t0 && t < s.t1);
  return seg ? seg.t1 : t;
}

// ms of this TR that playback actually shows: the skipped breaks do not count
function playedMs(shot) {
  if (!geom || geom.t0 !== 0) return shot.activeEnd;
  return geom.axis.segments.filter((s) => !s.compressed && s.t0 < shot.activeEnd)
    .reduce((sum, s) => sum + Math.min(s.t1, shot.activeEnd) - s.t0, 0) || shot.activeEnd;
}

// With "continue to the next pass" chosen: the slice to show in the pass after the one shown (null: stop here).
const passAfter = () => (state.allPasses && scan.C > 1 && scan.xt ? passSlice(scan.xt.slices, scan.pass + 1, !!state.selPicked) : null);

function advance(dtSec) {
  const sp = $("speed").value, shot = shotNow();
  if (sp === "real") play.t += dtSec * 1000; // every millisecond, waits included
  else {
    const rate = sp === "tr1" ? playedMs(shot) : sp === "tr10" ? 10 * playedMs(shot) : Number(sp); // ms of sequence per second
    play.t = skipIdle(shot, play.t + dtSec * rate);
    if (play.t >= shot.activeEnd) play.t = shot.seq.tr; // nothing else happens in this TR
  }
  if (play.t >= shot.seq.tr) {
    if (play.shot < scan.shots.length - 1) { play.shot++; play.t = 0; renderDiagram(); }
    else {
      play.t = shot.seq.tr;
      const next = passAfter(); // playing through every pass: the next pass's slice (passSlice), as if it had been selected
      if (next !== null) selectSlice(next, true);
      else play.playing = false;
    }
  }
}

function tick(time) {
  if (!play.playing) return;
  const dt = play.lastT ? Math.min(0.1, (time - play.lastT) / 1000) : 0;
  play.lastT = time;
  advance(dt);
  renderFrame();
  if (play.playing) requestAnimationFrame(tick);
  else { renderFrame(true); updateSeqHint(); }
}

function stop() { play.playing = false; updateSeqHint(); }

// while it plays, point back to the sequence diagram if it has scrolled out of view: visitors watching k-space fill may
// not know the diagram above is playing in step with it
// "Got it" hides it for good in this browser; storage can be missing or blocked, so fall back to this visit only
let diagramInView = true, seqHintOff = false;
try { seqHintOff = localStorage.getItem("kx.seqHintOff") === "1"; } catch { /* no storage: show it this visit */ }
function updateSeqHint() { $("seqHint").hidden = seqHintOff || !(play.playing && !diagramInView); }
new IntersectionObserver(([e]) => { diagramInView = e.isIntersecting; updateSeqHint(); }, { threshold: 0.15 }).observe($("diagramPanel"));
$("seqHintShow").addEventListener("click", () => $("diagramPanel").scrollIntoView({ behavior: "smooth", block: "start" }));
$("seqHintOk").addEventListener("click", () => {
  seqHintOff = true; updateSeqHint();
  try { localStorage.setItem("kx.seqHintOff", "1"); } catch { /* fine: hidden for this visit */ }
});

$("play").addEventListener("click", () => {
  if (play.playing) { stop(); renderStatus(); return; }
  if (play.shot >= scan.shots.length - 1 && play.t >= shotNow().seq.tr) {
    // at the end: play this pass again, or with "continue" chosen go on to the next pass (after the last one, pass 1)
    const next = state.allPasses && scan.C > 1 && scan.xt ? passAfter() ?? passSlice(scan.xt.slices, 0, !!state.selPicked) : null;
    if (next !== null && scan.xt.slices[next].pass !== scan.pass) selectSlice(next);
    else { play.shot = 0; play.t = 0; renderDiagram(); }
  }
  play.playing = true; play.lastT = 0; updateSeqHint();
  requestAnimationFrame(tick);
});
$("passEnd").addEventListener("change", () => {
  if ($("passEnd").value === "all") state.allPasses = true; else delete state.allPasses;
  history.replaceState(null, "", `?${toQuery(state)}`);
  markStrip();
});
$("reset").addEventListener("click", () => { stop(); play.shot = 0; play.t = 0; renderDiagram(); renderFrame(true); });
// the whole scan again: pass 1 from its first TR, on that pass's middle slice (its first played slice once the visitor
// has picked one); the large panels show the selected slice
$("restartScan").addEventListener("click", () => {
  const first = scan.xt ? passSlice(scan.xt.slices, 0, !!state.selPicked) : null;
  if (first === null) return;
  selectSlice(first); // stops playback; rebuilds when the slice is in another pass
  play.shot = 0; play.t = 0; renderDiagram(); renderFrame(true);
});
$("prevTr").addEventListener("click", () => { stop(); play.shot = Math.max(0, play.shot - 1); play.t = 0; renderDiagram(); renderFrame(true); });
$("trJump").addEventListener("input", () => { stop(); play.shot = Math.min(scan.shots.length - 1, Math.max(0, $("trJump").value - 1)); play.t = 0; renderDiagram(); renderFrame(true); });
$("nextTr").addEventListener("click", () => { stop(); play.shot = Math.min(scan.shots.length - 1, play.shot + 1); play.t = 0; renderDiagram(); renderFrame(true); });
$("fillAll").addEventListener("click", () => { stop(); play.shot = scan.shots.length - 1; play.t = shotNow().seq.tr; renderDiagram(); renderFrame(true); });
$("time").addEventListener("input", () => { stop(); play.t = (Number($("time").value) / 1000) * shotNow().seq.tr; renderFrame(true); });
for (const el of document.querySelectorAll("input[name=view]")) el.addEventListener("change", () => { renderDiagram(); renderCursor(); });
$("scale").addEventListener("change", () => { renderDiagram(); renderCursor(); });
$("fixedWl").addEventListener("change", () => drawRecon(true));
window.addEventListener("resize", () => { renderDiagram(); renderCursor(); });
window.addEventListener("textsizechange", () => { renderDiagram(); renderFrame(true); fitCaptions(); });

// ---- phantom choice: Generated, or BrainWeb when its data file is present ----
let wantedPhantom = ""; // the newest choice; a slower, older load is ignored
function setBwStatus(text) { $("bwStatus").textContent = text; $("bwStatus").hidden = !text; }
function choosePhantom() {
  const source = $("phantomSrc").value;
  wantedPhantom = source;
  if (source === phantomSource) { setBwStatus(""); return; } // back to what is drawn: drop any load in flight
  if (ATLASES[source]) setBwStatus(`Loading ${ATLASES[source].title} anatomy…`);
  makePhantom(source, { rootUrl: "../", seed: 1, sulcalDepthMm: 14 }).then((p) => {
    if (source !== wantedPhantom) return;
    phantom = p; phantomSource = source;
    strip.cache = stripCacheFor(source, p);
    kCache.clear();
    setPhantomState(source);
    document.body.dataset.phantom = source;
    $("bwCredit").hidden = source !== "brainweb"; $("bwCite").hidden = source !== "brainweb";
    $("c27Credit").hidden = source !== "colin27"; $("c27Cite").hidden = source !== "colin27";
    setBwStatus("");
    history.replaceState(null, "", `?${toQuery(state)}`);
    stop();
    buildScan(); // as for any setting change
    play.shot = 0; play.t = 0;
    renderAll();
  }, () => {
    if (source !== wantedPhantom) return;
    wantedPhantom = phantomSource;
    $("phantomSrc").value = phantomSource;
    setBwStatus(`${ATLASES[source]?.title ?? "The"} anatomy could not be loaded`);
  });
}
$("phantomSrc").addEventListener("change", choosePhantom);

// The address names the phantom only when it is not the default: Colin27 when its data is present, else Generated.
let colin27Present = false;
function setPhantomState(source) {
  if (source === "brainweb" || (source === "generated" && colin27Present)) state.phantom = source; else delete state.phantom;
}
const wantPhantom = state.phantom;
delete state.phantom; // set again only once that phantom is what is shown, so the address describes the image
buildControls();
buildScan();
renderAll();
// Colin27's real anatomy is shown when its data file loads, unless the address asks for another phantom; until then, and
// without the file, the generated phantom is drawn. BrainWeb is offered only if its local data is present.
atlasAvailable("colin27", "../").then((ok) => {
  if (!ok) { $("phantomSrc").querySelector('[value="colin27"]').remove(); return; }
  colin27Present = true;
  $("phantomSrcBox").hidden = $("phantomSrc").hidden = false;
  if (wantPhantom === "generated") { setPhantomState("generated"); history.replaceState(null, "", `?${toQuery(state)}`); }
  else if (wantPhantom !== "brainweb") { $("phantomSrc").value = "colin27"; choosePhantom(); }
}).then(() => atlasAvailable("brainweb", "../")).then((ok) => {
  if (!ok) { // quietly the default
    if (wantPhantom === "brainweb") {
      if (colin27Present) { $("phantomSrc").value = "colin27"; choosePhantom(); } else history.replaceState(null, "", `?${toQuery(state)}`);
    }
    return;
  }
  const o = $("phantomSrc").querySelector('[value="brainweb"]'); o.hidden = o.disabled = false;
  $("phantomSrcBox").hidden = $("phantomSrc").hidden = false;
  if (wantPhantom === "brainweb") { $("phantomSrc").value = "brainweb"; choosePhantom(); }
});
