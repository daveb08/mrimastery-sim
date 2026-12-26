import test from "node:test";
import assert from "node:assert/strict";
import {
  GAMMA_BAR, DEFAULTS, DEFAULT_LIMITS, gradArea, gradEnd, shortestTrap, spinEcho, gradientEcho, fastSpinEcho, epi, BUILDERS,
  withInversion, slicePositions, acquisitionOrder, RF_SHAPE, concatenationSlices, sliceTiming, irSchedule, irSliceTiming, msShown, errorNote,
} from "./sequence.js";
import { areaUpTo, prepare, adcSamples, adcTimes } from "./ktraj.js";
import { createHash } from "node:crypto";
import { explorerParams } from "../kspace/settings.js";
import { echoTrainReadouts, acquiredRows } from "../contrast/acquisition.js";

const P = { ...DEFAULTS, nx: 64, ny: 64 };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const rowsAll = (ny) => Array.from({ length: ny }, (_, i) => i);

// One sequence per TR (or train) needed to cover the whole of k-space.
function scan(kind, params) {
  if (kind === "SE") return rowsAll(params.ny).map((r) => spinEcho(params, r));
  if (kind === "GRE") return rowsAll(params.ny).map((r) => gradientEcho(params, r));
  if (kind === "EPI") return [epi(params, rowsAll(params.ny))];
  const ro = echoTrainReadouts(acquiredRows(params.ny, 1), params.ETL, 3);
  const shots = [...new Set(ro.map((r) => r.group))];
  return shots.map((s) => fastSpinEcho(params, ro.filter((r) => r.group === s).map((r) => r.row)));
}

test("trapezoid areas integrate exactly, piece by piece", () => {
  const g = { kind: "grad", axis: "x", start: 1, rise: 0.2, flat: 1, fall: 0.2, amp: 10 };
  assert.ok(near(areaUpTo(g, 1.1), (10 * 0.1 * 0.1) / 0.4));
  assert.ok(near(areaUpTo(g, 1.7), 10 * (0.1 + 0.5)));
  assert.ok(near(areaUpTo(g, 5), gradArea(g)));
  assert.equal(areaUpTo(g, 0.5), 0);
});

test("shortest trapezoids have the requested area and respect the limits", () => {
  for (const area of [0.01, 1, 5, 20, -3]) {
    const g = shortestTrap("x", 0, area, DEFAULT_LIMITS);
    assert.ok(near(gradArea(g), area), `area ${area}`);
    assert.ok(Math.abs(g.amp) <= DEFAULT_LIMITS.gMax + 1e-9);
    assert.ok(Math.abs(g.amp) / g.rise <= DEFAULT_LIMITS.slew + 1e-6);
  }
});

for (const kind of ["SE", "GRE", "FSE", "EPI"]) {
  test(`${kind}: every ADC sample lands on the Cartesian grid, and a full scan samples each grid point once`, () => {
    const params = { ...P, TE: kind === "GRE" ? 5 : kind === "EPI" ? 30 : 20, TR: kind === "GRE" ? 50 : 3000, bw: kind === "EPI" ? 1500 : 260 };
    const seen = new Uint16Array(params.nx * params.ny);
    for (const seq of scan(kind, params)) {
      for (const s of adcSamples(seq)) {
        const c = Math.round(s.colExact), r = Math.round(s.rowExact);
        assert.ok(Math.abs(s.colExact - c) < 1e-6 && Math.abs(s.rowExact - r) < 1e-6, `${kind} off grid at t=${s.t}`);
        assert.equal(r, s.row);
        assert.ok(c >= 0 && c < params.nx);
        assert.ok(Math.abs(s.kz) < 1e-9, `${kind}: kz not rephased during the readout`);
        seen[r * params.nx + c]++;
      }
    }
    assert.ok(seen.every((v) => v === 1), `${kind}: some grid points sampled ${Math.max(...seen)} times or not at all`);
  });

  test(`${kind}: all gradients respect the scanner limits`, () => {
    const params = { ...P, TE: kind === "GRE" ? 5 : kind === "EPI" ? 30 : 20, TR: kind === "GRE" ? 50 : 3000, bw: kind === "EPI" ? 1500 : 260 };
    for (const seq of scan(kind, params).slice(0, 3)) {
      for (const g of seq.events.filter((e) => e.kind === "grad")) {
        assert.ok(Math.abs(g.amp) <= DEFAULT_LIMITS.gMax + 1e-9, `${kind} ${g.label} ${g.amp}`);
        assert.ok(Math.abs(g.amp) / g.rise <= DEFAULT_LIMITS.slew + 1e-6, `${kind} ${g.label} slew`);
      }
      assert.deepEqual(seq.errors, []);
    }
  });
}

