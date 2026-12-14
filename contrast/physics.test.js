import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as P from "./physics.js";
import * as D from "./dixon.js";

const golden = JSON.parse(readFileSync(new URL("./golden.json", import.meta.url), "utf8"));
const near = (a, b, rtol = 1e-11, atol = 1e-13, msg = "") =>
  assert.ok(Math.abs(a - b) <= atol + rtol * Math.abs(b), `${msg} ${a} != ${b}`);

const FN = {
  fse: P.fseSignal, gre: P.greSignal, flair: P.flairSignal, bssfp: P.bssfpSignal, dir: P.dirSignal,
  dwi: P.dwiSignal, mprage: P.mprageSignal, epi: P.epiSignal,
  csfNullTi: P.csfNullTi, ernstAngle: P.ernstAngle, bssfpOptimalFa: P.bssfpOptimalFa, dirNullTi2: P.dirNullTi2,
};

// ---- golden values: the signal equations and helpers were computed with the original Python physics; the scan-time and
// pipeline cases were re-recorded from this model after the 2026-11-16 accuracy fixes (lines in the noise, DWI time, tables) ----

test(`signal equations match Python (${golden.signals.length} cases)`, () => {
  for (const g of golden.signals) near(FN[g.fn](...g.args), g.value, 1e-11, 1e-14, `${g.fn}(${g.args})`);
});

test(`helper functions match Python (${golden.helpers.length} cases)`, () => {
  for (const g of golden.helpers) {
    const v = FN[g.fn](...g.args);
    if (g.value === null) assert.equal(v, null, `${g.fn}(${g.args})`);
    else near(v, g.value, 1e-9, 1e-9, `${g.fn}(${g.args})`);
  }
});

test("scan time matches the recorded reference for every sequence", () => {
  for (const g of golden.scanTime) near(P.calcScanTime(...g.args), g.value, 1e-12, 0, `${g.args}`);
});

test(`the Signal -> Noise -> SNR chain matches the recorded reference (${golden.pipeline.length} scenarios)`, () => {
  for (const g of golden.pipeline) {
    const m = P.computeModel({ ...g.params, seq: g.seq, field: g.field });
    const tag = `${g.seq} ${g.field}`;
    for (const t of P.TISSUE_NAMES) {
      near(m.baseSignals[t], g.baseSignals[t], 1e-11, 1e-14, `${tag} base ${t}`);
      near(m.signals[t], g.signals[t], 1e-11, 1e-14, `${tag} signal ${t}`);
      near(m.snrs[t], g.snrs[t], 1e-11, 1e-12, `${tag} snr ${t}`);
    }
    near(m.noiseFloor, g.noiseFloor, 1e-12, 0, `${tag} noise`);
    near(m.voxelVol, g.voxelVol, 1e-12, 0, `${tag} voxel`);
    near(m.volScale, g.volScale, 1e-12, 0, `${tag} volScale`);
    near(m.scanSec, g.scanSec, 1e-12, 0, `${tag} scan time`);
  }
});

test("signals, SNR and CNR are not rounded: signal = base signal x volume scale x sqrt(partial Fourier)", () => {
  for (const [seq, over] of [["FSE", { TE: 100 }], ["GRE", {}], ["FLAIR", { pfFraction: 0.75 }], ["MPRAGE", {}]]) {
    const p = { ...P.defaultParams(seq, "3.0T"), ...over }, m = P.computeModel(p);
    for (const t of P.TISSUE_NAMES) {
      const want = m.baseSignals[t] * m.volScale * Math.sqrt(p.pfFraction);
      near(m.signals[t], want, 1e-12, 1e-15, `${seq} signal ${t}`);
      near(m.snrs[t], want / m.noiseFloor, 1e-12, 1e-12, `${seq} snr ${t}`);
    }
    const d = Math.abs(m.baseSignals.WM - m.baseSignals.GM) * m.volScale * Math.sqrt(p.pfFraction) / m.noiseFloor;
    near(m.cnr.wmGm, d, 1e-9, 1e-12, `${seq} CNR WM-GM`);
  }
});

// ---- tables ----

