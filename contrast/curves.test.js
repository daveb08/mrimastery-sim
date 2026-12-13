import test from "node:test";
import assert from "node:assert/strict";
import { sweep, sweepSpec, cnrSweep, CNR_PAIRS, voxelCurve, voxelNullFraction } from "./curves.js";
import { defaultParams, computeModel, tissuesAt, tissueSignal, SEQUENCES } from "./physics.js";

test("a TR sweep passes through the model's value at the current TR", () => {
  const p = defaultParams("FSE", "3.0T"); // TR 4000
  const { x, y } = sweep("FSE", p, "TR", 2 * p.TR, 120);
  const i = x.findIndex((v) => Math.abs(v - p.TR) < 1e-9);
  assert.ok(i >= 0);
  assert.equal(y.WM[i], tissueSignal("FSE", p, tissuesAt("3.0T").WM, false));
});

test("every sequence yields finite, non-negative sweeps for both axes", () => {
  for (const seq of SEQUENCES) {
    const p = defaultParams(seq, "3.0T");
    const { first, second } = sweepSpec(seq, p);
    for (const s of [first, second]) {
      const { y } = sweep(seq, p, s.key, s.max, 40);
      for (const arr of Object.values(y)) for (const v of arr) assert.ok(Number.isFinite(v) && v >= 0, `${seq} ${s.key}`);
    }
  }
});

test("T1 recovery rises with TR for spin echo", () => {
  const p = defaultParams("FSE", "3.0T");
  const { y } = sweep("FSE", p, "TR", 6000, 60);
  assert.ok(y.GM[59] > y.GM[0]);
});

// ---- CNR curves ----

test("a CNR sweep passes through the model's three CNR numbers at the current setting", () => {
  const p = { ...defaultParams("FSE", "3.0T"), TE: 100 }, m = computeModel(p);
  const { x, y } = cnrSweep(p, m, "TE", 200, 120); // step 200 / 120, so TE 100 is a grid point
  const i = x.findIndex((v) => Math.abs(v - 100) < 1e-9);
  assert.ok(i >= 0);
  const tol = 1e-9; // the curve and the page's numbers are the same calculation
  for (const { key } of CNR_PAIRS) assert.ok(Math.abs(y[key][i] - m.cnr[key]) <= tol, `${key}: ${y[key][i]} vs ${m.cnr[key]}`);
  assert.deepEqual(CNR_PAIRS.map((c) => c.key), ["wmGm", "wmCsf", "gmCsf"]);
});

test("grey/white CNR on a long-TR spin echo at 3 T peaks at a TE near 60 ms", () => {
  const p = defaultParams("FSE", "3.0T"), m = computeModel(p); // TR 4000
  const { peak, x } = cnrSweep(p, m, "TE", 200, 120);
  assert.ok(Math.abs(peak.x - 59.5) <= x[1] - x[0], `peak at TE ${peak.x}`);
  assert.equal(peak.y, Math.max(...cnrSweep(p, m, "TE", 200, 120).y.wmGm));
});

test("no peak is reported when grey/white CNR is still rising or falling at the end of the sweep", () => {
  const p = { ...defaultParams("FSE", "3.0T"), TE: 15, TR: 600 }, m = computeModel(p);
  assert.equal(cnrSweep(p, m, "TE", 12, 60).peak, null); // far below the peak TE: still rising at the right-hand edge
});

test("CNR scales with the model: four averages double it, and cross-talk factors are applied per tissue", () => {
  const p = defaultParams("FSE", "3.0T");
  const a = cnrSweep(p, computeModel(p), "TE", 200, 40);
  const p4 = { ...p, NEX: 4 }, b = cnrSweep(p4, computeModel(p4), "TE", 200, 40);
  for (let i = 0; i < 40; i++) assert.ok(Math.abs(b.y.wmGm[i] - 2 * a.y.wmGm[i]) < 1e-9);
  const crossTalk = { WM: 0.5, GM: 0.5, CSF: 0.5, Fat: 0.5 };
  const c = cnrSweep(p, computeModel(p, { crossTalk }), "TE", 200, 40);
  for (let i = 0; i < 40; i++) assert.ok(Math.abs(c.y.gmCsf[i] - 0.5 * a.y.gmCsf[i]) < 1e-9);
});