test("the echo (k = 0) of the centre line falls exactly at TE", () => {
  for (const [build, te] of [[spinEcho, 30], [gradientEcho, 6]]) {
    const seq = build({ ...P, TE: te }, P.ny / 2);
    const k = prepare(seq).kAt(seq.events.find((e) => e.kind === "rf" && e.role === "excite").center + te);
    for (const v of k) assert.ok(Math.abs(v) < 1e-12);
  }
});

test("spin echo: the 180 sends k to -k (the readout prephaser is positive before it and its effect negative after)", () => {
  const seq = spinEcho({ ...P, TE: 40 }, P.ny / 2);
  const pr = prepare(seq);
  const t180 = seq.events.find((e) => e.kind === "rf" && e.role === "refocus").center;
  const before = pr.kAt(t180 - 1e-9), after = pr.kAt(t180 + 1e-9);
  assert.ok(before[0] > 0 && near(after[0], -before[0], 1e-6));
  // and the readout then sweeps from -kmax to +kmax: first sample at column 0
  const s = adcSamples(seq, pr);
  assert.ok(near(s[0].colExact, 0, 1e-6) && near(s[s.length - 1].colExact, P.nx - 1, 1e-6));
});

test("the readout prephaser has half the readout area (gradient echo)", () => {
  const seq = gradientEcho(P, 0);
  const pre = seq.events.find((e) => e.label === "readout prephaser");
  const read = seq.events.find((e) => e.label === "readout");
  const halfRead = read.amp * (read.rise / 2 + read.flat / 2);
  assert.ok(near(-gradArea(pre), halfRead));
});

test("EPI: each blip moves ky by exactly one line, readouts alternate, and the reversed lines still fill the grid", () => {
  const seq = epi({ ...P, bw: 1500, TE: 30 }, rowsAll(P.ny));
  const blips = seq.events.filter((e) => e.label === "blip");
  assert.equal(blips.length, P.ny - 1);
  for (const b of blips) assert.ok(near(gradArea(b) * GAMMA_BAR, 1 / P.fovPhase));
  const adcs = seq.events.filter((e) => e.kind === "adc");
  assert.deepEqual(adcs.slice(0, 4).map((a) => a.dir), [1, -1, 1, -1]);
  const t = adcTimes(adcs[1]);
  assert.ok(t[1] > t[0]); // samples are still taken forward in time while kx runs backwards
});

test("impossible requests are reported: TE too short, readout gradient too strong", () => {
  const short = spinEcho({ ...P, TE: 2 }, 0);
  assert.ok(short.errors.some((e) => e.startsWith("TE too short")));
  assert.ok(short.te > 2); // drawn at the minimum TE instead
  const strong = gradientEcho({ ...P, fovRead: 100, bw: 2000, nx: 256 }, 0);
  assert.ok(strong.errors.some((e) => e.includes("exceeds")));
  const gre = gradientEcho({ ...P, TR: 1 }, 0);
  assert.ok(gre.errors.some((e) => e.startsWith("TR too short")));
});

test("FSE: echoes are evenly spaced, the effective TE is the echo that crosses ky = 0, and 180s sit midway", () => {
  const ro = echoTrainReadouts(acquiredRows(64, 1), 8, 3);
  const rows = ro.filter((r) => r.group === 0).map((r) => r.row);
  const seq = fastSpinEcho({ ...P, ETL: 8 }, rows);
  const adcs = seq.events.filter((e) => e.kind === "adc");
  const ex = seq.events.find((e) => e.role === "excite").center;
  adcs.forEach((a, m) => assert.ok(near(a.tc - ex, seq.info.esp * (m + 1))));
  const refocus = seq.events.filter((e) => e.role === "refocus");
  refocus.forEach((r, m) => assert.ok(near(r.center - ex, seq.info.esp * (m + 0.5))));
  assert.ok(near(seq.te, seq.info.esp * 4)); // echo index 3 holds row 32 (ky = 0)
});

test("a gradient ends where it should", () => {
  assert.equal(gradEnd({ start: 1, rise: 0.1, flat: 2, fall: 0.1 }), 3.2);
});

const centres = (seq, role) => seq.events.filter((e) => e.kind === "rf" && e.role === role).map((e) => e.center);