test("tables are complete and the field-specific T1/T2 override the base table", () => {
  assert.deepEqual(P.FIELDS, ["0.064T", "0.5T", "1.0T", "1.5T", "3.0T", "4.7T", "7.0T", "9.4T", "11.7T"]);
  for (const f of P.FIELDS) {
    assert.ok(P.FIELD_SNR_SCALE[f] > 0 && P.TR_MAX_BY_FIELD[f] > 0);
    for (const t of P.TISSUE_NAMES) assert.ok(P.tissuesAt(f)[t].T1 > 0);
  }
  const wm3 = P.tissuesAt("3.0T").WM;
  assert.equal(wm3.T1, 832); assert.equal(wm3.T2, 80); assert.equal(wm3.T2s, 53);
  assert.equal(wm3.PD, 0.7); assert.equal(wm3.ADC, 0.0007); // PD and ADC come from the base table
  assert.notEqual(P.TISSUES_BASE.WM.T1, wm3.T1, "the base T1 is overwritten at runtime");
  assert.throws(() => P.tissuesAt("2.0T"));
  assert.equal(P.SEQUENCES.length, 10);
  assert.equal(Object.keys(P.PROTOCOL_PRESETS).length, 9);
});

test("noise reference and reference voxel", () => {
  near(P.REF_VOXEL_VOL, 4.39453125, 1e-12);
  near(P.NOISE_REF, Math.sqrt(200) / (4.39453125 * 200), 1e-12);
  const m = P.computeModel(P.defaultParams("FSE", "3.0T"));
  near(m.noiseFloor, P.NOISE_REF, 1e-12);
  // at the 2-D reference geometry the volume scale is 400/256 squared times 5/5.
  assert.ok(m.volScale > 1);
});

// ---- Python rounding ----

test("round-half-even matches Python's round()", () => {
  const cases = [[0.5, 0], [1.5, 2], [2.5, 2], [3.5, 4], [-0.5, -0], [-1.5, -2], [2.4, 2], [2.6, 3]];
  for (const [x, want] of cases) assert.equal(P.roundHalfEven(x) + 0, want + 0, `${x}`); // +0 folds -0 into 0
});

// ---- model properties ----

test("signals respond to the physics: T1 weighting, T2 weighting, fat saturation, flip angle", () => {
  const base = P.defaultParams("FSE", "3.0T");
  const t1w = P.computeModel({ ...base, TR: 600, TE: 15 }).baseSignals;
  assert.ok(t1w.WM > t1w.GM && t1w.GM > t1w.CSF, "T1w: WM > GM > CSF");
  const t2w = P.computeModel({ ...base, TR: 4000, TE: 100 }).baseSignals;
  assert.ok(t2w.CSF > t2w.GM && t2w.CSF > t2w.WM, "T2w: CSF brightest");
  const on = P.computeModel({ ...base, fatSat: true }).baseSignals.Fat;
  const off = P.computeModel({ ...base, fatSat: false }).baseSignals.Fat;
  near(on, off * 0.05, 1e-12);
  assert.equal(P.computeModel({ ...base, fatSat: true }).baseSignals.WM, P.computeModel(base).baseSignals.WM);
  const g1 = P.greSignal(700, 10, 10, 832, 26, 0.7), g2 = P.greSignal(700, 10, 60, 832, 26, 0.7);
  assert.notEqual(g1, g2);
});

test("null points: FLAIR TI nulls CSF, STIR TI nulls fat, DIR TI2 nulls WM", () => {
  const t = P.tissuesAt("3.0T");
  const TR = 9000, ti = P.csfNullTi(TR, t.CSF.T1);
  assert.ok(P.flairSignal(TR, ti, 0, t.CSF.T1, t.CSF.T2, 1) < 1e-9);
  const tiFat = P.csfNullTi(3000, t.Fat.T1);
  assert.ok(P.flairSignal(3000, tiFat, 0, t.Fat.T1, t.Fat.T2, 1) < 1e-9);
  const ti2 = P.dirNullTi2(8000, 3400, t.WM.T1);
  assert.ok(ti2 > 100 && ti2 < 3400);
  assert.ok(P.dirSignal(8000, 3400, ti2, 0, t.WM.T1, t.WM.T2, 0.7) < 0.01);
  near(P.csfNullTi(1e9, 1000), 1000 * Math.LN2, 1e-9); // TR >> T1 limit
  assert.equal(P.dirNullTi2(8000, 20, 832), null, "no null inside an empty search window");
});

test("Ernst angle maximises GRE signal; bSSFP optimal FA maximises bSSFP signal", () => {
  const t = P.tissuesAt("3.0T").WM;
  const ernst = P.ernstAngle(100, t.T1);
  const at = (a) => P.greSignal(100, 0, a, t.T1, 1e9, 1);
  assert.ok(at(ernst) >= at(ernst - 5) && at(ernst) >= at(ernst + 5));
  const opt = P.bssfpOptimalFa(5, t.T1, t.T2);
  const bs = (a) => P.bssfpSignal(5, a, t.T1, t.T2, 1);
  assert.ok(bs(opt) >= bs(opt - 3) && bs(opt) >= bs(opt + 3) - 1e-3);
});

