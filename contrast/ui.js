import {
  computeModel, defaultParams, trRange, sequenceControls, SEQUENCES, FIELDS, TISSUE_NAMES,
  PARTIAL_FOURIER, PARTIAL_FOURIER_SEQUENCES, PROTOCOL_PRESETS, TISSUES_BASE, GRE_MIN_TE_MS, SEQUENCE_LABELS, applyDixon,
} from "./physics.js";
import { dixonDefaultBW, dixonTeRange, fatShiftHz, leak, DIXON_BW_RANGE } from "./dixon.js";
import { meterFraction, formatTime, inPlanePixel, percentChange, formatPercent, meterValues, METERS } from "./meters.js";
import { sweepSpec, sweep, cnrSweep, CNR_PAIRS, voxelCurve, voxelNullFraction } from "./curves.js";
import { draw, layout, axisStyle, textScale } from "../shared/plot.js";
import { createPhantom } from "../phantom/phantom.js";
import { atlasAvailable, makePhantom, ATLASES } from "../phantom/brainweb.js";
import { drawPulseSequence, psdParams } from "./psd.js";
import { psdToSvg } from "./psd_svg.js";
import {
  PLANES, viewCenter, POS_RANGE, normalAxis, patientToScreen, screenToPatient, clampPos, sampleSlice, renderPlane, autoWindowLevel,
  composeSignal, labelSignals, addGhost, toRgba, echoTrainLabelWeights, echoTrainComplex, sampleB0, dixonLuts, renderDixon,
} from "./image.js";
import {
  fillMask, partialFourierMask, partialFourierRows, combineMasks, kspaceOf, reconstruct, logMagnitude, toInferno, autoWindowLevelObject,
} from "./kspace.js";
import { echoTrainSummary } from "./echotrain.js";
import { acquisitionPlan, maskAt, progressLabel, stepProgress, trajectory } from "./acquisition.js";
import { explorerUrl } from "../kspace/settings.js";
import { trStripLayout } from "./trstrip.js";
import { slicePositions } from "../shared/sequence.js";
import { attachHints } from "../shared/hint.js";
import { PROTOCOL_DEFAULTS, protocolMode, protocolTiming, middleSliceFactors, middleSliceIrShift, irResidual, defaultInvThick, invThickOf } from "./protocol.js";

const $ = (id) => document.getElementById(id);
const COLOR = Object.fromEntries(TISSUE_NAMES.map((n) => [n, TISSUES_BASE[n].color]));
const GEOMETRY_KEEP = ["freqMatrix", "phaseMatrix", "fovRead", "fovPhase", "sliceMm", "NEX", "BW", "fatSat", "pfFraction",
  ...Object.keys(PROTOCOL_DEFAULTS)];

let p = { ...PROTOCOL_DEFAULTS, ...freshStart(defaultParams("FSE", "3.0T")) };
p.fovRead = p.fovPhase = 280; // a head-sized FOV; the original default (400 mm) shows the whole upper body
let baseline = null; // pinned meter values
let model = null;
let timing = null; // the latest protocolTiming(p)
let modelOpts = {}; // the options the latest model was computed with (the Dixon echoes are computed with the same ones)
let beforeDixon = null; // bandwidth and fat saturation as they were when Dixon was chosen, given back on leaving it
let dixBwAuto = true; // Dixon: the bandwidth follows the field, matrix, FOV and slice until the user moves its slider
let dixView = "ip"; // which Dixon image the three planes show: ip, op, water, fat or b0
let ffPct = 30; // fat fraction of the one-voxel plot

// Parameters that follow from others, applied before every computation.
function normalize(q) {
  if (q.seq === "EPI (single-shot)") q.ETL = q.phaseMatrix;
  if (q.seq === "bSSFP") q.TE = q.TR / 2;
  if (q.seq === "DIR") q.TI = q.TI1;
  if (q.seq === "MPRAGE") q.sliceMm = 1.0; else q.nPartitions = 1;
  if (!PARTIAL_FOURIER_SEQUENCES.includes(q.seq)) q.pfFraction = 1.0;
  if (q.seq === "Dixon" && dixBwAuto) q.BW = dixonDefaultBW(q.field, q);
  applyDixon(q); // Dixon: no fat saturation, automatic echo times, TE = the in-phase echo
  return q;
}

// ---- setup row ----
function fillSelect(el, options, value) {
  el.innerHTML = options.map((o) => `<option value="${o.value}">${o.label}</option>`).join("");
  el.value = value;
}
fillSelect($("seq"), SEQUENCES.map((s) => ({ value: s, label: SEQUENCE_LABELS[s] ?? s })), p.seq);
fillSelect($("field"), FIELDS.map((f) => ({ value: f, label: f.replace("T", " T") })), p.field);
fillSelect($("preset"), [{ value: "", label: "Choose a protocol…" },
  ...Object.keys(PROTOCOL_PRESETS).filter((k) => k !== "Custom").map((k) => ({ value: k, label: k }))], "");

// After a protocol is picked and a setting is then changed, the menu reads "Custom (from <protocol>)" so it is clear the
// settings started from that protocol; picking the protocol again restores it. A new sequence or field strength starts from
// fresh defaults, so the menu goes back to "Choose a protocol…".
const customOption = Object.assign(document.createElement("option"), { value: "custom", hidden: true, disabled: true });
$("preset").options[0].after(customOption);
let basePreset = "";
function clearPreset() { basePreset = ""; customOption.hidden = customOption.disabled = true; $("preset").value = ""; }
function markEdited() {
  if (!basePreset) { clearPreset(); return; }
  customOption.textContent = `Custom (from ${basePreset})`;
  customOption.hidden = customOption.disabled = false;
  $("preset").value = "custom";
}

// The original's default GRE TE (5 ms) is below the 7 ms minimum, so a fresh GRE start would open with an error.
function freshStart(q) {
  if (q.seq === "GRE") q.TE = Math.max(q.TE, GRE_MIN_TE_MS);
  return q;
}

$("seq").addEventListener("change", () => {
  const keep = Object.fromEntries(GEOMETRY_KEEP.map((k) => [k, p[k]]));
  const next = $("seq").value, was = p.seq;
  // Dixon needs a far higher bandwidth than the other sequences allow, so it starts from its own default; the bandwidth
  // and fat saturation in use before are given back when another sequence is chosen.
  if (next === "Dixon" && was !== "Dixon") { beforeDixon = { BW: p.BW, fatSat: p.fatSat }; delete keep.BW; dixBwAuto = true; }
  if (was === "Dixon" && next !== "Dixon") {
    delete keep.BW; delete keep.fatSat;
    if (beforeDixon) Object.assign(keep, { BW: Math.min(500, beforeDixon.BW), fatSat: beforeDixon.fatSat });
    beforeDixon = null;
  }
  p = freshStart({ ...defaultParams(next, p.field), ...keep });
  if (p.seq === "MPRAGE") p.nPartitions = 176;
  p.invThick = defaultInvThick(p.seq);
  clearPreset(); buildControls(); update();
  syncVoxelTab(was);
});
$("field").addEventListener("change", () => {
  p.field = $("field").value; // (Dixon: a bandwidth the user has not set follows the field, in normalize)
  const r = trRange(p.seq, p.field);
  p.TR = Math.min(r.max, Math.max(r.min, p.TR));
  clearPreset(); buildControls(); update();
});
$("preset").addEventListener("change", () => {
  const key = $("preset").value;
  if (key === "custom") return;
  if (!key) { clearPreset(); return; }
  basePreset = key; customOption.hidden = customOption.disabled = true;
  const was = p.seq;
  p = { ...PROTOCOL_DEFAULTS, ...defaultParams(null, p.field, key) }; // protocol presets are single-slice
  p.invThick = defaultInvThick(p.seq);
  $("seq").value = p.seq;
  beforeDixon = null; dixBwAuto = false; // a protocol sets its own bandwidth
  buildControls(); update();
  syncVoxelTab(was);
});

// ---- controls ----
function slider(key, label, min, max, step, fmt = (v) => v) {
  const id = `c_${key}`;
  const wrap = document.createElement("div");
  wrap.className = "ctl";
  wrap.innerHTML = `<label for="${id}">${label} <span class="v" id="${id}V"></span></label>`
    + `<input id="${id}" type="range" min="${min}" max="${max}" step="${step}">`;
  const input = wrap.querySelector("input");
  const out = wrap.querySelector(".v");
  input.value = p[key];
  out.textContent = fmt(Number(input.value));
  input.addEventListener("input", () => {
    p[key] = Number(input.value);
    if (key === "BW") dixBwAuto = false;
    out.textContent = fmt(p[key]);
    markEdited(); update();
  });
  return wrap;
}