test("inversion recovery: the 180° inversion sits exactly TI before the excitation, and TE is unchanged", () => {
  for (const kind of ["SE", "FSE"]) {
    const rows = kind === "SE" ? 32 : [0, 8, 16, 24, 32, 40, 48, 56];
    const seq = BUILDERS[kind]({ ...P, ETL: 8, TE: 80, TR: 9000, inversion: "IR", TI: 2500 }, rows);
    const [inv] = centres(seq, "invert"), [ex] = centres(seq, "excite");
    assert.deepEqual(seq.errors, []);
    assert.ok(near(ex - inv, 2500));
    const echoes = seq.events.filter((e) => e.kind === "adc").map((a) => a.tc - ex);
    const plain = BUILDERS[kind]({ ...P, ETL: 8, TE: 80, TR: 9000 }, rows);
    const ex0 = centres(plain, "excite")[0];
    assert.deepEqual(echoes.map((t) => t.toFixed(9)), plain.events.filter((e) => e.kind === "adc").map((a) => (a.tc - ex0).toFixed(9)));
  }
});

test("inversion recovery: the inversion leaves k alone, so the samples are exactly those without it", () => {
  const params = { ...P, TE: 30, TR: 3000 };
  const a = adcSamples(BUILDERS.SE({ ...params, inversion: "IR", TI: 200 }, 5)), b = adcSamples(BUILDERS.SE(params, 5));
  a.forEach((s, i) => assert.ok(near(s.colExact, b[i].colExact, 1e-9) && near(s.rowExact, b[i].rowExact, 1e-9) && Math.abs(s.kz) < 1e-9));
  // and k is reported as 0 between the inversion and the excitation (no transverse magnetisation)
  const seq = BUILDERS.SE({ ...params, inversion: "IR", TI: 200 }, 5);
  const pr = prepare(seq);
  assert.deepEqual(pr.kAt(centres(seq, "invert")[0] + 3), [0, 0, 0]);
});

test("double inversion: inversions TI1 and TI2 before the excitation", () => {
  const seq = BUILDERS.FSE({ ...P, ETL: 8, TE: 25, TR: 8000, inversion: "DIR", TI1: 3400, TI2: 800 }, [32, 24, 40, 16, 48, 8, 56, 0]);
  const inv = centres(seq, "invert"), [ex] = centres(seq, "excite");
  assert.equal(inv.length, 2);
  assert.ok(near(ex - inv[0], 3400) && near(ex - inv[1], 800));
  assert.deepEqual(seq.errors, []);
});

test("inversion timing that cannot be played is reported and drawn at the nearest possible value", () => {
  const short = BUILDERS.SE({ ...P, TE: 30, TR: 3000, inversion: "IR", TI: 1 }, 0);
  assert.ok(short.errors.some((e) => e.startsWith("TI too short")));
  assert.ok(near(centres(short, "excite")[0] - centres(short, "invert")[0], short.info.minTI));
  const tr = BUILDERS.SE({ ...P, TE: 30, TR: 1000, inversion: "IR", TI: 2500 }, 0);
  assert.ok(tr.errors.some((e) => e.startsWith("TR too short")) && tr.tr > 2500);
  const dir = BUILDERS.FSE({ ...P, ETL: 4, TE: 25, TR: 8000, inversion: "DIR", TI1: 500, TI2: 500 }, [32, 16, 48, 0]);
  assert.ok(dir.errors.some((e) => e.startsWith("TI1 must be")));
  for (const g of dir.events.filter((e) => e.kind === "grad")) assert.ok(Math.abs(g.amp) <= DEFAULT_LIMITS.gMax + 1e-9);
});

test("spin echo: the phase encode before the 180 is applied with the opposite sign, so line 0 still reaches -ky max", () => {
  const seq = spinEcho({ ...P, TE: 30 }, 0);
  const pe = seq.events.find((e) => e.label === "phase encode");
  assert.ok(gradArea(pe) > 0); // positive lobe, inverted to -32 dky by the 180
  assert.ok(near(adcSamples(seq)[0].rowExact, 0, 1e-6));
});