test("every sequence yields finite, non-negative CNR sweeps for both axes", () => {
  for (const seq of SEQUENCES) {
    const p = defaultParams(seq, "3.0T"), m = computeModel(p);
    const { first, second } = sweepSpec(seq, p);
    for (const s of [first, second]) {
      const { y } = cnrSweep(p, m, s.key, s.max, 40);
      for (const arr of Object.values(y)) for (const v of arr) assert.ok(Number.isFinite(v) && v >= 0, `${seq} ${s.key}`);
    }
  }
});
test("FLAIR curves hold the inversion shift of several slices, so they pass through the page's values", async () => {
  const { computeModel, defaultParams } = await import("./physics.js");
  const { sweep, cnrSweep } = await import("./curves.js");
  const p = defaultParams("FLAIR", "3.0T"), irShift = { WM: -0.01, GM: 0.01, CSF: 0.2, Fat: 0 };
  const m = computeModel(p, { irShift });
  const s = sweep("FLAIR", p, "TI", 2 * p.TI, 120, irShift);
  assert.ok(Math.abs(s.y.CSF[59] - m.baseSignals.CSF) < 1e-9); // point 60 of 120 is TI itself
  assert.notEqual(s.y.CSF[59], sweep("FLAIR", p, "TI", 2 * p.TI).y.CSF[59]);
  const c = cnrSweep(p, m, "TI", 2 * p.TI);
  assert.ok(Math.abs(c.y.wmCsf[59] - m.cnr.wmCsf) < 1e-6);
});

test("one-voxel fat-water curve: no beat for pure water or fat, a deep dip at the opposed-phase time for a 50/50 voxel", () => {
  const p = defaultParams("Dixon", "3.0T");
  for (const ff of [0, 1]) {
    const { y } = voxelCurve(p, ff);
    for (let i = 1; i < y.length; i++) assert.ok(y[i] <= y[i - 1] + 1e-12, `ff ${ff} decays`);
  }
  const c = voxelCurve(p, 0.5);
  assert.equal(c.marks.length, 2);
  const op = c.marks.find((m) => m.kind === "op"), ip = c.marks.find((m) => m.kind === "ip");
  assert.ok(Math.abs(op.te - p.TEop) < 1e-12 && Math.abs(ip.te - p.TEip) < 1e-12);
  // at the opposed-phase time the two tissues subtract. The dip is deep but not a null: fat and white matter give
  // different signals at the same volume fraction (proton density, T1), so they cancel fully at another fraction.
  const t0 = tissuesAt("3.0T");
  const sw = (te) => tissueSignal("Dixon", { ...p, TE: te }, t0.WM, false), sf = (te) => tissueSignal("Dixon", { ...p, TE: te }, t0.Fat, true);
  assert.ok(Math.abs(op.y - Math.abs(0.5 * sw(p.TEop) - 0.5 * sf(p.TEop))) < 1e-9);
  assert.ok(op.y < 0.5 * ip.y, `${op.y} vs ${ip.y}`);
  const nullFf = sw(p.TEop) / (sw(p.TEop) + sf(p.TEop));
  assert.ok(voxelCurve(p, nullFf).marks.find((m) => m.kind === "op").y < 1e-9, "the fraction where the two signals are equal nulls");
  assert.ok(c.x[0] === 0 && c.x.at(-1) >= 4 * (p.TEip - p.TEop) - 1e-9);
  for (const v of c.y) assert.ok(Number.isFinite(v) && v >= 0);
  // the marks lie on the curve's own formula: at the in-phase time the two tissues simply add
  const t = tissuesAt("3.0T");
  const add = 0.5 * tissueSignal("Dixon", { ...p, TE: p.TEip }, t.WM, false) + 0.5 * tissueSignal("Dixon", { ...p, TE: p.TEip }, t.Fat, true);
  assert.ok(Math.abs(ip.y - add) < 1e-9);
});

test("one-voxel curve at the lowest field: a 105 ms period still gives a finite, sampled curve", () => {
  const p = defaultParams("Dixon", "0.064T"), c = voxelCurve(p, 0.3);
  assert.ok(c.x.at(-1) > 300 && c.y.every((v) => Number.isFinite(v)));
});

test("the fat fraction that nulls the opposed-phase echo: between 0 and 1, and the curve is zero there", () => {
  for (const field of ["0.064T", "1.5T", "3.0T", "11.7T"]) {
    const p = defaultParams("Dixon", field), f = voxelNullFraction(p);
    assert.ok(f > 0 && f < 1, `${field}: ${f}`);
    assert.ok(voxelCurve(p, f).marks.find((m) => m.kind === "op").y < 1e-9, field);
  }
});