function checkbox(key, label) {
  const wrap = document.createElement("div");
  wrap.className = "check";
  wrap.innerHTML = `<input type="checkbox" id="c_${key}"><label for="c_${key}" style="margin:0;color:var(--text)">${label}</label>`;
  const input = wrap.querySelector("input");
  input.checked = !!p[key];
  input.addEventListener("change", () => { p[key] = input.checked; markEdited(); update(); });
  return wrap;
}

const note = (id) => { const d = document.createElement("p"); d.className = "caption"; d.id = id; return d; };

function buildControls() {
  normalize(p);
  const contrast = $("paneContrast"), geometry = $("paneGeometry"), signal = $("paneSignal");
  [contrast, geometry, signal].forEach((el) => (el.innerHTML = ""));

  const r = trRange(p.seq, p.field);
  contrast.append(slider("TR", p.seq === "bSSFP" ? "TR (ms) — TE is fixed at TR/2" : "TR (ms)", r.min, r.max, r.step));
  for (const c of sequenceControls(p.seq)) {
    if (p.seq === "EPI (single-shot)" && c.key !== "TE") continue;
    contrast.append(slider(c.key, c.label, c.min, c.max, c.step));
  }
  if (p.seq === "DIR") p.TI = p.TI1;
  if (p.seq === "Dixon") {
    const { step, max } = dixonTeRange(p.field, p), ms = (v) => v.toFixed(2); // the range follows the bandwidth (syncDixonControls)
    contrast.append(checkbox("dixAuto", "Set echo times automatically"));
    contrast.append(slider("TEop", "TE opposed-phase (ms)", step, max, step, ms));
    contrast.append(slider("TEip", "TE in-phase (ms)", step, max, step, ms));
    contrast.append(note("dixNote"));
    contrast.append(checkbox("b0On", "B0 non-uniformity"));
    contrast.append(slider("b0Hz", "Peak off-resonance (Hz)", 0, 600, 10));
  }
  contrast.append(note("timingNote"));

  geometry.append(slider("freqMatrix", "Frequency matrix (px)", 64, 512, 32));
  geometry.append(slider("phaseMatrix", "Phase matrix (px)", 64, 512, 32));
  geometry.append(slider("fovRead", "FOV read (mm)", 180, 400, 10));
  geometry.append(slider("fovPhase", "FOV phase (mm)", 180, 400, 10));
  if (p.seq === "MPRAGE") geometry.append(slider("nPartitions", "Partitions (3D slab)", 32, 256, 8));
  else geometry.append(slider("sliceMm", "Slice thickness (mm)", 1, 10, 1));
  geometry.append(note("geomNote"));
  if (protocolMode(p.seq) !== "3d") buildSliceControls(geometry);

  signal.append(slider("NEX", "NEX (averages)", 1, 8, 1));
  if (p.seq === "Dixon") signal.append(slider("BW", "Bandwidth (Hz/px)", DIXON_BW_RANGE[0], DIXON_BW_RANGE[1], 10));
  else {
    signal.append(slider("BW", "Bandwidth (Hz/px)", 50, 500, 10));
    signal.append(checkbox("fatSat", "Fat saturation"));
  }
  if (p.seq === "EPI (single-shot)") signal.append(slider("ghostPct", "N/2 ghost (%)", 0, 40, 1));
  if (PARTIAL_FOURIER_SEQUENCES.includes(p.seq)) {
    const wrap = document.createElement("div");
    wrap.className = "ctl";
    wrap.innerHTML = `<label for="c_pf">Partial Fourier</label><select id="c_pf"></select>`;
    const sel = wrap.querySelector("select");
    fillSelect(sel, Object.keys(PARTIAL_FOURIER).map((k) => ({ value: k, label: k })),
      Object.keys(PARTIAL_FOURIER).find((k) => Math.abs(PARTIAL_FOURIER[k] - p.pfFraction) < 1e-9) || "8/8 (Full)");
    sel.addEventListener("change", () => { p.pfFraction = PARTIAL_FOURIER[sel.value]; markEdited(); update(); });
    signal.append(wrap);
  }
  signal.append(note("signalNote"));
}

// Slice controls. The ones the slice count hides are built hidden, so dragging Slices across 1 only toggles `hidden`
// (syncSliceControls) and the slider being dragged keeps focus.
function selectControl(key, label, options) {
  const wrap = document.createElement("div");
  wrap.className = "ctl";
  wrap.innerHTML = `<label for="c_${key}">${label}</label><select id="c_${key}">`
    + `${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>`;
  const sel = wrap.querySelector("select");
  sel.value = String(p[key]);
  sel.addEventListener("change", () => { p[key] = sel.value === "auto" || isNaN(sel.value) ? sel.value : Number(sel.value); markEdited(); update(); });
  return wrap;
}

function buildSliceControls(geometry) {
  const wraps = {
    slices: slider("slices", "Slices", 1, 32, 1),
    gapPct: slider("gapPct", "Slice gap (% of thickness)", 0, 100, 10),
    sliceOrder: selectControl("sliceOrder", "Order", [["interleaved", "Interleaved"], ["sequential", "Sequential"]]),
    concatenations: selectControl("concatenations", "Concatenations", [["auto", "Auto"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]]),
    invThick: slider("invThick", "Inversion thickness (× slice)", 1, 3, 0.25, (v) => `${v}×`),
    crossTalkOn: checkbox("crossTalkOn", "Include cross-talk (Bloch-simulated slice profiles)"),
  };
  for (const [k, w] of Object.entries(wraps)) { w.dataset.key = k; geometry.append(w); }
  geometry.append(note("sliceNote"));
}

function syncSliceControls() {
  const g = $("paneGeometry");
  if (!g.querySelector('[data-key="slices"]')) return;
  const mode = protocolMode(p.seq), many = timing.N > 1;
  const packs = mode === "packed" || mode === "ir";
  const show = {
    slices: true, gapPct: many, sliceOrder: many, concatenations: many && packs, invThick: many && mode === "ir", crossTalkOn: many && packs,
  };
  for (const [k, on] of Object.entries(show)) g.querySelector(`[data-key="${k}"]`).hidden = !on;
  const sl = $("c_slices"), single = mode === "single";
  sl.disabled = single;
  sl.value = single ? 1 : p.slices;
  $("c_slicesV").textContent = sl.value;
  $("c_gapPctV").textContent = `${p.gapPct} % · ${(p.gapPct * p.sliceMm / 100).toFixed(1)} mm`;
  p.invThick = invThickOf(p);
  $("c_invThick").value = p.invThick;
  $("c_invThickV").textContent = `${p.invThick}×`;
  $("sliceNote").textContent = single
    ? "Multi-slice double inversion recovery is coming next."
    : mode === "ir" && many ? "Every slice has its own inversion pulse, one TI before its read-out. "
      + (p.seq === "FLAIR" ? "An inversion 2× the slice thickness is a Siemens-like default for head FLAIR: a wider inversion also inverts CSF about to flow into the slice, but it overlaps the neighbouring slices."
        : "For STIR the inversion is as thick as the slice: fat does not flow into the slice, so a wider inversion gains nothing.")
    : p.seq === "bSSFP" ? "bSSFP keeps one slice in steady state at a time, so slices are acquired one after another."
    : p.seq === "DWI" ? "Slice timing uses an EPI readout bandwidth of at least 1500 Hz/px; the diffusion gradients are not timed here."
    : p.seq === "EPI (single-shot)" ? "Slice timing uses an EPI readout bandwidth of at least 1500 Hz/px." : "";
}

// Dixon controls that follow other settings: the echo-time sliders show the automatic times and are disabled while
// "automatic" is ticked; the off-resonance slider is disabled while B0 non-uniformity is off.
function syncDixonControls() {
  if (p.seq !== "Dixon" || !$("c_TEop")) return;
  const { max } = dixonTeRange(p.field, p); // a low bandwidth pushes the echoes later, so the sliders reach further
  for (const k of ["TEop", "TEip"]) {
    const el = $(`c_${k}`);
    el.disabled = !!p.dixAuto;
    if (Number(el.max) !== max) { el.max = max; el.value = p[k]; }
    if (p.dixAuto) el.value = p[k];
    $(`c_${k}V`).textContent = p[k].toFixed(2);
  }
  $("c_b0Hz").disabled = !p.b0On;
  if (dixBwAuto && $("c_BW")) { $("c_BW").value = p.BW; $("c_BWV").textContent = p.BW; } // the bandwidth that follows the other settings
}

// The fat-water plot tab exists only for Dixon: it is opened when Dixon is chosen and closed when it is left.
function syncVoxelTab(was) {
  const dix = p.seq === "Dixon";
  $("tabBtnVoxel").hidden = !dix;
  if (dix && was !== "Dixon") $("tabBtnVoxel").click();
  else if (!dix && !$("tabVoxel").hidden) $("tabBtnBars").click();
}