test("multiSlice with one slice returns the unwrapped builder's sequence unchanged", () => {
  for (const k of ["SE", "GRE"]) {
    const plain = k === "SE" ? withInversion(spinEcho)(P, 32) : withInversion(gradientEcho)(P, 32);
    assert.deepEqual(BUILDERS[k]({ ...P, slices: 1 }, 32), plain);
  }
});
test("slice positions are centred, spaced by thickness x (1 + gap)", () => {
  assert.deepEqual(slicePositions(3, 5, 20, 14), [8, 14, 20]);
});
test("interleaved order plays odd slices first, starting with slice 1", () => {
  assert.deepEqual(acquisitionOrder(5, "interleaved"), [0, 2, 4, 1, 3]);
  assert.deepEqual(acquisitionOrder(4, "interleaved"), [0, 2, 1, 3]);
  assert.deepEqual(acquisitionOrder(3, "sequential"), [0, 1, 2]);
});
test("N slice blocks back to back, each with its own offset and the same k-space path", () => {
  const one = BUILDERS.SE({ ...P, TR: 3000 }, 32), seq = BUILDERS.SE({ ...P, TR: 3000, slices: 3 }, 32);
  const ex = seq.events.filter((e) => e.kind === "rf" && e.role === "excite");
  assert.equal(ex.length, 3);
  // ex[a] is acquisition a: interleaved 0, 2, 1
  assert.deepEqual(ex.map((e) => e.slice), [0, 2, 1]);
  ex.forEach((e, a) => assert.ok(near(e.center, ex[0].center + a * seq.info.block)));
  for (const e of ex) assert.ok(near(e.freqHz, GAMMA_BAR * 1000 * e.gss * e.zMm));
  // every block samples exactly the single-slice k positions
  const s1 = adcSamples(one), s3 = adcSamples(seq);
  for (let j = 0; j < 3; j++) {
    const mine = s3.filter((s) => s.slice === j);
    assert.equal(mine.length, s1.length);
    mine.forEach((s, i) => { assert.ok(near(s.colExact, s1[i].colExact, 1e-6)); assert.ok(near(s.rowExact, s1[i].rowExact, 1e-6)); });
  }
});
test("too many slices raises TR to N x block and names the limit; requested TR is kept in info", () => {
  // Spec section 5: the default is now Auto (more passes, not a longer TR), so this case asks for the TR-raising mode.
  const TRMODE = { concatenations: 1, overflow: "tr" };
  const probe = BUILDERS.GRE({ ...P, ...TRMODE, TR: 50, slices: 2 }, 32);
  const n = probe.info.maxSlices + 3, seq = BUILDERS.GRE({ ...P, ...TRMODE, TR: 50, slices: n }, 32);
  assert.ok(near(seq.tr, n * seq.info.block));
  assert.equal(seq.info.requestedTR, 50);
  assert.match(seq.errors.join(" "), new RegExp(`TR too short for ${n} slices.*at most ${probe.info.maxSlices} slices`));
});
test("a TR below one block is raised with an error whatever the concatenations (Auto too)", () => {
  const seq = BUILDERS.FSE({ ...P, ETL: 8, TR: 50, slices: 3 }, rowsAll(8));
  assert.ok(seq.tr >= seq.info.block - 1e-9, `tr ${seq.tr} block ${seq.info.block}`);
  assert.ok(seq.errors.some((e) => e.startsWith("TR too short")));
  assert.equal(seq.info.requestedTR, 50);
});
test("sliceTiming reports a TR shorter than one slice", () => {
  const t = sliceTiming({ seq: "FSE", ...P, ETL: 8, TR: 50, slices: 3 }, rowsAll(8));
  assert.ok(t.messages.some((m) => /shorter than one slice/.test(m)), t.messages.join("|"));
  assert.ok(!sliceTiming({ seq: "FSE", ...P, ETL: 8, TR: 5000, slices: 3 }, rowsAll(8)).messages.some((m) => /shorter than one slice/.test(m)));
});
test("multi-slice double inversion is not modelled yet: the inversions are left out", () => {
  const seq = BUILDERS.FSE({ ...P, ETL: 8, TR: 9000, inversion: "DIR", slices: 3 }, rowsAll(8));
  assert.ok(!seq.events.some((e) => e.kind === "rf" && e.role === "invert"));
});

