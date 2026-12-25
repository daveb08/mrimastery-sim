import test from "node:test";
import assert from "node:assert/strict";
import { speedCheck } from "../tools/speedcheck.js";
import { defaultParams, SEQUENCES, computeModel, tissuesAt, csfNullTi } from "./physics.js";
import { protocolMode, builderName, builderParams, protocolTiming, middleSliceFactors, PROTOCOL_DEFAULTS,
  middleSliceIrShift, irResidual, defaultInvThick } from "./protocol.js";
import { sliceTiming } from "../shared/sequence.js";
import { shotRows } from "../kspace/scan.js";

const SLOW = process.env.CI ? 3 : 1;
const mk = (seq, extra = {}) => ({ ...defaultParams(seq, "3.0T"), ...PROTOCOL_DEFAULTS, ...extra });

test("N = 1 is today", () => {
  for (const seq of SEQUENCES) {
    const p = mk(seq, { slices: 1 });
    assert.equal(protocolTiming(p).scanFactor, 1, seq);
    assert.equal(middleSliceFactors(p), null, seq);
  }
});

test("FLAIR and STIR take several slices (mode ir); DIR stays single-slice", () => {
  for (const seq of ["FLAIR", "STIR"]) {
    const t = protocolTiming(mk(seq, { slices: 12 }));
    assert.equal(protocolMode(seq), "ir");
    assert.equal(t.mode, "ir"); assert.equal(t.N, 12);
    assert.ok(Number.isFinite(t.maxSlices) && t.maxSlices >= 1 && t.ir.deltaMs > 0 && t.ir.r0Ms > 0, seq);
    assert.equal(t.scanFactor, t.concatenations);
  }
  const p = mk("DIR", { slices: 20 }), t = protocolTiming(p);
  assert.equal(t.N, 1); assert.equal(t.scanFactor, 1); assert.equal(middleSliceFactors(p), null); assert.equal(middleSliceIrShift(p), null);
});

test("FLAIR with one slice is today's page: no shift, the same model", () => {
  const p = mk("FLAIR", { slices: 1 }), t = protocolTiming(p);
  assert.equal(t.N, 1); assert.equal(t.scanFactor, 1); assert.equal(t.mode, "ir");
  assert.equal(middleSliceIrShift(p), null); assert.equal(middleSliceFactors(p), null);
  const a = computeModel(p, { scanFactor: t.scanFactor, crossTalk: middleSliceFactors(p), irShift: middleSliceIrShift(p) }), b = computeModel(p);
  assert.deepEqual(a.signals, b.signals); assert.deepEqual(a.snrs, b.snrs); assert.equal(a.scanSec, b.scanSec);
});

test("inversion-recovery builder parameters: FSE with the inversion, TI and inversion thickness", () => {
  const P = builderParams(mk("FLAIR", { slices: 12, invThick: 2.5 }));
  assert.equal(P.seq, "FSE"); assert.equal(P.inversion, "IR"); assert.equal(P.TI, 2500); assert.equal(P.invThick, 2.5);
  assert.equal(builderName(mk("STIR", { ETL: 1 })), "SE");
  assert.equal(builderParams(mk("FSE", { slices: 5 })).inversion, "none");
});

test("a missing or bad inversion thickness falls back: 2 for FLAIR, 1 for STIR, clamped to 1-3", () => {
  for (const bad of [undefined, NaN, null, "x"]) {
    assert.equal(builderParams(mk("FLAIR", { slices: 3, invThick: bad })).invThick, 2);
    assert.equal(builderParams(mk("STIR", { slices: 3, invThick: bad })).invThick, 1);
  }
  assert.equal(builderParams(mk("FLAIR", { slices: 3, invThick: 9 })).invThick, 3);
  assert.equal(builderParams(mk("FLAIR", { slices: 3, invThick: 0.2 })).invThick, 1);
  assert.equal(defaultInvThick("FLAIR"), 2); assert.equal(defaultInvThick("STIR"), 1); assert.equal(defaultInvThick("FSE"), 1);
});