test("noise scales with BW, NEX and field, not with the frequency matrix or slice; SNR scales with voxel volume", () => {
  const base = P.defaultParams("FSE", "3.0T");
  const m0 = P.computeModel(base);
  near(P.computeModel({ ...base, BW: 800 }).noiseFloor, m0.noiseFloor * 2, 1e-12);
  near(P.computeModel({ ...base, NEX: 4 }).noiseFloor, m0.noiseFloor / 2, 1e-12);
  assert.equal(P.computeModel({ ...base, TR: 800, TE: 20, freqMatrix: 128, sliceMm: 8 }).noiseFloor, m0.noiseFloor);
  near(P.computeModel({ ...base, field: "1.5T" }).noiseFloor, m0.noiseFloor * 2, 1e-12);
  const double = P.computeModel({ ...base, sliceMm: 10 });
  near(double.volScale, m0.volScale * 2, 1e-12);
});

test("partial Fourier scales SNR by sqrt(fraction) and scan time by fraction", () => {
  const base = P.defaultParams("FSE", "3.0T");
  const full = P.computeModel(base), pf = P.computeModel({ ...base, pfFraction: 0.5 });
  near(pf.scanSec, full.scanSec * 0.5, 1e-12);
  near(pf.baseSignals.WM, full.baseSignals.WM, 1e-12);
  assert.ok(Math.abs(pf.signals.WM - round(full.signals.WM * Math.sqrt(0.5))) < 0.011);
  function round(x) { return Number(x.toFixed(2)); }
});

// ---- timing constraints and messages ----

test("GRE minimum TE is 7 ms and shorter TEs raise an error", () => {
  assert.equal(P.GRE_MIN_TE_MS, 7);
  const bad = P.computeModel({ ...P.defaultParams("GRE"), TE: 5 }).timing;
  assert.equal(bad.messages[0].level, "error");
  assert.match(bad.messages[0].text, /minimum achievable TE is 7 ms/);
  assert.deepEqual(P.computeModel({ ...P.defaultParams("GRE"), TE: 7 }).timing.messages, []);
});

test("echo spacing comes from the bandwidth: read-out time plus 4 ms for the refocusing pulse and crushers", () => {
  assert.equal(P.echoSpacingMin(200), 9); assert.equal(P.echoSpacingMin(50), 24); assert.equal(P.echoSpacingMin(500), 6);
});

test("FSE: the effective echo is the last one that fits before TEeff at the minimum spacing, anywhere in the train", () => {
  const at = (over) => P.derivedTiming("FSE", { ...P.defaultParams("FSE"), TR: 4000, ...over });
  const t = at({ TE: 80, ETL: 16 }); // 80 / 9 = 8.9 -> eighth echo, spacing 10 ms
  assert.equal(t.effIdx, 7); assert.equal(t.espMs, 10); assert.equal(t.minTR, 160); assert.deepEqual(t.messages, []);
  const far = at({ TE: 100, ETL: 16 }); // eleventh echo: not limited to the six echoes the diagram draws
  assert.equal(far.effIdx, 10); near(far.espMs, 100 / 11, 1e-12);
  const stretched = at({ TE: 80, ETL: 4 }); // a short train: the spacing stretches so the last echo reaches TEeff
  assert.equal(stretched.effIdx, 3); assert.equal(stretched.espMs, 20);
  const lowBw = at({ TE: 80, ETL: 16, BW: 50 }); // a long read-out: fewer, wider-spaced echoes before TEeff
  assert.equal(lowBw.effIdx, 2); near(lowBw.espMs, 80 / 3, 1e-12);
  for (let TE = 10; TE <= 300; TE += 5) for (const ETL of [1, 2, 8, 16, 32]) {
    const x = at({ TE, ETL });
    assert.ok(x.espMs >= 9 - 1e-9 && x.effIdx >= 0 && x.effIdx <= ETL - 1, `TE ${TE} ETL ${ETL}`);
    near((x.effIdx + 1) * x.espMs, TE, 1e-9, 0, "the effective echo sits exactly at TEeff");
  }
});