const MS_CASES = [
  ["SE", 32], ["GRE", 32], ["FSE", rowsAll(8)], ["EPI", rowsAll(64)],
];
test("every RF pulse of every builder sits on a non-zero slice-select lobe at its slice's frequency", () => {
  for (const [k, rows] of MS_CASES) {
    const N = 3, seq = BUILDERS[k]({ ...P, ETL: 8, TR: 20000, slices: N }, rows);
    const zs = slicePositions(N, P.sliceMm, P.gapPct, 14);
    const rfs = seq.events.filter((e) => e.kind === "rf");
    assert.ok(rfs.length >= N, k);
    for (const e of rfs) {
      const lobe = seq.events.find((g) => g.kind === "grad" && g.axis === "z" && g.label === "slice select"
        && e.center >= g.start + g.rise - 1e-9 && e.center <= g.start + g.rise + g.flat + 1e-9);
      assert.ok(lobe, `${k} ${e.role} has a slice-select lobe`);
      assert.notEqual(e.gss, 0, k);
      assert.equal(e.gss, lobe.amp, k);
      assert.equal(e.zMm, zs[e.slice], k);
      assert.ok(near(e.freqHz, GAMMA_BAR * 1000 * lobe.amp * zs[e.slice]), k);
    }
  }
});
test("every builder samples the single-slice k positions in each of 3 slice blocks", () => {
  for (const [k, rows] of MS_CASES) {
    const prm = { ...P, ETL: 8, TR: 20000 };
    const s1 = adcSamples(BUILDERS[k](prm, rows)), s3 = adcSamples(BUILDERS[k]({ ...prm, slices: 3 }, rows));
    for (let j = 0; j < 3; j++) {
      const mine = s3.filter((s) => s.slice === j);
      assert.equal(mine.length, s1.length, k);
      mine.forEach((s, i) => { assert.ok(near(s.colExact, s1[i].colExact, 1e-6), k); assert.ok(near(s.rowExact, s1[i].rowExact, 1e-6), k); });
    }
  }
});

test("every RF pulse the builders emit carries the shared shape (Hann-windowed sinc), for 1 and 3 slices and with an inversion", () => {
  assert.equal(RF_SHAPE, "hannSinc");
  for (const [k, rows] of MS_CASES) {
    for (const slices of [1, 3]) {
      const seq = BUILDERS[k]({ ...P, ETL: 8, TR: 20000, slices }, rows);
      const rfs = seq.events.filter((e) => e.kind === "rf");
      assert.ok(rfs.length > 0, k);
      for (const e of rfs) assert.equal(e.shape, RF_SHAPE, `${k} ${slices} ${e.role}`);
    }
  }
  const inv = BUILDERS.FSE({ ...P, ETL: 8, TE: 80, TR: 9000, inversion: "IR", TI: 2500 }, rowsAll(8));
  const rfs = inv.events.filter((e) => e.kind === "rf");
  assert.ok(rfs.some((e) => e.role === "invert"));
  for (const e of rfs) assert.equal(e.shape, RF_SHAPE, `FSE IR ${e.role}`);
});