// ---- tabs ----
function wireTabs(pairs) {
  for (const [btn, pane] of pairs) {
    $(btn).addEventListener("click", () => {
      for (const [b, pn] of pairs) { $(b).setAttribute("aria-selected", b === btn); $(pn).hidden = pn !== pane; }
      Plotly.Plots.resize($(pane)); // plots drawn while hidden have no width
      if (model) renderPlots(model); // draw the plots of a tab that was hidden
    });
  }
}
wireTabs([["tabBtnContrast", "paneContrast"], ["tabBtnGeometry", "paneGeometry"], ["tabBtnSignal", "paneSignal"]]);
wireTabs([["tabBtnBars", "tabBars"], ["tabBtnCurves", "tabCurves"], ["tabBtnCnr", "tabCnr"], ["tabBtnVoxel", "tabVoxel"]]);
$("ffPct").addEventListener("input", () => { ffPct = Number($("ffPct").value); $("ffPctV").textContent = ffPct; if (model) renderPlots(model); });

// ---- rendering ----
function meterHtml(kind, big, sub, current) {
  const m = METERS[kind];
  const delta = baseline ? formatPercent(percentChange(current, baseline[kind])) : "";
  return `<div class="meter" title="${m.scaleNote}"><div class="label">${m.label}</div><div class="value">${big}</div>`
    + `<div class="sub">${sub}</div><div class="bar"><i style="width:${(meterFraction(kind, current) * 100).toFixed(1)}%"></i></div>`
    + `<div class="delta">${delta ? "vs pinned: " + delta : ""}</div></div>`;
}

function sliceMeterText() {
  if (timing.N <= 1) return "";
  const C = timing.concatenations;
  return timing.mode === "sequential" ? `Slices: ${timing.N} · one after another`
    : `Slices: ${timing.N} (max ${timing.maxSlices} per TR) · ${C} concatenation${C > 1 ? "s" : ""}`;
}

function renderMeters(m) {
  const v = meterValues(m);
  const [px, py] = m.pixelMm;
  $("meters").innerHTML =
    meterHtml("snr", v.snr.toFixed(1), `GM ${m.snrs.GM.toFixed(1)} · CSF ${m.snrs.CSF.toFixed(1)}`, v.snr)
    + meterHtml("resolution", `${v.resolution.toFixed(2)} mm`, `${px.toFixed(2)} × ${py.toFixed(2)} mm, voxel ${m.voxelVol.toFixed(1)} mm³`, v.resolution)
    + meterHtml("time", formatTime(m.scanSec), `${m.scanSec.toFixed(0)} s total${timing.N > 1 ? "<br>" + sliceMeterText() : ""}`, v.time)
    + `<div class="baseline-row"><button class="btn" id="pin">${baseline ? "Clear pinned baseline" : "Pin current as baseline"}</button>`
    + `<span>${baseline ? "Percent changes compare with the pinned settings." : "Pin a setting, then change others to see the trade-off."}</span></div>`;
  $("pin").addEventListener("click", () => { baseline = baseline ? null : meterValues(model); renderMeters(model); });
}

function renderChips(m) {
  const t = m.cnr, train = echoTrainSummary(p, m);
  const chips = [
    ["CNR WM–GM", t.wmGm.toFixed(1)], ["WM–CSF", t.wmCsf.toFixed(1)], ["GM–CSF", t.gmCsf.toFixed(1)],
    [m.keyMetric.label, m.keyMetric.value],
  ];
  if (train && p.ETL > 1) {
    const b = train.blur.WM;
    chips.push(["Echo-train blur WM", b >= 1.05 ? `×${b.toFixed(1)}` : "none",
      "Each echo of the train fills different k-space lines with a different T2 decay, which spreads fine white-matter detail over "
      + "about this many pixels along the phase direction. Large areas are unchanged. A longer train, a wider echo spacing "
      + "(lower bandwidth) or a shorter T2 blurs more."]);
  }
  $("chips").innerHTML = chips.map(([k, v, title]) => `<span${title ? ` title="${title}"` : ""}>${k} <b>${v}</b></span>`).join("");
}

function renderMessages(m) {
  $("messages").innerHTML = m.timing.messages
    .map((x) => `<div class="${x.level === "error" ? "alert" : "warn"}">${x.text}</div>`).join("")
    + timing.messages.map((x) => `<div class="info">${x}</div>`).join("");
}

function renderNotes(m) {
  const t = m.timing, parts = [];
  if (t.espMs !== undefined) parts.push(`Echo spacing ${t.espMs.toFixed(1)} ms`);
  if (t.espMs !== undefined && p.ETL > 1 && p.seq !== "EPI (single-shot)") parts.push(`echo train ${(p.ETL * t.espMs).toFixed(0)} ms`);
  if (t.minTR !== undefined) parts.push(`minimum TR ${Math.trunc(t.minTR)} ms`);
  if (t.minTE !== undefined) parts.push(`minimum TE ${t.minTE.toFixed(p.seq === "Dixon" ? 2 : 0)} ms`);
  if (t.fixedTE !== undefined) parts.push(`TE = ${t.fixedTE.toFixed(1)} ms`);
  if (t.readoutTrainMs !== undefined) parts.push(`readout train ${t.readoutTrainMs} ms`);
  if ($("timingNote")) $("timingNote").textContent = parts.join(" · ");
  if ($("dixNote") && t.dixon) {
    const d = t.dixon, cycle = 2 * d.halfPeriodMs;
    $("dixNote").textContent = `At ${p.field.replace("T", " T")} fat precesses ${d.shiftHz.toFixed(0)} Hz slower than water, so the two are `
      + `opposed every ${cycle.toFixed(2)} ms starting at ${d.halfPeriodMs.toFixed(2)} ms, and in phase at multiples of ${cycle.toFixed(2)} ms. `
      + `With these gradients, at ${p.BW} Hz/px the first echo can be no earlier than ${d.minTE.toFixed(2)} ms and the two echoes no closer than ${d.minSpacing.toFixed(2)} ms.`
      // (said only of the automatic pair: times set by hand sit on the slider's grid, a hair off the exact ones)
      + (d.adjacent || !p.dixAuto ? "" : ` At ${d.best.BW} Hz/px the pair would be the earliest and closest these gradients can play, which makes the water and fat images less sensitive to B0 errors.`);
  }
  const [px, py] = m.pixelMm;
  if ($("geomNote")) $("geomNote").textContent = `Pixel ${px.toFixed(2)} × ${py.toFixed(2)} mm, voxel ${m.voxelVol.toFixed(2)} mm³`
    + (p.seq === "EPI (single-shot)" ? ". Single-shot EPI: echo train length equals the phase matrix." : "")
    + (m.is3d ? ". For 3D MPRAGE the partitions set the voxel size, not the noise." : "");
  if ($("signalNote")) $("signalNote").textContent = "Noise depends on bandwidth, NEX, the number of phase-encode lines and field strength. "
    + `Noise floor ${m.noiseFloor.toFixed(5)}.`
    + (p.seq === "Dixon" ? " The meters, bars, curves and CNR use the in-phase echo. Dixon needs a high bandwidth so that both echoes fit into the short fat–water cycle." : "");
}

const CNR_STYLE = [{ color: "#f2f2f2", dash: "solid" }, { color: "#5fd0c5", dash: "dash" }, { color: "#e3a1ee", dash: "dot" }];
// Titles sit at the left, clear of the Plotly modebar at the top right.
const TITLE = (text) => ({ text, font: { size: 12 }, x: 0.01, xanchor: "left" });

const bar = (id, title, vals, fmt) => draw(id, [{
  type: "bar", x: TISSUE_NAMES, y: TISSUE_NAMES.map((n) => vals[n]),
  marker: { color: TISSUE_NAMES.map((n) => COLOR[n]) },
  text: TISSUE_NAMES.map((n) => fmt(vals[n])), textposition: "outside", cliponaxis: false,
  hovertemplate: "%{x}: %{y}<extra></extra>",
}], layout({ title: TITLE(title), showlegend: false, uirevision: undefined,
  yaxis: axisStyle({ rangemode: "tozero" }), xaxis: axisStyle(), margin: { l: 48, r: 10, t: 34, b: 30 } }));