test("irResidual: the nulled tissue's signal against its signal without the inversion", () => {
  const p = mk("FLAIR"), T1 = tissuesAt("3.0T").CSF.T1, den = 1 - Math.exp(-p.TR / T1);
  const atNull = { ...p, TI: csfNullTi(p.TR, T1) };
  assert.equal(irResidual(atNull).tissue, "CSF");
  assert.ok(irResidual(atNull).alone < 0.01 && irResidual(atNull).value < 0.01);
  const r = irResidual(atNull, 0.2);
  assert.ok(Math.abs(r.value - 0.2 / den) < 1e-3 && r.alone < 0.01, JSON.stringify(r));
  assert.equal(irResidual(mk("STIR")).tissue, "Fat");
  assert.equal(irResidual(mk("FSE")), null); assert.equal(irResidual(mk("DIR")), null);
});

const FLAIR12 = { slices: 12, gapPct: 20, sliceOrder: "interleaved", invThick: 2 };
test("default FLAIR with 12 slices: one concatenation leaves clearly more CSF than two; cross-talk off gives no shift", () => {
  const res = (c) => { const p = mk("FLAIR", { ...FLAIR12, concatenations: c }); return irResidual(p, middleSliceIrShift(p).CSF); };
  const one = res(1), two = res(2);
  assert.ok(one.value - two.value > 0.05, `1: ${one.value}, 2: ${two.value}`);
  assert.ok(Math.abs(two.value - two.alone) < 0.02);
  assert.equal(middleSliceIrShift(mk("FLAIR", { ...FLAIR12, crossTalkOn: false })), null);
  assert.equal(middleSliceFactors(mk("FLAIR", FLAIR12)), null);
});

test("changing only TI or only the inversion thickness changes the timing or the shift (cache key)", () => {
  const a = protocolTiming(mk("FLAIR", { ...FLAIR12, TI: 2500 })), b = protocolTiming(mk("FLAIR", { ...FLAIR12, TI: 1500 }));
  assert.notEqual(a.ir.r0Ms, b.ir.r0Ms);
  const s2 = middleSliceIrShift(mk("FLAIR", { ...FLAIR12, concatenations: 1 })).CSF, s1 = middleSliceIrShift(mk("FLAIR", { ...FLAIR12, concatenations: 1, invThick: 1 })).CSF;
  assert.notEqual(s1, s2);
});

test("32 slices, ETL 32, 3x inversion: finite shifts, and a TI change recomputes in under 500 ms", () => {
  const base = { slices: 32, ETL: 32, TE: 120, invThick: 3 };
  for (const v of Object.values(middleSliceIrShift(mk("FLAIR", base)))) assert.ok(Number.isFinite(v));
  const t0 = performance.now();
  const s = middleSliceIrShift(mk("FLAIR", { ...base, TI: 2550 }));
  const ms = performance.now() - t0;
  for (const v of Object.values(s)) assert.ok(Number.isFinite(v));
  speedCheck("32 slices, ETL 32, 3x inversion: a TI change recomputes", ms, 500 * SLOW);
});

test("MPRAGE ignores slices", () => {
  const p = mk("MPRAGE", { slices: 20 }), t = protocolTiming(p);
  assert.equal(protocolMode("MPRAGE"), "3d");
  assert.equal(t.N, 1); assert.equal(t.scanFactor, 1);
});

test("bSSFP is slice by slice", () => {
  const p = mk("bSSFP", { slices: 10 }), t = protocolTiming(p);
  assert.equal(t.mode, "sequential"); assert.equal(t.scanFactor, 10); assert.equal(middleSliceFactors(p), null);
});

test("builder names", () => {
  assert.equal(builderName(mk("FSE", { ETL: 1 })), "SE");
  assert.equal(builderName(mk("FSE", { ETL: 8 })), "FSE");
  assert.equal(builderName(mk("GRE")), "GRE");
  assert.equal(builderName(mk("DWI")), "EPI");
  assert.equal(builderName(mk("EPI (single-shot)")), "EPI");
  assert.equal(builderParams(mk("GRE")).seq, "GRE");
});

test("odd matrices stay finite", () => {
  for (const p of [mk("FSE", { freqMatrix: 320, phaseMatrix: 192, slices: 12 }), mk("EPI (single-shot)", { phaseMatrix: 512, ETL: 512, slices: 12 })]) {
    const t = protocolTiming(p);
    assert.ok(Number.isFinite(t.slotMs), p.seq); assert.ok(t.maxSlices >= 1); assert.ok(t.concatenations >= 1);
  }
});