// ---- slice packing and concatenations ----
const KINDS = [["SE", 32], ["GRE", 32], ["FSE", rowsAll(8)], ["EPI", rowsAll(64)]];
test("concatenationSlices deals slices out round-robin, ascending", () => {
  assert.deepEqual(concatenationSlices(5, 2), [[0, 2, 4], [1, 3]]);
  assert.deepEqual(concatenationSlices(3, 1), [[0, 1, 2]]);
});
test("slot equals the multi-slice block", () => {
  for (const [k, rows] of KINDS) {
    const ref = BUILDERS[k]({ ...P, ETL: 8, slices: 3, TR: 1e6 }, rows).info.block;
    assert.ok(near(sliceTiming({ ...P, seq: k, ETL: 8, TR: 1e6 }, rows).slotMs, ref), k);
  }
});
test("auto concatenations: ceil(N / maxSlices), no message", () => {
  const t = sliceTiming({ ...P, seq: "GRE", TR: 50, slices: 12, concatenations: "auto" }, 32);
  assert.equal(t.concatenations, Math.ceil(12 / t.maxSlices));
  assert.ok(t.concatenations > 1);
  assert.deepEqual(t.messages, []);
  assert.equal(t.scanFactor, t.concatenations);
  assert.equal(t.passes.length, t.concatenations);
});
test("manual too few concatenations is raised, with a message", () => {
  const t = sliceTiming({ ...P, seq: "GRE", TR: 50, slices: 12, concatenations: 1 }, 32);
  assert.equal(t.concatenations, Math.ceil(12 / t.maxSlices));
  assert.equal(t.messages.length, 1);
  assert.match(t.messages[0], /cannot hold 12 slices/);
  assert.match(t.messages[0], /^1 concatenation cannot hold/);
});
test("manual concatenations: any whole number (a linked protocol may need more than 4), never more passes than slices", () => {
  const t = sliceTiming({ ...P, seq: "GRE", TR: 50, slices: 12, concatenations: 7 }, 32);
  assert.ok(Math.ceil(12 / t.maxSlices) <= 7);
  assert.equal(t.concatenations, 7);
  assert.deepEqual(t.messages, []);
  const two = sliceTiming({ ...P, seq: "GRE", TR: 5000, slices: 2, concatenations: 4 }, 32);
  assert.equal(two.concatenations, 2);
  assert.ok(two.passes.every((s) => s.length > 0));
  assert.match(two.messages[0], /^4 concatenations for 2 slices: using 2/);
  const one = sliceTiming({ ...P, seq: "GRE", TR: 5000, slices: 1, concatenations: 4 }, 32);
  assert.deepEqual([one.concatenations, one.scanFactor, one.messages], [1, 1, []]);
});
test("overflow tr keeps one pass and raises TR", () => {
  const prm = { ...P, seq: "GRE", TR: 50, slices: 12, concatenations: 1, overflow: "tr" };
  const t = sliceTiming(prm, 32);
  assert.equal(t.concatenations, 1);
  assert.deepEqual(t.messages, []);
  const seq = BUILDERS.GRE(prm, 32);
  assert.ok(seq.tr > 50 && near(seq.tr, 12 * seq.info.block));
});
test("TR shorter than one block: every number stays finite", () => {
  const t = sliceTiming({ ...P, seq: "GRE", TR: 10, slices: 32 }, 32);
  assert.equal(t.maxSlices, 1);
  assert.equal(t.concatenations, 32);
  for (const v of [t.slotMs, t.maxSlices, t.concatenations, t.scanFactor]) assert.ok(Number.isFinite(v));
});
test("sliceTiming refuses inversion recovery", () => {
  assert.throws(() => sliceTiming({ ...P, seq: "GRE", inversion: "IR" }, 32), /inversion recovery is not handled here/);
});
test("a pass plays only its slices, at their full-stack positions", () => {
  const prm = { ...P, TR: 20000, slices: 5, concatenations: 2, overflow: "passes" };
  const zs = slicePositions(5, P.sliceMm, P.gapPct, P.stackCenterMm);
  const seq = BUILDERS.SE({ ...prm, pass: 1 }, 32);
  const ex = seq.events.filter((e) => e.kind === "rf" && e.role === "excite");
  assert.equal(ex.length, 2);
  assert.deepEqual(ex.map((e) => e.slice).sort(), [1, 3]);
  for (const e of ex) assert.ok(near(e.zMm, zs[e.slice]));
  assert.deepEqual(seq.info.slices.map((s) => s.index), [1, 3]);
  assert.deepEqual(seq.info.slices.map((s) => s.acq).sort(), [0, 1]);
  assert.equal(seq.info.concatenations, 2);
  assert.equal(seq.info.pass, 1);
  assert.equal(seq.info.scanFactor, 2);
  assert.deepEqual(seq.info.passes, [[0, 2, 4], [1, 3]]);
  assert.ok(near(seq.info.slotMs, seq.info.block));
});
test("sliceTiming needs a known sequence", () => {
  assert.throws(() => sliceTiming({ ...P }, 32), /no sequence given/);
  assert.throws(() => sliceTiming({ ...P, seq: "bSSFP" }, 32), /unknown sequence "bSSFP"/);
  assert.throws(() => sliceTiming({ ...P, seq: "toString" }, 32), /unknown sequence/);
});