function renderPlots(m) {
  if (p.seq === "Dixon" && !$("tabVoxel").hidden) renderVoxelPlot();
  if (!$("tabBars").hidden) {
    bar("plotSignal", "Signal (scaled by voxel volume)", m.signals, (v) => v.toFixed(2));
    bar("plotSnr", "SNR = signal / noise", m.snrs, (v) => v.toFixed(1));
  }
  if (!$("tabCurves").hidden) {
    const { first, second } = sweepSpec(p.seq, p);
    [["plotCurve1", first], ["plotCurve2", second]].forEach(([id, spec]) => {
      const { x, y } = sweep(p.seq, p, spec.key, spec.max, 120, m.irShift);
      const now = spec.key === "TR" && p.seq === "bSSFP" ? p.TR : p[spec.key];
      draw(id, TISSUE_NAMES.map((n) => ({ type: "scatter", mode: "lines", x, y: y[n], name: n, line: { color: COLOR[n], width: 2 } })),
        layout({ title: TITLE(`Signal vs ${spec.label}`), xaxis: axisStyle({ title: spec.label }),
          yaxis: axisStyle({ title: "Relative signal", rangemode: "tozero" }), uirevision: undefined,
          margin: { l: 52, r: 10, t: 34, b: 42 },
          shapes: [{ type: "line", x0: now, x1: now, yref: "paper", y0: 0, y1: 1, line: { color: "#fff", dash: "dash", width: 1 } }] }));
    });
  }
  if (!$("tabCnr").hidden) { // the same two sweeps as the signal curves. Lines differ by dash as well as colour.
    const { first, second } = sweepSpec(p.seq, p);
    [["plotCnr1", first], ["plotCnr2", second]].forEach(([id, spec]) => {
      const { x, y, peak } = cnrSweep(p, m, spec.key, spec.max);
      const now = spec.key === "TR" && p.seq === "bSSFP" ? p.TR : p[spec.key];
      const unit = spec.label.includes("°") ? "°" : " ms";
      const traces = CNR_PAIRS.map((c, i) => ({ type: "scatter", mode: "lines", x, y: y[c.key], name: c.label,
        line: { color: CNR_STYLE[i].color, dash: CNR_STYLE[i].dash, width: 2 } }));
      if (peak) traces.push({ type: "scatter", mode: "markers+text", x: [peak.x], y: [peak.y], name: "WM–GM peak", showlegend: false,
        marker: { color: CNR_STYLE[0].color, size: 8, symbol: "diamond" }, text: [`peak ${peak.x.toFixed(0)}${unit}`],
        textposition: "top center", textfont: { size: 11, color: CNR_STYLE[0].color }, cliponaxis: false,
        hovertemplate: `WM–GM peak: %{y:.1f} at %{x:.0f}${unit}<extra></extra>` });
      draw(id, traces, layout({ title: TITLE(`CNR vs ${spec.label}`), xaxis: axisStyle({ title: spec.label }),
        yaxis: axisStyle({ title: "CNR", rangemode: "tozero" }), uirevision: undefined, margin: { l: 52, r: 10, t: 34, b: 42 },
        shapes: [{ type: "line", x0: now, x1: now, yref: "paper", y0: 0, y1: 1, line: { color: "#fff", dash: "dash", width: 1 } }] }));
    });
  }
}

// Dixon: the signal of one voxel that holds white matter and fat, against echo time, with the two echoes marked.
const VOXEL_MARK = { op: { color: "#e3a1ee", label: "opposed" }, ip: { color: "#5fd0c5", label: "in-phase" } };
function renderVoxelPlot() {
  const c = voxelCurve(p, ffPct / 100);
  const traces = [{ type: "scatter", mode: "lines", x: c.x, y: c.y, name: "Voxel signal", line: { color: "#f2f2f2", width: 2 }, showlegend: false,
    hovertemplate: "TE %{x:.2f} ms: %{y:.3f}<extra></extra>" }];
  for (const m of c.marks) {
    const s = VOXEL_MARK[m.kind];
    traces.push({ type: "scatter", mode: "markers+text", x: [m.te], y: [m.y], name: s.label, showlegend: false, marker: { color: s.color, size: 9 },
      text: [s.label], textposition: "top center", textfont: { size: 11, color: s.color }, cliponaxis: false,
      hovertemplate: `${s.label} echo, TE %{x:.2f} ms: %{y:.3f}<extra></extra>` });
  }
  draw("plotVoxel", traces, layout({ title: TITLE("Voxel signal vs TE"), xaxis: axisStyle({ title: "TE (ms)" }),
    yaxis: axisStyle({ title: "Relative signal", rangemode: "tozero" }), uirevision: undefined, margin: { l: 52, r: 10, t: 34, b: 42 } }));
  $("voxelNote").textContent = "A voxel that holds white matter and fat. The two signals add at the in-phase times and subtract at the "
    + "opposed-phase times, so the voxel's signal beats as TE grows; T2* decay lowers the whole curve. The dip reaches zero when both "
    + `give the same signal: about ${(100 * voxelNullFraction(p)).toFixed(0)} % fat with these settings (not 50 %, because fat gives more signal than white matter).`;
}

function renderPsd(m) {
  const fig = drawPulseSequence(psdParams(p, m));
  $("psd").innerHTML = fig ? psdToSvg(fig, { fontScale: 1.25 * textScale() }) : "";
  $("psdNote").textContent = fig ? "Schematic: the spacing between events is illustrative; the labels give the real TR, TE and TI."
    : `${p.seq} has no pulse-sequence diagram yet.`;
}

// Explanations for the words drawn in the TR strip (hover, focus or tap the "?" beside each word under the strip).
attachHints({
  trhTI: "Inversion time: the wait from a slice's inversion pulse to its own read-out. The bracket shows it for the first slice; every slice "
    + "waits the same TI. The scanner does not sit still during that wait: it plays the inversions, and later the read-outs, of the other "
    + "slices. TI is chosen so that the tissue to be suppressed (CSF for FLAIR, fat for STIR) passes through zero just as the slice is read out.",
  trhInv: "One thin mark per slice: its 180° inversion pulse. The mark has the colour of that slice's read-out block. The marks are spaced "
    + "so that the read-out of an earlier slice fits between two later inversions.",
  trhRead: "One block per slice: its excitation and echo train, starting exactly one TI after the mark of the same colour. S1, S2, ... are "
    + "the slice numbers, in the order they are played.",
  trhIdle: "The part of the TR left over after the last slice's read-out. Nothing is played and the magnetization recovers. More slices, "
    + "up to the maximum per TR, fill this time without making the scan longer. A shorter TR removes idle time but changes the contrast "
    + "(and, for FLAIR and STIR, the TI that nulls the tissue).",
});

// TR timeline strip: one bar per concatenation (at most four), one block per slice in acquisition order.
const SVGNS = "http://www.w3.org/2000/svg";
function renderTrStrip(m) {
  const L = trStripLayout(timing, p.TR, p.sliceOrder, m.scanSec);
  $("trstrip").hidden = !L;
  if (!L) return;
  $("trLegend").hidden = timing.mode === "sequential"; // slice-by-slice: no idle time and no inversion lanes to explain
  for (const g of document.querySelectorAll("#trLegend [data-ir]")) g.hidden = !L.ti;
  // Drawn in CSS pixels (viewBox = rendered width) so the labels are real font sizes that follow the site's text scale.
  const FS = Math.round(12 * textScale() * 10) / 10, ROW = Math.round(FS * 2), GAP = 6;
  const W = Math.max(280, Math.round($("trstripSvg").parentElement.clientWidth || 600));
  const LEFT = L.rows.length > 1 ? Math.ceil(FS * 4.2) : 0, X = W - LEFT - 2;
  const ir = !!L.ti, TOP = ir ? Math.ceil(FS * 1.5) : 0; // inversion recovery: room for the TI bracket, and two lanes per row
  if (ir) { renderIrStrip(L, { FS, ROW, GAP, W, TOP }); return; }
  $("irResidual").hidden = $("irLimits").hidden = true;
  const H = L.rows.length * (ROW + GAP) + (L.more ? Math.ceil(FS * 1.6) : 0) + 2;
  const svg = $("trstripSvg");
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("height", H);
  const el = (tag, attrs, text) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    svg.append(e);
  };
  L.rows.forEach((row, r) => {
    const y = 1 + r * (ROW + GAP), ty = y + ROW / 2 + FS * 0.35;
    if (LEFT) el("text", { x: 0, y: ty, fill: "#aaa", "font-size": FS }, `Pass ${r + 1}`);
    el("rect", { x: LEFT, y, width: X, height: ROW, fill: "#1a1a1a", stroke: "#444", "stroke-width": 1 });
    for (const b of row.blocks) {
      const w = (b.x1 - b.x0) * X, label = `S${b.slice}`;
      el("rect", { x: LEFT + b.x0 * X, y, width: Math.max(0.5, w), height: ROW, fill: "#6699FF", "fill-opacity": 0.75, stroke: "#1a1a1a", "stroke-width": 1 });
      if (w >= label.length * FS * 0.62 + 4) el("text", { x: LEFT + b.x0 * X + w / 2, y: ty, fill: "#fff", "font-size": FS, "text-anchor": "middle" }, label);
    }
    if ((1 - row.idleFrom) * X > FS * 5) el("text", { x: LEFT + (row.idleFrom + 1) / 2 * X, y: ty, fill: "#aaa", "font-size": FS, "text-anchor": "middle" }, "idle");
  });
  if (L.more) el("text", { x: LEFT, y: H - 4, fill: "#FFAA44", "font-size": FS }, `+ ${L.more} more pass${L.more > 1 ? "es" : ""}`);
  $("trCaption").textContent = L.caption + (timing.mode === "packed" ? " (each bar is one TR)" : " (each block is one slice's whole acquisition)");
}