test("FSE: a TR shorter than the echo train, or a TE shorter than one echo spacing, is an error", () => {
  const short = P.derivedTiming("FSE", { ...P.defaultParams("FSE"), TE: 80, ETL: 16, TR: 150 });
  assert.match(short.messages[0].text, /TR too short: minimum TR for current ETL and TEeff is 160 ms/);
  const te = P.derivedTiming("FSE", { ...P.defaultParams("FSE"), TE: 10, ETL: 16, TR: 4000, BW: 100 }); // spacing at least 14 ms
  assert.equal(te.messages[0].level, "error");
  assert.match(te.messages[0].text, /TE too short: at this bandwidth the echo spacing cannot be below 14 ms/);
});

test("FLAIR / STIR / DIR minimum TR include the inversion times", () => {
  const f = P.derivedTiming("FLAIR", { ...P.defaultParams("FLAIR"), TR: 2600, TI: 2500, TE: 90, ETL: 16 });
  assert.equal(f.espMs, 9); assert.equal(f.minTR, 2500 + 16 * 9);
  assert.match(f.messages[0].text, /minimum TR for current TI, ETL and TEeff is 2644 ms/);
  const d = P.derivedTiming("DIR", { ...P.defaultParams("DIR"), TR: 4200, TI1: 3400, TI2: 800, TE: 25, ETL: 8 });
  assert.equal(d.espMs, 12.5); assert.equal(d.minTR, 3400 + 800 + 8 * 12.5);
  assert.match(d.messages[0].text, /TI1, TI2, ETL and TEeff/);
});

test("MPRAGE timing violation is a warning; readout train is 7 ms per partition", () => {
  const t = P.derivedTiming("MPRAGE", { ...P.defaultParams("MPRAGE"), TR: 2000, TI: 900, nPartitions: 176 });
  assert.equal(t.readoutTrainMs, 1232);
  assert.equal(t.minTR, 2132);
  assert.equal(t.messages[0].level, "warning");
  assert.deepEqual(P.derivedTiming("MPRAGE", { ...P.defaultParams("MPRAGE"), TR: 2300 }).messages, []);
});

test("EPI: echo index, maximum TEeff and the blocking error", () => {
  const ok = P.derivedTiming("EPI (single-shot)", { ...P.defaultParams("EPI (single-shot)"), TE: 30, phaseMatrix: 128 });
  assert.equal(ok.effIdx, 37); assert.equal(ok.maxTE, 128 * 0.8); assert.equal(ok.blocking, false);
  const bad = P.derivedTiming("EPI (single-shot)", { ...P.defaultParams("EPI (single-shot)"), TE: 150, phaseMatrix: 128 });
  assert.equal(bad.blocking, true);
  assert.match(bad.messages[0].text, /TEeff too long: maximum is 102 ms for 128 phase encodes at ESP 0.8 ms/);
});

// ---- sidebar rules: ranges, defaults, presets ----

test("TR slider ranges per sequence and field strength", () => {
  assert.deepEqual(P.trRange("FLAIR", "0.064T"), { min: 3000, max: 10000, step: 100 });
  assert.deepEqual(P.trRange("FSE", "0.064T"), { min: 500, max: 1000, step: 50 });
  assert.deepEqual(P.trRange("FSE", "3.0T"), { min: 500, max: 6000, step: 50 });
  assert.deepEqual(P.trRange("STIR", "0.064T"), { min: 1000, max: 1050, step: 50 }, "ceiling lifted above the minimum");
  assert.deepEqual(P.trRange("DIR", "1.5T"), { min: 5000, max: 5100, step: 100 });
  assert.deepEqual(P.trRange("DWI", "7.0T"), { min: 3000, max: 10000, step: 100 });
  assert.deepEqual(P.trRange("MPRAGE", "0.5T"), { min: 2000, max: 2100, step: 100 });
  assert.deepEqual(P.trRange("bSSFP", "11.7T"), { min: 3, max: 20, step: 1 });
  assert.deepEqual(P.trRange("EPI (single-shot)", "0.064T"), { min: 500, max: 1000 > 600 ? 1000 : 600, step: 100 });
  assert.deepEqual(P.trRange("EPI (single-shot)", "11.7T"), { min: 500, max: 3000, step: 100 });
  for (const f of P.FIELDS) for (const s of P.SEQUENCES) {
    const r = P.trRange(s, f);
    assert.ok(r.max > r.min, `${s} at ${f}`);
  }
});