// ---- multi-slice inversion recovery (docs/superpowers/specs/2026-12-03-multislice-ir-design.md) ----
test("without an inversion every builder's output is what it was before multi-slice inversion recovery", () => {
  const was = { SE1: "637bbf2086ced08c", SE5: "e45fbdd347c80db5", GRE1: "6fca64865a9ea76b", GRE5: "5d524ec84243e31b",
    FSE1: "a4a43dc304f8b9ba", FSE5: "36a8549d7fa2c78c", EPI1: "ca4931e65da8c20e", EPI5: "9772a2653c08c476" }; // EPI: re-recorded 2026-12-26, only the wording of its "TE too short" message changed (two decimals)
  for (const [k, rows] of MS_CASES) for (const n of [1, 5]) {
    const h = createHash("sha256").update(JSON.stringify(BUILDERS[k]({ ...P, TR: 3000, slices: n }, rows))).digest("hex").slice(0, 16);
    assert.equal(h, was[`${k}${n}`], `${k} with ${n} slices`);
  }
});
test("irSchedule: a long TI interleaves, a short TI plays invert-wait-read per slice, and at least one slice always fits", () => {
  assert.deepEqual(irSchedule({ TR: 9000, invMs: 6, slotMs: 194, r0Ms: 2406 }), { n: 12, deltaMs: 200, maxSlices: 33 });
  assert.deepEqual(irSchedule({ TR: 3000, invMs: 6, slotMs: 100, r0Ms: 90 }), { n: 0, deltaMs: 190, maxSlices: 15 });
  assert.equal(irSchedule({ TR: 2000, invMs: 6, slotMs: 194, r0Ms: 2406 }).maxSlices, 1);
});
test("irSliceTiming: a TR shorter than TI plus one slice is reported, nothing throws", () => {
  const t = irSliceTiming({ seq: "FSE", ...P, ETL: 16, TR: 2000, TI: 2500, inversion: "IR", slices: 12 }, rowsAll(16));
  assert.equal(t.maxSlices, 1);
  assert.match(t.messages.join("|"), /TR/);
  assert.equal(t.concatenations, 12);
  assert.throws(() => irSliceTiming({ seq: "FSE", ...P, ETL: 8, slices: 3 }, rowsAll(8)), /inversion/);
});
const irCase = (extra, etl) => {
  const base = { ...P, ETL: etl, inversion: "IR", ...extra };
  const seq = BUILDERS.FSE(base, rowsAll(etl)), one = fastSpinEcho({ ...base, slices: 1, inversion: "none", TR: Infinity }, rowsAll(etl));
  const rf = seq.events.filter((e) => e.kind === "rf");
  return { seq, one, inv: rf.filter((e) => e.role === "invert"), ex: rf.filter((e) => e.role === "excite") };
};
for (const [label, extra, etl] of [["FLAIR-like", { TI: 2500, TR: 9000, slices: 12, invThick: 2 }, 16], ["STIR-like", { TI: 200, TR: 3000, slices: 6 }, 8]]) {
  test(`multi-slice inversion recovery (${label}): every slice is read out exactly TI after its own inversion, nothing overlaps, all inside TR`, () => {
    const { seq, one, inv, ex } = irCase(extra, etl), N = extra.slices;
    assert.deepEqual(seq.errors, []);
    assert.equal(inv.length, N); assert.equal(ex.length, N);
    assert.deepEqual(inv.map((e) => e.slice), acquisitionOrder(N, "interleaved"));
    assert.deepEqual(ex.map((e) => e.slice), inv.map((e) => e.slice));
    for (const e of ex) assert.ok(Math.abs(e.center - inv.find((i) => i.slice === e.slice).center - extra.TI) < 1e-6);
    for (const e of inv) { assert.ok(Number.isFinite(e.gss) && e.gss > 0); assert.ok(near(e.freqHz, GAMMA_BAR * 1000 * e.gss * e.zMm)); }
    const { invMs, slotMs, r0Ms, deltaMs } = seq.info.ir;
    const exC = one.events.find((e) => e.kind === "rf" && e.role === "excite").center;
    const lobes = seq.events.filter((e) => e.kind === "grad" && e.label === "inversion slice select");
    const blocks = [...lobes.map((g) => [g.start, g.start + invMs]), ...ex.map((e) => [e.center - exC, e.center - exC + slotMs])].sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < blocks.length; i++) assert.ok(blocks[i][0] >= blocks[i - 1][1] - 1e-6, `block ${i} starts at ${blocks[i][0]}, the one before ends at ${blocks[i - 1][1]}`);
    assert.ok(Math.max(...seq.events.filter((e) => e.kind === "grad").map(gradEnd)) <= seq.tr + 1e-6);
    assert.equal(seq.tr, extra.TR);
    assert.ok(near(lobes[1].start - lobes[0].start, deltaMs) && r0Ms > 0);
    // every slice samples the single-slice k positions
    const s1 = adcSamples(one), sN = adcSamples(seq);
    assert.equal(sN.filter((s) => s.slice === 1).length, s1.length);
  });
}
test("multi-slice inversion recovery: exactly maxSlices fit in TR; one more in a single pass raises TR with an error", () => {
  const base = { ...P, ETL: 8, inversion: "IR", TI: 800, TR: 2000 };
  const max = BUILDERS.FSE({ ...base, slices: 2 }, rowsAll(8)).info.maxSlices;
  assert.ok(max >= 2);
  const fits = BUILDERS.FSE({ ...base, slices: max }, rowsAll(8));
  assert.deepEqual(fits.errors, []); assert.equal(fits.info.concatenations, 1);
  const over = BUILDERS.FSE({ ...base, slices: max + 1, concatenations: 1, overflow: "tr" }, rowsAll(8));
  assert.ok(over.tr > 2000 && over.errors.some((e) => e.startsWith("TR too short")));
  const auto = BUILDERS.FSE({ ...base, slices: max + 1 }, rowsAll(8));
  assert.equal(auto.info.concatenations, 2); assert.deepEqual(auto.errors, []);
});
test("the inversion thickness divides the inversion's slice-select gradient", () => {
  const g = (invThick) => irCase({ TI: 2500, TR: 9000, slices: 4, invThick }, 8).inv[0].gss;
  assert.ok(near(g(2) * 2, g(1)));
  const single = (invThick) => withInversion(fastSpinEcho)({ ...P, ETL: 8, TR: 9000, inversion: "IR", invThick }, rowsAll(8)).events.find((e) => e.label === "inversion slice select").amp;
  assert.ok(near(single(2) * 2, single(1)));
});
test("too many inversion-recovery slices for a fixed single concatenation: more concatenations, with a message", () => {
  const t = irSliceTiming({ seq: "FSE", ...P, ETL: 16, TR: 3000, TI: 2500, inversion: "IR", slices: 32, concatenations: 1, overflow: "passes" }, rowsAll(16));
  assert.ok(t.concatenations > 1);
  assert.match(t.messages.join("|"), /cannot hold/);
});
test("the k-space explorer with several slices plays one inversion per slice, and still no double inversion", () => {
  const s = { seq: "FSE", inversion: "IR", TI: 2500, TR: 9000, TE: 80, ETL: 8, ny: 64, fov: 240, bw: 260, sliceMm: 5, slices: 3, gMax: 40, slew: 150 };
  const inv = (st) => BUILDERS.FSE(explorerParams(st), rowsAll(8)).events.filter((e) => e.kind === "rf" && e.role === "invert").length;
  assert.equal(inv(s), 3);
  assert.equal(inv({ ...s, inversion: "DIR", TI1: 3400, TI2: 800 }), 0);
});