// Inversion recovery: per pass, an upper lane of inversion marks and a lower lane of read-out blocks. A slice's mark and
// block share a colour; the bracket on top spans one TI (first slice's inversion to its read-out).
const sliceHue = (slice) => `hsl(${(slice * 137.5) % 360} 65% 62%)`;
function renderIrStrip(L, { FS, ROW, GAP, W, TOP }) {
  const LANE_I = Math.round(ROW * 0.6), LANE_R = ROW, RH = LANE_I + LANE_R;
  const LEFT = Math.ceil(FS * (L.rows.length > 1 ? 6.2 : 4.4)), X = W - LEFT - 2;
  const H = TOP + L.rows.length * (RH + GAP) + (L.more ? Math.ceil(FS * 1.6) : 0) + 2;
  const svg = $("trstripSvg");
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("height", H);
  const el = (tag, attrs, text) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    svg.append(e);
  };
  const x0 = LEFT + L.ti.x0 * X, x1 = LEFT + L.ti.x1 * X, by = TOP - 4;
  el("path", { d: `M${x0} ${by + 3}V${by}H${x1}V${by + 3}`, fill: "none", stroke: "#ddd", "stroke-width": 1 });
  el("text", { x: (x0 + x1) / 2, y: by - 3, fill: "#ddd", "font-size": FS, "text-anchor": "middle" }, "TI");
  L.rows.forEach((row, r) => {
    const y = TOP + r * (RH + GAP), pass = L.rows.length > 1 ? `P${r + 1} ` : "";
    el("text", { x: 0, y: y + LANE_I / 2 + FS * 0.35, fill: "#aaa", "font-size": FS }, `${pass}invert`);
    el("text", { x: 0, y: y + LANE_I + LANE_R / 2 + FS * 0.35, fill: "#aaa", "font-size": FS }, `${pass}read`);
    el("rect", { x: LEFT, y, width: X, height: RH, fill: "#1a1a1a", stroke: "#444", "stroke-width": 1 });
    el("line", { x1: LEFT, x2: LEFT + X, y1: y + LANE_I, y2: y + LANE_I, stroke: "#333", "stroke-width": 1 });
    for (const b of row.blocks) {
      const inv = b.kind === "inv", w = Math.max(inv ? 2 : 0.5, (b.x1 - b.x0) * X), bx = LEFT + b.x0 * X, label = `S${b.slice}`;
      el("rect", { x: bx, y: inv ? y : y + LANE_I, width: w, height: inv ? LANE_I : LANE_R, fill: sliceHue(b.slice), "data-kind": b.kind,
        "data-slice": b.slice, stroke: "#1a1a1a", "stroke-width": inv ? 0 : 1 });
      if (!inv && w >= label.length * FS * 0.62 + 4) el("text", { x: bx + w / 2, y: y + LANE_I + LANE_R / 2 + FS * 0.35, fill: "#111", "font-size": FS, "text-anchor": "middle" }, label);
    }
    if ((1 - row.idleFrom) * X > FS * 5) el("text", { x: LEFT + (row.idleFrom + 1) / 2 * X, y: y + LANE_I + LANE_R / 2 + FS * 0.35, fill: "#aaa", "font-size": FS, "text-anchor": "middle" }, "idle");
  });
  if (L.more) el("text", { x: LEFT, y: H - 4, fill: "#FFAA44", "font-size": FS }, `+ ${L.more} more pass${L.more > 1 ? "es" : ""}`);
  $("trCaption").textContent = L.caption + " (each bar is one TR; a slice's inversion mark and read-out block share a colour)";
  renderIrResidual();
}

// How much of the nulled tissue (FLAIR: CSF, STIR: fat) the middle slice still shows, and what to do about it.
const IR_NOTE_AT = 0.05; // the advice appears when the neighbours add this much (as a fraction of the un-nulled signal)
function renderIrResidual() {
  const r = irResidual(p, model.irShift?.[p.seq === "FLAIR" ? "CSF" : "Fat"] ?? 0), box = $("irResidual");
  box.hidden = $("irLimits").hidden = !r;
  if (!r) return;
  const pct = (v) => `${(v * 100).toFixed(0)} %`, name = r.tissue === "CSF" ? "CSF" : "fat";
  let text = `Residual ${name}: ${pct(r.value)} of its signal without the inversion (one slice alone: ${pct(r.alone)}).`;
  if (!p.crossTalkOn) text += " Cross-talk is switched off, so the neighbouring inversions are not counted.";
  else if (r.added >= IR_NOTE_AT) {
    text += r.value >= r.alone ? " Neighbouring inversions overlap this slice."
      : " Neighbouring inversions overlap this slice and have moved its null: at this TI that happens to lower the residual, but the slice no longer behaves as it would alone.";
    text += ` Try ${timing.concatenations + 1} concatenations or a wider gap.`;
    if (p.seq === "FLAIR" && p.concatenations === "auto" && timing.concatenations === 1) text += " Siemens recommends at least 2 concatenations for head FLAIR for this reason.";
  }
  box.textContent = text;
  box.dataset.residual = r.value.toFixed(4);
}
window.addEventListener("resize", () => { if (model) renderTrStrip(model); });

function update() {
  normalize(p);
  timing = protocolTiming(p);
  modelOpts = { scanFactor: timing.scanFactor, crossTalk: middleSliceFactors(p), irShift: middleSliceIrShift(p) };
  model = computeModel(p, modelOpts);
  syncSliceControls(); syncDixonControls();
  $("stackWrap").hidden = !(timing.N > 1 && timing.mode !== "3d");
  renderMeters(model); renderChips(model); renderMessages(model); renderNotes(model); renderPlots(model); renderPsd(model); renderTrStrip(model); scheduleImages();
}

// ---- phantom images ----
const ORIENT = {
  axial: { top: "A", bottom: "P", left: "R", right: "L", name: "Axial", axis: "z" },
  coronal: { top: "S", bottom: "I", left: "R", right: "L", name: "Coronal", axis: "y" },
  sagittal: { top: "S", bottom: "I", left: "A", right: "P", name: "Sagittal", axis: "x" },
};
const pos = { x: 5, y: 0, z: 14 };
let phantom = createPhantom({ seed: 1, sulcalDepthMm: 14, lesions: false });
let shown = "generated", phantomKey = "generated|false", requested = ""; // shown: source of the phantom actually drawn
const sampleCache = {}; // plane -> { key, sampled }
const wl = { window: 1, level: 0.5 };
const views = {};

for (const plane of PLANES) {
  const o = ORIENT[plane], ax = o.axis;
  const el = document.createElement("div");
  el.innerHTML = `<div class="vhead"><span>${o.name}</span><span id="vpos_${plane}"></span></div>`
    + `<div class="frame" id="frame_${plane}"><canvas id="cv_${plane}" width="1" height="1"></canvas>`
    + `<i class="xh v"></i><i class="xh h"></i>`
    + `<span class="ol" style="top:2px;left:50%;transform:translateX(-50%)">${o.top}</span>`
    + `<span class="ol" style="bottom:2px;left:50%;transform:translateX(-50%)">${o.bottom}</span>`
    + `<span class="ol" style="left:3px;top:50%">${o.left}</span><span class="ol" style="right:3px;top:50%">${o.right}</span></div>`
    + `<div class="vpos"><input type="range" id="slice_${plane}" min="${POS_RANGE[ax][0]}" max="${POS_RANGE[ax][1]}" step="1" aria-label="${o.name} slice position (mm)"></div>`;
  $("views").append(el);
  views[plane] = { canvas: $(`cv_${plane}`), frame: $(`frame_${plane}`), vline: el.querySelector(".xh.v"), hline: el.querySelector(".xh.h"), stack: [] };
  $(`slice_${plane}`).addEventListener("input", (e) => { pos[ax] = Number(e.target.value); scheduleImages(); });
  const pick = (e) => {
    const r = views[plane].frame.getBoundingClientRect();
    const [cr, cu] = viewCenter(plane, phantom);
    const right = cr + ((e.clientX - r.left) / r.width - 0.5) * p.fovRead;
    const up = cu + (0.5 - (e.clientY - r.top) / r.height) * p.fovPhase;
    Object.assign(pos, clampPos(screenToPatient(plane, right, up)));
    scheduleImages();
  };
  let dragging = false;
  views[plane].frame.addEventListener("pointerdown", (e) => { dragging = true; views[plane].frame.setPointerCapture(e.pointerId); pick(e); });
  views[plane].frame.addEventListener("pointermove", (e) => { if (dragging) pick(e); });
  views[plane].frame.addEventListener("pointerup", () => { dragging = false; });
}