test("defaults: every sequence yields a valid, fully-populated model", () => {
  for (const seq of P.SEQUENCES) for (const field of ["0.064T", "3.0T", "11.7T"]) {
    const p = P.defaultParams(seq, field);
    const r = P.trRange(seq, field);
    assert.ok(p.TR >= r.min && p.TR <= r.max, `${seq} ${field} TR ${p.TR}`);
    const m = P.computeModel(p);
    for (const t of P.TISSUE_NAMES) assert.ok(Number.isFinite(m.signals[t]) && Number.isFinite(m.snrs[t]), `${seq} ${t}`);
  }
  assert.equal(P.defaultParams("bSSFP").TE, 2.5);
  assert.equal(P.defaultParams("EPI (single-shot)").ETL, 256);
  assert.equal(P.defaultParams("MPRAGE").sliceMm, 1.0);
  assert.equal(P.defaultParams("FSE").nPartitions, 1);
});

test("protocol presets produce the documented parameters and respect their TR ranges", () => {
  const flair = P.defaultParams("FSE", "3.0T", "FLAIR brain");
  assert.equal(flair.seq, "FLAIR"); assert.equal(flair.TI, 2500); assert.equal(flair.TR, 9000); assert.equal(flair.fovRead, 240);
  const stir = P.defaultParams("FSE", "3.0T", "STIR fat suppression");
  assert.equal(stir.seq, "STIR"); assert.equal(stir.fatSat, false); assert.equal(stir.phaseMatrix, 224);
  const t2 = P.defaultParams("FSE", "3.0T", "T2 FSE brain");
  assert.equal(t2.freqMatrix, 320); assert.equal(t2.pfFraction, 1.0);
  const epi = P.defaultParams("FSE", "3.0T", "EPI BOLD");
  assert.equal(epi.seq, "EPI (single-shot)"); assert.equal(epi.ghostPct, 10); assert.equal(epi.ETL, 128);
  const mp = P.defaultParams("FSE", "3.0T", "MPRAGE 3D T1");
  assert.equal(mp.nPartitions, 176); assert.equal(mp.sliceMm, 1.0);
  for (const name of Object.keys(P.PROTOCOL_PRESETS)) {
    const p = P.defaultParams("FSE", "3.0T", name);
    const m = P.computeModel(p);
    assert.ok(Number.isFinite(m.scanSec) && m.scanSec > 0, name);
  }
});

test("sequence controls list the right sliders", () => {
  assert.deepEqual(P.sequenceControls("FSE").map((c) => c.key), ["TE", "ETL"]);
  assert.deepEqual(P.sequenceControls("DIR").map((c) => c.key), ["TI1", "TI2", "TE", "ETL"]);
  assert.deepEqual(P.sequenceControls("MPRAGE").map((c) => c.key), ["TI", "TE", "FA"]);
  assert.deepEqual(P.sequenceControls("DWI").map((c) => c.key), ["b", "TE"]);
});

test("optimal window/level matches the recorded values", () => {
  const cases = [
    ["FSE", "3.0T", { TR: 4000, TE: 80 }, 0.29194347506407575, 0.41312250302513337],
    ["GRE", "3.0T", { TR: 700, TE: 25, FA: 25 }, 0.0804021314826813, 0.21704960887973068],
    ["FLAIR", "3.0T", { TR: 9000, TE: 90, TI: 2500 }, 0.18764303513959152, 0.16323518957739616],
    ["DWI", "1.5T", { TR: 5000, TE: 80, b: 1000 }, 0.09990176263159838, 0.10369195459477125],
  ];
  for (const [seq, field, over, w, l] of cases) {
    const r = P.optimalWindowLevel({ ...P.defaultParams(seq, field), ...over });
    near(r.window, w, 1e-12, 0, `${seq} window`); near(r.level, l, 1e-12, 0, `${seq} level`);
  }
});

test("key metric per sequence", () => {
  const m = (seq, over = {}) => P.computeModel({ ...P.defaultParams(seq), ...over }).keyMetric;
  assert.deepEqual(m("GRE", { TR: 100 }).label, "Ernst ∠ WM");
  assert.match(m("FLAIR").value, /^\d+ ms$/);
  assert.equal(m("DWI").label, "WM ADC"); assert.equal(m("DWI").value, "0.70 ×10⁻³ mm²/s");
  assert.equal(m("EPI (single-shot)").value, "66 ms  (T2*)"); // GM T2* at 3 T
  assert.equal(m("FSE").label, "Sequence");
});

test("scan-time display splits into minutes and seconds", () => {
  const m = P.computeModel({ ...P.defaultParams("FSE"), TR: 4000, ETL: 16, phaseMatrix: 256 });
  assert.equal(m.scanSec, 64);
  assert.equal(m.scanMinutes, 1); assert.equal(m.scanSeconds, 4);
});

test("extras default to today", () => {
  for (const seq of ["FSE", "GRE", "FLAIR", "STIR", "bSSFP", "DIR", "DWI", "MPRAGE", "EPI (single-shot)"]) {
    const p = P.defaultParams(seq, "3.0T");
    assert.deepEqual(P.computeModel(p), P.computeModel(p, {}));
  }
});