test("a time that is not whole is shown to 0.1 ms, rounded up so that the value shown can be played", () => {
  assert.equal(msShown(500), "500");
  assert.equal(msShown(23.04), "23.1");
  assert.equal(msShown(23.1), "23.1");
  assert.equal(msShown(22.999999999), "23");
});

test("TE too short: the message gives the minimum TE to two decimals, as the information panel does", () => {
  for (const seq of [spinEcho({ ...P, TE: 2 }, 0), gradientEcho({ ...P, TE: 0.5 }, 0), epi({ ...P, bw: 1500, TE: 1 }, rowsAll(P.ny))]) {
    const e = seq.errors.find((m) => m.startsWith("TE too short"));
    assert.ok(e && e.endsWith(` ${seq.info.minTE.toFixed(2)} ms`), `${e} (minimum TE ${seq.info.minTE})`);
  }
});

test("TR too short: the minimum TR in the message is the TR that is drawn", () => {
  const rows = [32, 16, 48, 0];
  const cases = [spinEcho({ ...P, TR: 1 }, 0), gradientEcho({ ...P, TR: 1 }, 0), fastSpinEcho({ ...P, ETL: 4, TR: 1 }, rows),
    epi({ ...P, bw: 1500, TE: 30, TR: 1 }, rowsAll(P.ny)), BUILDERS.SE({ ...P, TE: 30, TR: 1000, inversion: "IR", TI: 2500 }, 0)];
  for (const seq of cases) {
    const e = seq.errors.find((m) => m.startsWith("TR too short"));
    assert.ok(e && e.endsWith(` ${msShown(seq.tr)} ms`), `${e} (TR drawn ${seq.tr})`);
  }
});

test("what the page adds to an error: a gradient above the limit is drawn as asked, other timing at the nearest possible value", () => {
  const strong = gradientEcho({ ...P, fovRead: 100, bw: 2000, nx: 256 }, 0);
  assert.equal(errorNote(strong.errors.find((e) => e.includes("exceeds"))), "The sequence is drawn with the gradient asked for, which this scanner could not play.");
  assert.equal(errorNote(spinEcho({ ...P, TE: 2 }, 0).errors[0]), "The sequence is drawn at the nearest possible value.");
});