function syncWlControls(auto) {
  const w = $("wlWindow"), l = $("wlLevel");
  w.max = Math.max(2, 4 * auto.window).toFixed(2); l.max = Math.max(2, 3 * auto.level + 2 * auto.window).toFixed(2);
  w.value = wl.window; l.value = wl.level;
  $("wlWindowV").textContent = wl.window.toFixed(2); $("wlLevelV").textContent = wl.level.toFixed(2);
  w.disabled = l.disabled = $("autoWl").checked;
}
$("autoWl").addEventListener("change", scheduleImages);
for (const id of ["wlWindow", "wlLevel"]) $(id).addEventListener("input", () => {
  $("autoWl").checked = false; wl.window = Number($("wlWindow").value); wl.level = Number($("wlLevel").value); scheduleImages();
});
// The phantom may arrive asynchronously (Colin27 and BrainWeb load a file, cached after the first time). A result is used only
// if it is still the latest choice; the credit follows the phantom drawn, not the select.
function setBwStatus(text) { $("bwStatus").textContent = text; $("bwStatus").hidden = !text; }
function choosePhantom() {
  const source = $("phantomSrc").value, lesions = $("lesions").checked, k = `${source}|${lesions}`;
  if (k === phantomKey) { requested = k; setBwStatus(""); return; } // back to what is drawn: drop any load in flight
  requested = k;
  if (ATLASES[source]) setBwStatus(`Loading ${ATLASES[source].title} anatomy…`);
  makePhantom(source, { rootUrl: "../", seed: 1, sulcalDepthMm: 14, lesions }).then((ph) => {
    if (k !== requested) return;
    phantom = ph; shown = source; phantomKey = k;
    for (const key of Object.keys(sampleCache)) delete sampleCache[key];
    document.body.dataset.phantom = source;
    $("bwCredit").hidden = source !== "brainweb"; $("bwCite").hidden = source !== "brainweb";
    $("c27Credit").hidden = source !== "colin27"; $("c27Cite").hidden = source !== "colin27";
    setBwStatus("");
    phantomSettled = true;
    scheduleImages();
  }, () => {
    if (k !== requested) return;
    requested = "";
    $("phantomSrc").value = "generated";
    choosePhantom();
    settlePhantom();
    setBwStatus(`${ATLASES[source]?.title ?? "The"} anatomy could not be loaded`);
  });
}
$("lesions").addEventListener("change", choosePhantom);
$("phantomSrc").addEventListener("change", choosePhantom);
// Colin27's real anatomy is the phantom shown when its data file loads (?phantom=generated keeps the generated one);
// until then, and without the file, the generated phantom is drawn. BrainWeb is offered only if its local data is present.
$("phantomSrc").value = "generated";
const wantedPhantom = new URLSearchParams(location.search).get("phantom");
atlasAvailable("colin27", "../").then((ok) => {
  if (!ok) { $("phantomSrc").querySelector('[value="colin27"]').remove(); settlePhantom(); return; }
  $("phantomSrcBox").hidden = $("phantomSrc").hidden = false;
  if (wantedPhantom !== "generated" && wantedPhantom !== "brainweb") { $("phantomSrc").value = "colin27"; choosePhantom(); }
  else settlePhantom();
});
atlasAvailable("brainweb", "../").then((ok) => {
  if (!ok) return;
  const o = $("phantomSrc").querySelector('[value="brainweb"]'); o.hidden = o.disabled = false;
  $("phantomSrcBox").hidden = $("phantomSrc").hidden = false;
  if (wantedPhantom === "brainweb") { $("phantomSrc").value = "brainweb"; choosePhantom(); }
});

// The first images wait until the page knows which phantom it will show, so the slower generated phantom is not drawn
// only to be replaced a moment later. A timer ends the wait if the data is slow to arrive.
let imagePending = false, phantomSettled = false;
function settlePhantom() { if (!phantomSettled) { phantomSettled = true; scheduleImages(); } }
setTimeout(settlePhantom, 4000);
function scheduleImages() {
  if (imagePending || !phantomSettled) return;
  imagePending = true;
  requestAnimationFrame(() => { imagePending = false; renderImages(); });
}

// Slice-stack planning lines on the coronal and sagittal views: one thin line per slice at its z, the middle one brighter.
function drawStackLines(plane, v, cu) {
  const show = plane !== "axial" && timing.N > 1 && timing.mode !== "3d" && $("showStack").checked;
  const zs = show ? slicePositions(timing.N, p.sliceMm, p.gapPct, pos.z) : [];
  while (v.stack.length > zs.length) v.stack.pop().remove();
  while (v.stack.length < zs.length) { const i = document.createElement("i"); i.className = "sl"; v.frame.append(i); v.stack.push(i); }
  const mid = Math.floor((zs.length - 1) / 2);
  zs.forEach((z, k) => {
    const top = ((cu + p.fovPhase / 2 - z) / p.fovPhase) * 100;
    v.stack[k].style.top = `${top}%`;
    v.stack[k].style.display = top < 0 || top > 100 ? "none" : "";
    v.stack[k].classList.toggle("mid", k === mid);
  });
}
$("showStack").addEventListener("change", scheduleImages);

function updateExplorerLink() {
  $("kExplorer").hidden = p.seq === "Dixon"; $("kExplorerNote").hidden = p.seq !== "Dixon";
  $("kExplorer").href = explorerUrl("../kspace/", { ...p, phantom: shown }, timing);
}

// ---- Dixon images ----
const DIX_KINDS = ["ip", "op", "water", "fat", "b0"];
for (const kind of DIX_KINDS) $(`dix_${kind}`).addEventListener("click", () => { dixView = kind; scheduleImages(); });

// What every plane of a Dixon render shares, or null for the other sequences. Also shows or hides the image buttons.
function dixonSetup() {
  const on = p.seq === "Dixon";
  $("dixonBar").hidden = !on;
  if (!on) return null;
  if (dixView === "b0" && !p.b0On) dixView = "water"; // the map was on show when B0 non-uniformity was switched off
  $("dix_b0").hidden = !p.b0On;
  for (const kind of DIX_KINDS) $(`dix_${kind}`).setAttribute("aria-pressed", kind === dixView);
  $("dixonBar").dataset.view = dixView;
  return { luts: dixonLuts(p, modelOpts),
    t: { TEop: p.TEop, TEip: p.TEip, shiftHz: fatShiftHz(p.field), b0Hz: p.b0On ? p.b0Hz : 0, sigma: model.noiseFloor, seed: 12345 } };
}

// One window/level for the four images; the B0 map runs from -peak (black) to +peak (white).
const dixonRgba = (res, kind) => kind === "b0" ? toRgba(res.b0, 2 * Math.max(1, p.b0Hz), 0) : toRgba(res[kind], wl.window, wl.level);

// One plane's Dixon images; the axial plane also fills the buttons' thumbnails and the value the page check reads.
function dixonPlane(plane, position, spec, dix) {
  const c = sampleCache[plane];
  if (!c.b0) c.b0 = sampleB0(plane, position, spec); // the shape of the B0 map, cached with the slice it belongs to
  const res = renderDixon(c.sampled, c.b0, dix.luts, dix.t);
  if (plane === "axial") {
    for (const kind of DIX_KINDS) {
      if (kind === "b0" && !p.b0On) continue;
      thumbnail($(`dix_${kind}`).querySelector("canvas"), dixonRgba(res, kind), spec);
    }
    // mean of the fat image where the B0 map is strongest (above the frontal sinus): it rises when water leaks into fat
    const shape = c.b0[Math.floor(c.b0.length / 2)];
    let sum = 0, sumW = 0, n = 0;
    for (let i = 0; i < shape.length; i++) if (shape[i] > 0.5) { sum += res.fat[i]; sumW += res.water[i]; n++; }
    $("dixonBar").dataset.fatFrontal = n ? (sum / n).toFixed(5) : "0";
    $("dixonBar").dataset.waterFrontal = n ? (sumW / n).toFixed(5) : "0";
  }
  return dixonRgba(res, dixView);
}

// A button's thumbnail: the image at the shape of the field of view (not of the matrix), centred in a square.
const THUMB = 96, thumbSrc = document.createElement("canvas");
function thumbnail(canvas, rgba, { nx, ny, fovRead, fovPhase }) {
  paint(thumbSrc, rgba, nx, ny);
  canvas.width = canvas.height = THUMB;
  const k = THUMB / Math.max(fovRead, fovPhase), w = fovRead * k, h = fovPhase * k;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(thumbSrc, 0, 0, nx, ny, (THUMB - w) / 2, (THUMB - h) / 2, w, h);
}

