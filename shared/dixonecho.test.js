import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, BUILDERS, dixonEcho, DIXON_RF_MS, sliceTiming, gradEnd } from "./sequence.js";
import { prepare, adcSamples } from "./ktraj.js";

const P = { ...DEFAULTS, nx: 256, ny: 256, fovRead: 280, fovPhase: 280, bw: 1230, sliceMm: 5, flip: 40, TR: 200 };
const near = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b}`);

test("the two-echo builder reports the earliest first echo and the smallest spacing", () => {
  const s = dixonEcho({ ...P, TE: 2.237, TE2: 3.5 }, 128);
  assert.deepEqual(s.errors, []);
  near(s.info.minTE, 1.80, 0.01); near(s.info.minSpacing, 1.17, 0.01);
  near(s.info.minSpacing, s.info.flat + 2 * s.info.rise, 1e-12);
  assert.deepEqual(s.info.echoes, [2.237, 3.5]);
  assert.equal(s.te, 2.237);
  const rf = s.events.find((e) => e.kind === "rf");
  assert.equal(rf.duration, DIXON_RF_MS); assert.equal(rf.flip, 40);
  assert.equal(dixonEcho({ ...P, rfExcite: 2, TE: 2.237, TE2: 3.5 }, 128).events.find((e) => e.kind === "rf").duration, 1);
});

test("both echoes sit at k = 0 at their echo times, and the second is read backwards on the same row", () => {
  const s = dixonEcho({ ...P, TE: 2.237, TE2: 3.5 }, 100), prep = prepare(s);
  const rf = s.events.find((e) => e.kind === "rf"), adcs = s.events.filter((e) => e.kind === "adc");
  assert.equal(adcs.length, 2);
  assert.deepEqual(adcs.map((a) => [a.dir, a.echo, a.row]), [[1, 0, 100], [-1, 1, 100]]);
  near(adcs[0].tc - rf.center, 2.237, 1e-9); near(adcs[1].tc - rf.center, 3.5, 1e-9);
  for (const a of adcs) near(prep.kAt(a.tc)[0] / s.info.dkx, 0, 1e-6, "kx at the echo");
  const reads = s.events.filter((e) => e.kind === "grad" && e.label === "readout");
  assert.equal(reads.length, 2);
  assert.ok(reads[0].amp > 0 && Math.abs(reads[1].amp + reads[0].amp) < 1e-12);
  assert.ok(gradEnd(reads[0]) <= reads[1].start + 1e-9, "the read-out lobes do not overlap");
  const samples = adcSamples(s, prep), e0 = samples.filter((p) => p.echo === 0), e1 = samples.filter((p) => p.echo === 1);
  assert.equal(e0.length, 256); assert.equal(e1.length, 256);
  assert.ok(e0[0].kx < 0 && e0[255].kx > 0 && e1[0].kx > 0 && e1[255].kx < 0);
  const cols = (list) => [...new Set(list.map((p) => Math.round(p.colExact)))].sort((a, b) => a - b);
  assert.deepEqual(cols(e0), cols(e1)); assert.equal(cols(e0).length, 256); assert.equal(cols(e0)[0], 0);
  for (const p of samples) near(p.rowExact, 100, 1e-6);
});

test("echoes that are too early or too close are moved, with a message", () => {
  const close = dixonEcho({ ...P, TE: 2.237, TE2: 2.5 }, 128);
  assert.ok(close.errors.some((e) => /^Echoes too close: the minimum echo spacing is 1\.17 ms/.test(e)));
  near(close.info.echoes[1], 2.237 + close.info.minSpacing, 1e-9);
  const early = dixonEcho({ ...P, TE: 0.5, TE2: 3.5 }, 128);
  assert.ok(early.errors.some((e) => /^TE too short/.test(e)));
  near(early.info.echoes[0], early.info.minTE, 1e-9);
  const none = dixonEcho({ ...P, TE: 2.237 }, 128); // no second echo time given: as close as it can be
  near(none.info.echoes[1], 2.237 + none.info.minSpacing, 1e-9);
  assert.deepEqual(none.errors, []);
  assert.ok(dixonEcho({ ...P, TE: 2.237, TE2: 3.5, TR: 3 }, 128).errors.some((e) => /^TR too short/.test(e)));
});

test("BUILDERS.DIXON plays several slices, each with both echoes", () => {
  const s = BUILDERS.DIXON({ ...P, TE: 2.237, TE2: 3.5, slices: 4 }, 128);
  const adcs = s.events.filter((e) => e.kind === "adc");
  assert.equal(adcs.length, 8);
  for (let j = 0; j < 4; j++) assert.deepEqual(adcs.filter((a) => a.slice === j).map((a) => a.echo), [0, 1]);
  assert.equal(s.info.slices.length, 4);
  const t = sliceTiming({ ...P, seq: "DIXON", TE: 2.237, TE2: 3.5, slices: 4 }, 128);
  near(t.slotMs, s.info.block, 1e-9);
  assert.equal(adcSamples(BUILDERS.GRE({ ...P, TE: 5 }, 128))[0].echo, 0);
});
