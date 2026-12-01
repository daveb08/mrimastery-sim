import test from "node:test";
import assert from "node:assert/strict";
import { runProgram, b1ForFlip, HZ_PER_MT_M_MM } from "./bloch.js";
import { LAB_DEG_PER_FRAME, labAngle, toLab, rfAt, rimArrow, flipSoFar, b1Trace } from "./labframe.js";

const near = (a, b, tol = 1e-3) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);

test("labAngle is zero at frame 0 and clockwise", () => {
  assert.equal(LAB_DEG_PER_FRAME, 8);
  near(labAngle(0), 0);
  near(labAngle(45), -(45 * 8 * Math.PI) / 180);
});

test("toLab preserves length and z, and rotates +x clockwise", () => {
  const v = toLab([1, 0, 0.3], labAngle(1));
  near(Math.hypot(v[0], v[1]), 1);
  near(v[2], 0.3);
  assert.ok(v[1] < 0);
});

test("lab sense matches the engine's positive off-resonance sense", () => {
  // +y after a 90x pulse; a short delay at +100 Hz moves it the same way as a lab step does.
  const r = runProgram([{ type: "rf", flipDeg: 90, durMs: 0.1 }, { type: "delay", durMs: 0.5 }],
                       { T1: Infinity, T2: Infinity, offResHz: [100] });
  const m = r.frames[r.frames.length - 1];
  const lab = toLab([0, 1, 0], labAngle(1));
  assert.ok(Math.abs(m[0]) > 0.1);
  assert.equal(Math.sign(m[0]), Math.sign(lab[0]));
});

test("rfAt: null at frame 0 and in delays; phase and amplitude in pulses", () => {
  const events = [{ type: "rf", flipDeg: 90, phaseDeg: 90, durMs: 1, dtMs: 0.1, shape: "rect" },
                  { type: "delay", durMs: 1, dtMs: 0.1 }];
  const ends = [10, 20];
  assert.equal(rfAt(events, ends, 0), null);
  assert.equal(rfAt(events, ends, 15), null);
  const b = rfAt(events, ends, 5);
  near(b.bx, 0);
  near(b.by, 1);
});

test("rfAt: sinc peaks at 1 mid-pulse and is smaller near the ends", () => {
  const events = [{ type: "rf", flipDeg: 90, durMs: 1, dtMs: 0.0125, shape: "sinc", tbw: 4 }];
  const ends = [80];
  near(Math.max(...Array.from({ length: 80 }, (_, i) => rfAt(events, ends, i + 1).bx)), 1);
  assert.ok(Math.abs(rfAt(events, ends, 1).bx) < 0.2);
});

test("rfAt: arrow length compares pulses: a 180 of the same duration is twice a 90", () => {
  const events = [{ type: "rf", flipDeg: 90, durMs: 1, dtMs: 0.1, shape: "rect" },
                  { type: "delay", durMs: 1, dtMs: 0.1 },
                  { type: "rf", flipDeg: 180, phaseDeg: 90, durMs: 1, dtMs: 0.1, shape: "rect" }];
  const ends = [10, 20, 30];
  near(rfAt(events, ends, 5).bx, 0.5);
  near(rfAt(events, ends, 25).by, 1);
});

test("rfAt: a negative flip reverses the field", () => {
  const events = [{ type: "rf", flipDeg: -90, durMs: 1, dtMs: 0.1, shape: "rect" }];
  near(rfAt(events, [10], 5).bx, -1);
});

test("rimArrow: B1 sits outside the sphere, pointing along the field", () => {
  const a = rimArrow(0.5, 0);
  near(a.from[0], 1.08); near(a.from[1], 0); near(a.from[2], 0);
  near(a.to[0], 1.28); near(a.to[1], 0);
  const full = rimArrow(0, 1);
  near(full.from[1], 1.08); near(full.to[1], 1.48);
});