test("scan factor multiplies scan time", () => {
  const p = P.defaultParams("FSE", "3.0T");
  assert.equal(P.computeModel(p, { scanFactor: 3 }).scanSec, 3 * P.computeModel(p).scanSec);
  assert.equal(P.computeModel(p, { scanFactor: 3 }).scanFactor, 3);
});

test("cross-talk scales signal not noise", () => {
  const p = P.defaultParams("FSE", "3.0T");
  const crossTalk = { WM: 0.9, GM: 0.8, CSF: 0.7, Fat: 0.6, muscle: 0.5, lesion: 0.4 };
  const a = P.computeModel(p), b = P.computeModel(p, { crossTalk });
  assert.equal(b.noiseFloor, a.noiseFloor);
  assert.deepEqual(b.crossTalk, crossTalk);
  for (const n of ["WM", "GM", "CSF", "Fat"]) {
    assert.ok(Math.abs(b.signals[n] - a.signals[n] * crossTalk[n]) <= 0.01, n);
    assert.ok(Math.abs(b.snrs[n] - a.snrs[n] * crossTalk[n]) <= 0.02 / a.noiseFloor, n);
  }
});

// ---- accuracy fixes (2026-11-16 review) ----

test("grey matter T2 is longer than white matter T2 at every field, so a longer TE raises grey/white contrast", () => {
  for (const f of P.FIELDS) assert.ok(P.tissuesAt(f).GM.T2 > P.tissuesAt(f).WM.T2, f);
  const t = P.tissuesAt("3.0T");
  assert.equal(t.WM.T2, 80); assert.equal(t.GM.T2, 110); // Wansapura 1999
  const ratio = (TE) => P.fseSignal(4000, TE, t.GM.T1, t.GM.T2, t.GM.PD) / P.fseSignal(4000, TE, t.WM.T1, t.WM.T2, t.WM.PD);
  assert.ok(ratio(100) > ratio(20) * 1.2, "T2 weighting grows with TE");
  const flair = P.computeModel(P.defaultParams("FSE", "3.0T", "FLAIR brain")).baseSignals;
  assert.ok(flair.GM > flair.WM, "FLAIR: grey matter brighter than white");
});

test("T2* of brain tissue follows Peters 2007 at 1.5, 3 and 7 T, shortens as the field rises and never exceeds T2", () => {
  const s = (f, n) => P.tissuesAt(f)[n].T2s;
  assert.deepEqual([s("1.5T", "WM"), s("3.0T", "WM"), s("7.0T", "WM")], [66, 53, 27]);
  assert.deepEqual([s("1.5T", "GM"), s("3.0T", "GM"), s("7.0T", "GM")], [84, 66, 33]);
  for (const n of ["WM", "GM"]) for (let i = 1; i < P.FIELDS.length; i++) {
    assert.ok(s(P.FIELDS[i], n) <= s(P.FIELDS[i - 1], n), `${n} T2* at ${P.FIELDS[i]}`);
  }
  for (const f of P.FIELDS) for (const n of P.TISSUE_NAMES) assert.ok(s(f, n) <= P.tissuesAt(f)[n].T2, `${n} at ${f}`);
});

test("noise falls with the square root of the phase-encode lines: doubling the phase matrix costs 1/sqrt(2) in SNR, not 1/2", () => {
  const base = P.defaultParams("FSE", "3.0T");
  const m0 = P.computeModel(base), m2 = P.computeModel({ ...base, phaseMatrix: 512 });
  near(m2.noiseFloor, m0.noiseFloor / Math.SQRT2, 1e-12);
  near(m2.voxelVol, m0.voxelVol / 2, 1e-12);
  assert.ok(Math.abs(m2.snrs.WM / m0.snrs.WM - Math.SQRT1_2) < 0.02, "SNR ratio");
  // the frequency matrix does not change the read-out time at a fixed bandwidth per pixel, so only the voxel shrinks
  const f2 = P.computeModel({ ...base, freqMatrix: 512 });
  assert.equal(f2.noiseFloor, m0.noiseFloor);
  // halving the phase FOV at a fixed matrix halves the voxel with the same number of lines
  assert.equal(P.computeModel({ ...base, fovPhase: base.fovPhase / 2 }).noiseFloor, m0.noiseFloor);
});