// The true two-page check (the explorer's own scan.tr and shot count, with its concatenations control) belongs to Task 7.
test("parameter mapping matches the explorer's", () => {
  const p = mk("GRE", { freqMatrix: 128, phaseMatrix: 128, fovRead: 240, fovPhase: 240, BW: 260, TR: 100, slices: 20, NEX: 1, pfFraction: 1 });
  const t = protocolTiming(p);
  // the builder inputs the explorer would use for the same protocol (hand-built here, not kspace/ui.js params()); builderParams must map to them and give the same sliceTiming
  const P = { seq: "GRE", nx: 128, ny: 128, fovRead: 240, fovPhase: 240, bw: 260, TE: p.TE, TR: 100, ETL: p.ETL, flip: p.FA, sliceMm: p.sliceMm,
    slices: 20, gapPct: 20, sliceOrder: "interleaved", concatenations: "auto", overflow: "passes", inversion: "none" };
  const e = sliceTiming(P, shotRows("GRE", P).rowsPerShot[0][0]);
  assert.equal(t.maxSlices, e.maxSlices); assert.equal(t.concatenations, e.concatenations);
  const explorerSec = (100 * 128 * e.concatenations) / 1000;
  assert.ok(Math.abs(explorerSec - computeModel(p, { scanFactor: t.scanFactor }).scanSec) < 1e-9);
});

test("cross-talk factors", () => {
  const p = mk("FSE", { ETL: 1, slices: 8, gapPct: 0 });
  const f = middleSliceFactors(p);
  for (const k of ["WM", "GM", "CSF", "Fat", "muscle", "lesion"]) assert.ok(Number.isFinite(f[k]), k);
  assert.ok(f.WM < 1);
  assert.equal(middleSliceFactors({ ...p, crossTalkOn: false }), null);
});

test("speed", () => {
  const lim = process.env.CI ? 150 : 50;
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const p = mk("FSE", { ETL: 16, slices: 32, gapPct: 10 * i });
    const t0 = performance.now(); middleSliceFactors(p); best = Math.min(best, performance.now() - t0);
  }
  speedCheck("FSE ETL 16, 32 slices: slice factors, best of 5", best, lim);
  const p = mk("FSE", { ETL: 16, slices: 32, gapPct: 0 });
  const t0 = performance.now(); middleSliceFactors(p);
  speedCheck("FSE ETL 16, 32 slices: slice factors again (cached)", performance.now() - t0, 5 * SLOW);
});

test("EPI and DWI are timed at an EPI readout bandwidth", () => {
  const e = protocolTiming(mk("EPI (single-shot)", { slices: 20 })), d = protocolTiming(mk("DWI", { slices: 20 }));
  assert.ok(e.maxSlices > 1); assert.ok(e.slotMs < 300, `slot ${e.slotMs}`); // 256 lines at 1500 Hz/px; the brief guessed under 200 ms
  assert.ok(Math.abs(d.slotMs - e.slotMs) < 1e-9);
});

test("irResidual reports how much the neighbours add, even when that happens to lower the residual (TI below the null)", () => {
  const p = mk("FLAIR", { ...FLAIR12, concatenations: 1, TI: 2000 });
  const r = irResidual(p, middleSliceIrShift(p).CSF);
  assert.ok(r.value < r.alone, JSON.stringify(r)); // the lone-slice term is negative here, the neighbours push it towards zero
  assert.ok(r.added >= 0.05, JSON.stringify(r));
  assert.equal(irResidual(p).added, 0);
});

test("Dixon packs slices like a gradient echo, long enough for the second echo, with no stray TE message", () => {
  const p = { ...PROTOCOL_DEFAULTS, ...defaultParams("Dixon", "3.0T"), fovRead: 280, fovPhase: 280, slices: 8 };
  assert.equal(protocolMode("Dixon"), "packed");
  assert.equal(builderName(p), "DIXON");
  assert.equal(builderParams(p).TE, Math.min(p.TEop, p.TEip));
  assert.equal(builderParams(p).TE2, Math.max(p.TEop, p.TEip));
  assert.equal(builderParams({ ...p, seq: "GRE" }).TE2, undefined);
  const t = protocolTiming(p);
  assert.equal(t.mode, "packed"); assert.equal(t.N, 8);
  assert.ok(Number.isFinite(t.maxSlices) && t.maxSlices >= 1);
  assert.ok(!t.messages.some((m) => /TE too short/.test(m)));
  const f = middleSliceFactors(p);
  for (const v of Object.values(f)) assert.ok(Number.isFinite(v) && v > 0);
  const later = protocolTiming({ ...p, dixAuto: false, TEip: 9 });
  assert.ok(later.slotMs > t.slotMs, "a later second echo lengthens the slice block");
});