test("rimArrow: a reversed field sits on the opposite side; no field, no arrow", () => {
  const a = rimArrow(-1, 0);
  near(a.from[0], -1.08); near(a.to[0], -1.48);
  assert.equal(rimArrow(0, 0), null);
});

test("rimArrow: the B1 label sits above the arrow and inside the plotted range (±1.6)", () => {
  for (const [bx, by] of [[1, 0], [0, -1], [Math.SQRT1_2, Math.SQRT1_2], [0.2, 0]]) {
    const { label, from, to } = rimArrow(bx, by);
    for (const c of label) assert.ok(Math.abs(c) <= 1.55, `label ${label} outside the range`);
    near(label[0], (from[0] + to[0]) / 2); near(label[1], (from[1] + to[1]) / 2);
    near(label[2], 0.14);
  }
});

test("flipSoFar: nominal flip built up within the current pulse", () => {
  const events = [{ type: "rf", flipDeg: 90, durMs: 1, dtMs: 0.1, shape: "rect" },
                  { type: "delay", durMs: 1, dtMs: 0.1 },
                  { type: "rf", flipDeg: 180, durMs: 1, dtMs: 0.1, shape: "rect" }];
  const ends = [10, 20, 30];
  near(flipSoFar(events, ends, 1), 9);
  near(flipSoFar(events, ends, 5), 45);
  near(flipSoFar(events, ends, 10), 90);
  assert.equal(flipSoFar(events, ends, 0), null);
  assert.equal(flipSoFar(events, ends, 15), null);
  near(flipSoFar(events, ends, 25), 90);
});

// ---- B1(t) for the signal plot ----
const DT = 0.05, HZ_PER_UT = HZ_PER_MT_M_MM;
const run = (events) => runProgram(events, { T1: 1000, T2: 100, dtMs: DT });

test("b1Trace: a rectangular pulse is flat at its B1 in µT and zero outside it", () => {
  const events = [{ type: "rf", flipDeg: 90, phaseDeg: 0, durMs: 1, shape: "rect" }, { type: "delay", durMs: 5 }];
  const r = run(events), b = b1Trace(events, r.eventEnds, r.frames.length);
  assert.equal(b.length, r.frames.length);
  assert.equal(b[0], 0);
  for (let i = 1; i <= r.eventEnds[0]; i++) near(b[i], b1ForFlip(90, 1, "rect"), 1e-9);
  for (let i = r.eventEnds[0] + 1; i < b.length; i++) assert.equal(b[i], 0);
});

test("b1Trace: a sinc has negative side lobes and its area gives the flip angle; the RF phase does not change it", () => {
  const events = [{ type: "rf", flipDeg: 90, phaseDeg: 135, durMs: 0.5, shape: "sinc" }];
  const r = run(events), b = b1Trace(events, r.eventEnds, r.frames.length), n = r.eventEnds[0];
  assert.ok(b[1] < 0 && b[n] < 0, "side lobes");
  assert.ok(b[Math.round(n / 2)] > 0, "main lobe");
  let sum = 0;
  for (const v of b) sum += v;
  near(sum * (0.5 / n) * 1e-3 * HZ_PER_UT * 360, 90, 1e-6);
});

test("b1Trace: a 180 has twice the B1 of a 90 of the same duration; spoil frames and zero flips are zero", () => {
  const events = [{ type: "rf", flipDeg: 90, durMs: 1 }, { type: "spoil" }, { type: "delay", durMs: 1 }, { type: "rf", flipDeg: 180, durMs: 1 },
    { type: "rf", flipDeg: 0, durMs: 1 }];
  const r = run(events), b = b1Trace(events, r.eventEnds, r.frames.length);
  assert.equal(b.length, r.frames.length);
  near(b[r.eventEnds[3]], 2 * b[r.eventEnds[0]], 1e-9);
  assert.equal(b[r.eventEnds[1]], 0);
  for (let i = r.eventEnds[3] + 1; i < b.length; i++) assert.equal(b[i], 0);
  assert.ok(b.every(Number.isFinite));
});