test("3-D MPRAGE: doubling the partitions over the same slab halves the voxel and averages sqrt(2) more", () => {
  const p = P.defaultParams("MPRAGE", "3.0T");
  const a = P.computeModel(p), b = P.computeModel({ ...p, nPartitions: 352 });
  near(b.voxelVol, a.voxelVol / 2, 1e-12);
  near(b.noiseFloor, a.noiseFloor / Math.SQRT2, 1e-12);
  near(a.scanSec, (2300 * 256 * 1) / 1000, 1e-12, 0, "scan time ignores partitions");
});

test("STIR nulls fat with its inversion time, at every field, without the fat-saturation switch", () => {
  for (const field of ["1.5T", "3.0T"]) for (const p of [P.defaultParams("STIR", field), P.defaultParams("FSE", field, "STIR fat suppression")]) {
    assert.equal(p.seq, "STIR"); assert.equal(p.fatSat, false);
    assert.ok(Math.abs(p.TI - P.csfNullTi(p.TR, P.tissuesAt(field).Fat.T1)) <= 5, `${field} TI ${p.TI}`);
    assert.ok(P.computeModel(p).baseSignals.Fat < 0.02, `${field} fat signal`);
  }
  assert.equal(P.defaultParams("STIR", "3.0T").TI, 250);
  assert.equal(P.defaultParams("STIR", "1.5T").TI, 170);
  const ti = P.sequenceControls("STIR").find((c) => c.key === "TI");
  for (const f of P.FIELDS) {
    const v = P.defaultParams("STIR", f).TI;
    assert.ok(v >= ti.min && v <= ti.max && v % ti.step === 0, `${f} TI ${v} fits its slider`);
  }
});

test("protocol presets use a head-sized field of view", () => {
  for (const name of Object.keys(P.PROTOCOL_PRESETS)) {
    if (name === "Custom") continue;
    const p = P.defaultParams("FSE", "3.0T", name);
    assert.equal(p.fovRead, 240, name); assert.equal(p.fovPhase, 240, name);
  }
});

test("DWI is single-shot: one image takes TR x NEX, whatever the matrix", () => {
  assert.equal(P.calcScanTime(5000, 128, 1, 2, "DWI"), 10);
  assert.equal(P.calcScanTime(5000, 256, 1, 2, "DWI"), 10);
  assert.equal(P.computeModel(P.defaultParams("FSE", "3.0T", "DWI b1000")).scanSec, 10);
});

test("3-D MPRAGE is measured against the same reference as 2-D: voxel volume over the 2-D reference voxel, noise averaged over every partition", () => {
  const p = P.defaultParams("FSE", "3.0T", "MPRAGE 3D T1"), m = P.computeModel(p);
  assert.equal(p.seq, "MPRAGE");
  const gre = P.computeModel({ ...P.defaultParams("GRE", "3.0T"), BW: p.BW, NEX: p.NEX, phaseMatrix: p.phaseMatrix });
  near(m.volScale, m.voxelVol / P.REF_VOXEL_VOL, 1e-12, 0, "volume scale");
  near(m.noiseFloor, gre.noiseFloor / Math.sqrt(p.nPartitions), 1e-12, 0, "noise floor");
  // a 1 mm slice of a 2-D scan with 176 averages has the same voxel and the same number of read-outs per voxel
  const same = P.computeModel({ ...P.defaultParams("GRE", "3.0T"), BW: p.BW, phaseMatrix: p.phaseMatrix, fovRead: p.fovRead,
    fovPhase: p.fovPhase, freqMatrix: p.freqMatrix, sliceMm: 1, NEX: 176 });
  near(m.volScale / m.noiseFloor, same.volScale / same.noiseFloor, 1e-12, 0, "SNR per unit signal");
  assert.ok(m.snrs.WM > 5 && m.snrs.WM < 9, `WM SNR ${m.snrs.WM}`);
});

test("CSF T2 follows the measured 3 T and 7 T values and fat T2 barely changes with field", () => {
  assert.equal(P.tissuesAt("3.0T").CSF.T2, 2000);
  assert.equal(P.tissuesAt("7.0T").CSF.T2, 1050); // Spijkerman et al., MAGMA 2018
  const high = ["3.0T", "4.7T", "7.0T", "9.4T", "11.7T"];
  for (let i = 1; i < high.length; i++) {
    const a = P.tissuesAt(high[i - 1]), b = P.tissuesAt(high[i]);
    assert.ok(b.CSF.T2 < a.CSF.T2 && b.CSF.T2 >= 600, `${high[i]} CSF T2`);
    assert.ok(b.CSF.T2s < b.CSF.T2, `${high[i]} CSF T2* below T2`);
    assert.ok(b.Fat.T2 <= a.Fat.T2 && b.Fat.T2 >= 50, `${high[i]} fat T2`);
  }
});