const DIX_NAMES = { ip: "in-phase echo", op: "opposed-phase echo", water: "water image", fat: "fat image", b0: "B0 map" };
function renderDixonNote(dix) {
  $("dixonNote").hidden = !dix;
  if (!dix) return;
  const dTE = Math.abs(p.TEip - p.TEop), pct = (v) => `${(100 * v).toFixed(0)} %`;
  let text = `Shown: the ${DIX_NAMES[dixView]}. `
    + "In-phase and opposed-phase are the two echoes as acquired. Water = |in-phase + opposed-phase| / 2 and fat = |in-phase − opposed-phase| / 2, "
    + "after the phase of the in-phase echo has been removed from both (the original two-point method). The opposed-phase image has a dark line "
    + "wherever one pixel holds both water and fat, such as the edge of the scalp fat. ";
  if (dTE > 0) {
    text += `The method assumes a uniform B0. With these echo times (${dTE.toFixed(2)} ms apart), an off-resonance of ${(250 / dTE).toFixed(0)} Hz `
      + `puts a water pixel equally into both images, and ${(500 / dTE).toFixed(0)} Hz swaps water and fat completely. `;
    if (p.b0On) {
      const l = leak(p.b0Hz, dTE);
      text += `At the present peak of ${p.b0Hz} Hz (above the frontal sinus; smaller bumps sit near the ears) a water pixel shows ${pct(l.water)} of its signal `
        + `in the water image and ${pct(l.fat)} in the fat image. The B0 map is drawn from −${p.b0Hz} Hz (black) to +${p.b0Hz} Hz (white). `;
    } else text += "Tick “B0 non-uniformity” under Contrast to see this. ";
    text += "Scanners estimate the B0 map and correct for it, and methods with three or more echoes (IDEAL) solve for it.";
  }
  $("dixonNote").textContent = text;
}

function renderImages() {
  if (!model) return;
  updateExplorerLink();
  const auto = autoWindowLevel(p, model);
  if ($("autoWl").checked) { wl.window = auto.window; wl.level = auto.level; }
  syncWlControls(auto);
  const t0 = performance.now();
  const dix = dixonSetup();
  for (const plane of PLANES) {
    const ax = normalAxis(plane), v = views[plane];
    const spec = { nx: p.freqMatrix, ny: p.phaseMatrix, fovRead: p.fovRead, fovPhase: p.fovPhase, thicknessMm: p.sliceMm, center: viewCenter(plane, phantom) };
    const key = [phantomKey, pos[ax], spec.nx, spec.ny, spec.fovRead, spec.fovPhase, spec.thicknessMm].join("|");
    if (sampleCache[plane]?.key !== key) sampleCache[plane] = { key, sampled: sampleSlice(phantom, plane, pos[ax], spec) };
    const rgba = dix ? dixonPlane(plane, pos[ax], spec, dix)
      : renderPlane(sampleCache[plane].sampled, model, p, { window: wl.window, level: wl.level, noiseSeed: 12345 });
    v.canvas.width = spec.nx; v.canvas.height = spec.ny;
    v.canvas.getContext("2d").putImageData(new ImageData(rgba, spec.nx, spec.ny), 0, 0);
    v.frame.style.aspectRatio = `${p.fovRead} / ${p.fovPhase}`;
    const [cr, cu] = spec.center, [r, u] = patientToScreen(plane, pos);
    v.vline.style.left = `${((r - (cr - p.fovRead / 2)) / p.fovRead) * 100}%`;
    v.hline.style.top = `${((cu + p.fovPhase / 2 - u) / p.fovPhase) * 100}%`;
    drawStackLines(plane, v, cu);
    $(`slice_${plane}`).value = pos[ax];
    $(`vpos_${plane}`).textContent = `${ax} = ${pos[ax]} mm`;
  }
  $("viewNote").textContent = `${p.freqMatrix} × ${p.phaseMatrix} matrix over ${p.fovRead} × ${p.fovPhase} mm, ${p.seq === "MPRAGE" ? "1" : p.sliceMm} mm slices. `
    + "Click or drag an image to move the other two slices. Muscle and lesion signals use illustrative tissue values. "
    + (echoTrainSummary(p, model) && p.ETL > 1 ? "The echo train blurs fine detail along the phase direction (up and down in each image). " : "")
    + `Rendered in ${(performance.now() - t0).toFixed(0)} ms.`;
  renderDixonNote(dix);
  renderKspace();
}

// ---- k-space tab: the axial slice's k-space at the acquired matrix, and the image rebuilt from the filled part ----
const kwl = { window: 1, level: 0.5 };

function showViewerTab(which) {
  const k = which === "kspace";
  $("tabBtnImages").setAttribute("aria-selected", !k); $("tabBtnKspace").setAttribute("aria-selected", k);
  $("tabImages").hidden = k; $("tabKspace").hidden = !k;
  if (k) renderKspace();
}
$("tabBtnImages").addEventListener("click", () => showViewerTab("images"));
$("tabBtnKspace").addEventListener("click", () => showViewerTab("kspace"));

let kPending = false;
function scheduleKspace() {
  if (kPending) return;
  kPending = true;
  requestAnimationFrame(() => { kPending = false; renderKspace(); });
}
for (const el of document.querySelectorAll("input[name=kRegion]")) el.addEventListener("change", scheduleKspace);
for (const id of ["kKy", "kKx"]) $(id).addEventListener("input", scheduleKspace);
$("kAutoWl").addEventListener("change", scheduleKspace);
for (const id of ["kWindow", "kLevel"]) $(id).addEventListener("input", () => {
  $("kAutoWl").checked = false; kwl.window = Number($("kWindow").value); kwl.level = Number($("kLevel").value); scheduleKspace();
});

function paint(canvas, rgba, nx, ny) {
  canvas.width = nx; canvas.height = ny;
  canvas.getContext("2d").putImageData(new ImageData(rgba, nx, ny), 0, 0);
}

// Current k-space of the noise-free axial image (including the EPI ghost), cached while nothing that shapes it changes.
let kCache = { key: "", K: null };
function currentKspace() {
  const { sampled, key: sKey } = sampleCache.axial, { nx, ny } = sampled;
  const lut = labelSignals(model, p);
  const train = echoTrainLabelWeights(p, model, ny); // each tissue's lines weighted by the T2 decay of the echo that fills them
  const key = [sKey, Array.from(lut).join(","), p.seq, p.ghostPct,
    train ? [p.ETL, model.timing.effIdx, model.timing.espMs, p.pfFraction].join(",") : ""].join("|");
  if (kCache.key !== key) {
    if (train) {
      const c = echoTrainComplex(sampled, lut, train);
      kCache = { key, K: kspaceOf(c.re, nx, ny, c.im) };
    } else {
      let v = composeSignal(sampled, lut);
      if (p.seq === "EPI (single-shot)") v = addGhost(v, nx, ny, (p.ghostPct ?? 0) / 100);
      kCache = { key, K: kspaceOf(v, nx, ny) };
    }
  }
  return { K: kCache.K, nx, ny };
}

// ---- acquisition animation: fill k-space in the sequence's own order ----
// anim.view is the plan whose trajectory is drawn (the simplified 16-line one, or the real one); anim.full always drives
// the k-space fill and the reconstruction, at the same fraction of the scan.
const ANIM_SECONDS = 9; // one pass at 1x speed
const anim = { active: false, playing: false, full: null, view: null, key: "", t: 0, lastT: 0 };
const planKey = () => [p.seq, p.freqMatrix, p.phaseMatrix, p.pfFraction, p.ETL, model?.timing?.effIdx, p.TR, p.NEX].join("|");
const viewLength = () => anim.view.readouts.length;

function buildPlans() {
  const { nx, ny } = sampleCache.axial.sampled;
  const opts = { effIdx: model.timing.effIdx ?? 0, scanSec: model.scanSec };
  anim.full = acquisitionPlan(p, nx, ny, opts);
  anim.view = $("kSimple").checked ? acquisitionPlan(p, nx, ny, { ...opts, simple: true }) : anim.full;
}

function setAnimControls() {
  const locked = anim.active;
  for (const el of document.querySelectorAll("input[name=kRegion]")) el.disabled = locked;
  $("kKy").disabled = $("kKx").disabled = locked;
  const midway = anim.active && anim.t > 0 && anim.t < viewLength();
  $("kPlay").textContent = anim.playing ? "❚❚ Pause" : midway ? "▶ Resume" : "▶ Play acquisition";
  $("kReset").disabled = $("kProgress").disabled = !locked;
  $("kBack").disabled = !locked || anim.t <= 0;
  $("kFwd").disabled = locked && anim.t >= viewLength();
}

function startAnim() {
  buildPlans();
  anim.key = planKey();
  anim.active = true;
  anim.t = 0;
}

function stopAnim() {
  anim.active = anim.playing = false;
  anim.full = anim.view = null;
  setAnimControls();
}

function tick(time) {
  if (!anim.playing) return;
  const dt = anim.lastT ? (time - anim.lastT) / 1000 : 0;
  anim.lastT = time;
  const n = viewLength();
  anim.t = Math.min(n, anim.t + (dt * n * Number($("kSpeed").value)) / ANIM_SECONDS);
  if (anim.t >= n) anim.playing = false;
  renderKspace();
  if (anim.playing) requestAnimationFrame(tick);
  else setAnimControls();
}