test("flairSignal: an optional shift adds to the longitudinal term (multi-slice inversion recovery)", () => {
  const { csfNullTi, flairSignal, defaultParams, computeModel } = P;
  const T1 = 4000, TR = 9000, TI = csfNullTi(TR, T1);
  assert.equal(flairSignal(TR, 2500, 90, T1, 2000, 1, false, false, 0), flairSignal(TR, 2500, 90, T1, 2000, 1, false, false));
  assert.ok(Math.abs(flairSignal(TR, TI, 90, T1, 2000, 0.9, false, false, 0.2) - 0.9 * 0.2 * Math.exp(-90 / 2000)) < 1e-9);
  const p = { ...defaultParams("FLAIR", "3.0T") };
  const plain = computeModel(p), shifted = computeModel(p, { irShift: { CSF: 0.2 } });
  assert.ok(shifted.baseSignals.CSF > plain.baseSignals.CSF);
  assert.equal(shifted.baseSignals.WM, plain.baseSignals.WM);
  const fse = { ...defaultParams("FSE", "3.0T") };
  assert.deepEqual(computeModel(fse, { irShift: { CSF: 0.2 } }).baseSignals, computeModel(fse).baseSignals);
});

// ---- Dixon (two-point, two echoes of a spoiled gradient echo) ----
test("Dixon defaults: the lowest bandwidth for the adjacent pair, automatic echo times, TE = in-phase", () => {
  const p = P.defaultParams("Dixon", "3.0T");
  assert.equal(p.BW, D.dixonDefaultBW("3.0T", p)); // for this matrix, FOV and slice
  assert.ok(p.BW >= 1000 && p.BW <= 1500);
  assert.equal(p.dixAuto, true);
  near(p.TEip, 2.23684, 1e-4); near(p.TEop, 3.35527, 1e-4); // the earliest pair the gradients can play
  assert.equal(p.TE, p.TEip);
  assert.equal(p.b0On, false);
  assert.equal(P.SEQUENCE_LABELS.Dixon, "Dixon (2-point GRE)");
  assert.equal(P.SEQUENCES.at(-1), "Dixon");
});

test("Dixon: every field strength gives a model without errors and with finite signals", () => {
  for (const field of P.FIELDS) {
    const p = P.defaultParams("Dixon", field), m = P.computeModel(p);
    assert.deepEqual(m.timing.messages.filter((x) => x.level === "error"), [], field);
    for (const t of P.TISSUE_NAMES) assert.ok(Number.isFinite(m.signals[t]) && m.signals[t] >= 0, `${field} ${t}`);
    assert.ok(m.timing.dixon.TE2 < p.TR, field);
    assert.ok(Number.isFinite(m.scanSec) && m.scanSec > 0);
  }
});

test("Dixon signal is the spoiled gradient echo at the in-phase TE, and fat saturation does not apply", () => {
  const p = P.defaultParams("Dixon", "3.0T"), fat = P.tissuesAt("3.0T").Fat;
  near(P.tissueSignal("Dixon", p, fat, true), P.greSignal(p.TR, p.TEip, p.FA, fat.T1, fat.T2s, fat.PD));
  near(P.tissueSignal("Dixon", { ...p, fatSat: true }, fat, true), P.tissueSignal("Dixon", p, fat, true));
  assert.equal(P.applyDixon({ ...p, fatSat: true }).fatSat, false);
  assert.equal(P.computeModel(p).keyMetric.value, "447 Hz");
  assert.equal(P.calcScanTime(200, 256, 1, 1, "Dixon"), P.calcScanTime(200, 256, 1, 1, "GRE"));
});

test("applyDixon: automatic follows field and bandwidth; hand-set echo times are kept and checked", () => {
  const p = P.defaultParams("Dixon", "3.0T");
  const lower = P.applyDixon({ ...p, BW: 200 });
  assert.ok(lower.TEop > p.TEop && lower.TE === lower.TEip);
  const hand = P.applyDixon({ ...p, dixAuto: false, TEop: 1.5, TEip: 2.0 });
  assert.equal(hand.TEop, 1.5); assert.equal(hand.TEip, 2.0); assert.equal(hand.TE, 2.0);
  assert.ok(P.computeModel(hand).timing.messages.some((x) => x.level === "error" && /too close/.test(x.text)));
  const other = { seq: "FSE", TE: 80, fatSat: true };
  assert.deepEqual(P.applyDixon({ ...other }), other);
});