$("kPlay").addEventListener("click", () => {
  if (anim.playing) { anim.playing = false; setAnimControls(); return; }
  if (!anim.active || anim.t >= viewLength()) startAnim();
  anim.playing = true; anim.lastT = 0;
  setAnimControls();
  requestAnimationFrame(tick);
});
$("kReset").addEventListener("click", () => { stopAnim(); renderKspace(); });
$("kProgress").addEventListener("input", () => {
  anim.playing = false; anim.t = (Number($("kProgress").value) / 1000) * viewLength(); renderKspace();
});
for (const [id, dir] of [["kBack", -1], ["kFwd", 1]]) {
  $(id).addEventListener("click", () => {
    if (!anim.active) startAnim();
    anim.playing = false;
    anim.t = stepProgress(anim.view, anim.t, dir);
    renderKspace();
  });
}
$("kSimple").addEventListener("change", () => {
  if (!anim.active) return;
  const frac = anim.t / viewLength();
  buildPlans();
  anim.t = frac * viewLength();
  renderKspace();
});

// Draw the trajectory over the k-space panel: readouts so far, EPI blips (solid) or jumps between lines (dashed),
// the line being read (bright) and a cursor with an arrowhead pointing along the read direction.
function drawTrajectory(plan, t) {
  const svg = $("kTraj");
  if (!plan) { svg.innerHTML = ""; return; }
  const W = svg.clientWidth || 1, H = svg.clientHeight || 1;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const { segments, dot } = trajectory(plan, t);
  const d = { readout: "", current: "", blip: "", jump: "" };
  for (const s of segments) d[s.kind] += `M${(s.x0 * W).toFixed(1)},${(s.y0 * H).toFixed(1)}L${(s.x1 * W).toFixed(1)},${(s.y1 * H).toFixed(1)}`;
  // a coarse (simplified) path is drawn bold, with an arrowhead mid-way along every finished line to show its direction
  const coarse = plan.ny <= 64;
  const w = coarse ? 2.2 : 0.8, path = coarse ? "#d6f1ff" : "rgba(120,205,255,.55)";
  let out = `<path d="${d.readout}" stroke="${path}" stroke-width="${w}" fill="none"/>`
    + `<path d="${d.blip}" stroke="${path}" stroke-width="${w}" fill="none"/>`
    + `<path d="${d.jump}" stroke="rgba(220,220,220,${coarse ? 0.55 : 0.4})" stroke-width="${coarse ? 1.3 : 0.8}" stroke-dasharray="5 4" fill="none"/>`
    + `<path d="${d.current}" stroke="#7fd8ff" stroke-width="${coarse ? 3.5 : 2.5}" fill="none"/>`;
  if (coarse) {
    for (const s of segments) {
      if (s.kind !== "readout") continue;
      const dir = Math.sign(s.x1 - s.x0), x = ((s.x0 + s.x1) / 2) * W, y = s.y0 * H, a = 7 * dir;
      out += `<polygon points="${(x + a).toFixed(1)},${y.toFixed(1)} ${(x - a).toFixed(1)},${(y - 5).toFixed(1)} ${(x - a).toFixed(1)},${(y + 5).toFixed(1)}" fill="#d6f1ff"/>`;
    }
  }
  if (dot) {
    const x = dot.x * W, y = dot.y * H, a = 9 * dot.dir;
    out += `<polygon points="${(x + a).toFixed(1)},${y.toFixed(1)} ${(x - a * 0.2).toFixed(1)},${(y - 6).toFixed(1)} ${(x - a * 0.2).toFixed(1)},${(y + 6).toFixed(1)}" fill="#ffffff" stroke="#1a1a1a" stroke-width="1"/>`
      + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#7fd8ff" stroke="#ffffff" stroke-width="1.2"/>`;
  }
  svg.innerHTML = out;
}

function renderKspace() {
  if (!model || $("tabKspace").hidden || !sampleCache.axial) return;
  const t0 = performance.now();
  if (anim.active && anim.key !== planKey()) stopAnim(); // the scan changed: back to the slider view
  const { K, nx, ny } = currentKspace();
  let mask, note;
  const opts = { region: document.querySelector("input[name=kRegion]:checked").value, kyPct: +$("kKy").value, kxPct: +$("kKx").value,
    centric: p.seq === "FSE" };
  const { first } = partialFourierRows(ny, p.pfFraction);
  if (anim.active) {
    const n = viewLength(), frac = anim.t / n, full = anim.full, tFull = frac * full.readouts.length;
    mask = maskAt(full, tFull);
    $("kProgress").value = Math.round(frac * 1000);
    $("kClock").textContent = `${formatTime(frac * full.passSec)} of ${formatTime(full.passSec)}`
      + (full.nex > 1 ? ` (one of ${full.nex} averages)` : "") + ` · ${progressLabel(full, tFull)}`;
    $("kOrder").textContent = anim.view.label + "."
      + (anim.view !== full ? ` The trajectory is drawn on a simplified ${anim.view.ny}-line grid; k-space and the image use the full ${full.ny} lines.` : "");
    note = (first > 0 ? `Partial Fourier: the top ${first} ky rows are never acquired. ` : "")
      + (tFull < full.readouts.length ? "The line being read is highlighted in blue. " : "Acquisition complete. ")
      + "Press Reset to return to the fill sliders.";
    drawTrajectory(anim.view, anim.t);
    $("kCanvas").style.filter = anim.view !== full ? "brightness(.45)" : ""; // let the simplified path stand out
  } else {
    const fill = fillMask(nx, ny, opts);
    mask = combineMasks(fill.mask, partialFourierMask(nx, ny, p.pfFraction));
    $("kClock").textContent = "";
    $("kOrder").textContent = "";
    drawTrajectory(null);
    $("kCanvas").style.filter = "";
    note = `${fill.rows.length} of ${ny} ky rows and ${fill.cols.length} of ${nx} kx columns selected. `
      + (first > 0 ? `Partial Fourier: the top ${first} ky rows are never acquired and are zero-filled. ` : "")
      + "Noise is added at the filled points only, scaled so a full acquisition matches the images. "
      + (opts.region === "Edges" ? "With edges only, the image is faint; adjust window/level if needed. " : "");
  }
  if (p.seq === "Dixon") note = "Dixon: this is the k-space of the in-phase echo; the opposed-phase echo fills a second k-space in the same TR. " + note;
  const rec = reconstruct(K, mask, nx, ny, model.noiseFloor);
  const auto = autoWindowLevelObject(rec);
  if ($("kAutoWl").checked) { kwl.window = auto.window; kwl.level = auto.level; }
  const w = $("kWindow"), l = $("kLevel");
  w.max = Math.max(0.5, 4 * auto.window).toFixed(3); l.max = Math.max(0.5, 3 * auto.level + 2 * auto.window).toFixed(3);
  w.value = kwl.window; l.value = kwl.level; w.disabled = l.disabled = $("kAutoWl").checked;
  $("kWindowV").textContent = kwl.window.toFixed(3); $("kLevelV").textContent = kwl.level.toFixed(3);
  $("kKyV").textContent = `${opts.kyPct}%`; $("kKxV").textContent = `${opts.kxPct}%`;
  $("kKyLabel").textContent = opts.centric ? "ky fill (rows, phase), centric order (FSE)" : "ky fill (rows, phase)";
  const kRgba = toInferno(logMagnitude(K, mask));
  for (let i = 0; i < mask.length; i++) if (mask[i] === 2) { kRgba[4 * i] = 110; kRgba[4 * i + 1] = 200; kRgba[4 * i + 2] = 255; }
  paint($("kCanvas"), kRgba, nx, ny);
  paint($("rCanvas"), toRgba(rec, kwl.window, kwl.level), nx, ny);
  // one square per k-space sample; both panels are capped at about half the window height so the controls stay in view
  const fit = (el, aspect) => { el.style.aspectRatio = `${aspect}`; el.style.width = `min(100%, ${(42 * aspect).toFixed(2)}vh)`; el.style.margin = "0 auto"; };
  fit($("kCanvas").parentElement, nx / ny);
  fit($("rCanvas").parentElement, p.fovRead / p.fovPhase);
  $("kSize").textContent = `${nx} kx × ${ny} ky`;
  updateExplorerLink();
  $("kNote").textContent = note + ` Rendered in ${(performance.now() - t0).toFixed(0)} ms.`;
  setAnimControls();
}

// Text drawn by this page (pulse-sequence labels) follows the A / A+ / A++ control; Plotly plots redraw themselves.
window.addEventListener("textsizechange", () => { if (model) { renderPsd(model); renderTrStrip(model); } });

buildControls();
update();
