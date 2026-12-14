import test from "node:test";
import assert from "node:assert/strict";
import {
  fieldTesla, fatShiftHz, dixonLimits, dixonAutoTimes, dixonDefaultBW, dixonBest, dixonTiming, combineTwoPoint, leak, DIXON_BW_RANGE,
} from "./dixon.js";

const FIELD_LIST = ["0.064T", "0.5T", "1.0T", "1.5T", "3.0T", "4.7T", "7.0T", "9.4T", "11.7T"];
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test("fat sits 3.5 ppm below water: 447 Hz at 3 T, 224 Hz at 1.5 T", () => {
  assert.equal(fieldTesla("3.0T"), 3);
  assert.equal(fieldTesla("0.064T"), 0.064);
  near(fatShiftHz("3.0T"), 447.06, 0.01);
  near(fatShiftHz("1.5T"), 223.53, 0.01);
});

test("automatic echo times: the first opposed-phase and in-phase times when the bandwidth allows them", () => {
  // at the contrast simulator's default matrix and FOV the first echo cannot be before 1.80 ms: in-phase 2.24, opposed 3.36
  const t = dixonAutoTimes("3.0T", 1400);
  near(t.TEip, 2.237, 0.001);
  near(t.TEop, 3.355, 0.001);
  const lim = dixonLimits(1230);
  near(lim.minTE, 1.80, 0.01); near(lim.minSpacing, 1.17, 0.01); assert.deepEqual(lim.errors, []);
  near(dixonLimits({ BW: 1230, freqMatrix: 128, phaseMatrix: 128, fovRead: 240, fovPhase: 240 }).minSpacing, 1.03, 0.01);
  assert.ok(/Readout gradient 42\.9 mT\/m/.test(dixonLimits(2000).errors[0]));
  assert.ok(dixonLimits({ BW: 1400, sliceMm: 2 }).errors.some((e) => /Slice-select gradient/.test(e)));
});

test("a low bandwidth pushes the pair later and further apart, and both limits still hold", () => {
  const t = dixonAutoTimes("3.0T", 200), lim = dixonLimits(200), hi = dixonAutoTimes("3.0T", 1400);
  assert.ok(Math.min(t.TEop, t.TEip) >= lim.minTE - 1e-9);
  assert.ok(Math.abs(t.TEip - t.TEop) >= lim.minSpacing - 1e-9);
  assert.ok(Math.min(t.TEop, t.TEip) > Math.min(hi.TEop, hi.TEip));
  assert.ok(Math.abs(t.TEip - t.TEop) > Math.abs(hi.TEip - hi.TEop) + 1e-9);
});

test("every field strength and bandwidth gives a finite, legal pair", () => {
  for (const field of FIELD_LIST) for (const bw of [50, 200, 2000]) {
    const t = dixonAutoTimes(field, bw), lim = dixonLimits(bw), half = 500 / fatShiftHz(field);
    assert.ok(Number.isFinite(t.TEop) && Number.isFinite(t.TEip) && t.TEop !== t.TEip, `${field} ${bw}`);
    assert.ok(Math.min(t.TEop, t.TEip) >= lim.minTE - 1e-9, `${field} ${bw} minTE`);
    assert.ok(Math.abs(t.TEip - t.TEop) >= lim.minSpacing - 1e-9, `${field} ${bw} spacing`);
    const kOp = t.TEop / half, kIp = t.TEip / half; // opposed at odd, in-phase at even multiples of the half-period
    assert.ok(Math.abs(kOp - Math.round(kOp)) < 1e-6 && Math.round(kOp) % 2 === 1, `${field} ${bw} opposed`);
    assert.ok(Math.abs(kIp - Math.round(kIp)) < 1e-6 && Math.round(kIp) % 2 === 0 && Math.round(kIp) > 0, `${field} ${bw} in-phase`);
  }
});

test("the default bandwidth is the lowest that allows the adjacent pair", () => {
  assert.equal(dixonDefaultBW("3.0T"), 1400);
  assert.equal(dixonDefaultBW("1.5T"), 510);
  const h3 = 500 / fatShiftHz("3.0T"), h15 = 500 / fatShiftHz("1.5T");
  near(dixonAutoTimes("3.0T", 1400).TEip, 2 * h3, 1e-9); near(dixonAutoTimes("3.0T", 1400).TEop, 3 * h3, 1e-9);
  near(dixonAutoTimes("1.5T", 510).TEop, h15, 1e-9); near(dixonAutoTimes("1.5T", 510).TEip, 2 * h15, 1e-9);
  assert.ok(dixonAutoTimes("3.0T", 1390).TEop > 3 * h3 + 1e-9, "10 Hz/px lower no longer fits the neighbour");
  assert.ok(dixonAutoTimes("1.5T", 500).TEip > 2 * h15 + 1e-9 || dixonAutoTimes("1.5T", 500).TEop > h15 + 1e-9);
  assert.deepEqual(dixonBest("3.0T", {}), { BW: 1400, k1: 2, k2: 3 });
  assert.equal(dixonDefaultBW("0.064T"), DIXON_BW_RANGE[0]); // a 52 ms half-period: any bandwidth will do
  // a smaller matrix needs weaker gradients, so the pair fits at a lower bandwidth; the default never breaks a gradient limit
  const small = { freqMatrix: 128, phaseMatrix: 128, fovRead: 240, fovPhase: 240 };
  assert.ok(dixonDefaultBW("3.0T", small) < 1400);
  for (const field of FIELD_LIST) for (const g of [{}, small, { freqMatrix: 512, phaseMatrix: 512 }]) {
    const BW = dixonDefaultBW(field, g);
    assert.deepEqual(dixonLimits({ ...g, BW }).errors, [], `${field} ${JSON.stringify(g)} ${BW}`);
  }
});

test("timing messages: none for the automatic pair, one for each broken limit", () => {
  const auto = dixonAutoTimes("3.0T", 1400);
  const ok = dixonTiming({ field: "3.0T", BW: 1400, TR: 200, ...auto });
  assert.deepEqual(ok.messages, []);
  assert.equal(ok.adjacent, true);
  near(ok.TE1, auto.TEip, 1e-12); near(ok.TE2, auto.TEop, 1e-12);
  near(ok.minTR, 5.28, 0.01); // the spoiler after the second read-out ends here
  near(ok.shiftHz, 447.06, 0.01);
  const early = dixonTiming({ field: "3.0T", BW: 1400, TR: 200, TEop: 0.5, TEip: 2.237 });
  assert.ok(early.messages.some((m) => m.level === "error" && /TE too short/.test(m.text)));
  const close = dixonTiming({ field: "3.0T", BW: 300, TR: 200, TEop: 3.354, TEip: 4.473 });
  assert.ok(close.messages.some((m) => m.level === "error" && /too close/.test(m.text)));
  const shortTr = dixonTiming({ field: "3.0T", BW: 1400, TR: 2, ...auto });
  assert.ok(shortTr.messages.some((m) => m.level === "error" && /TR too short/.test(m.text)));
  assert.equal(dixonTiming({ field: "3.0T", BW: 200, TR: 200, ...dixonAutoTimes("3.0T", 200) }).adjacent, false);
  const steep = dixonTiming({ field: "3.0T", BW: 2000, TR: 200, ...dixonAutoTimes("3.0T", 2000) });
  assert.ok(steep.messages.some((m) => m.level === "error" && /Readout gradient/.test(m.text)));
  // either order of a hand-set pair, and equal times: finite numbers, the too-close message for equal times
  const swapped = dixonTiming({ field: "3.0T", BW: 1400, TR: 200, TEop: 2.237, TEip: 3.355 });
  assert.deepEqual(swapped.messages, []);
  const same = dixonTiming({ field: "3.0T", BW: 1400, TR: 200, TEop: 3, TEip: 3 });
  assert.ok(same.messages.some((m) => /too close/.test(m.text)) && Number.isFinite(same.minTR));
});

const img = (re, im) => ({ re: Float64Array.from(re), im: Float64Array.from(im ?? re.map(() => 0)) });

test("two-point combination separates water and fat", () => {
  const W = 0.7, F = 0.3;
  const r = combineTwoPoint(img([W + F, W, F]), img([W - F, W, -F]));
  near(r.water[0], W, 1e-6); near(r.fat[0], F, 1e-6);
  near(r.water[1], W, 1e-6); near(r.fat[1], 0, 1e-6);
  near(r.water[2], 0, 1e-6); near(r.fat[2], F, 1e-6);
  near(r.ip[0], 1, 1e-6); near(r.op[0], 0.4, 1e-6);
});

test("a common phase on both echoes changes nothing; an extra phase on the opposed echo leaks, then swaps", () => {
  const W = 0.8, rot = (a, ph) => [a * Math.cos(ph), a * Math.sin(ph)];
  const [ir, ii] = rot(W, 1.1), [or, oi] = rot(W, 1.1);
  const same = combineTwoPoint(img([ir], [ii]), img([or], [oi]));
  near(same.water[0], W, 1e-6); near(same.fat[0], 0, 1e-6);
  const [hr, hi] = rot(W, 1.1 + Math.PI / 2);
  const half = combineTwoPoint(img([ir], [ii]), img([hr], [hi]));
  near(half.water[0], W * Math.SQRT1_2, 1e-6); near(half.fat[0], W * Math.SQRT1_2, 1e-6);
  const [sr, si] = rot(W, 1.1 + Math.PI);
  const swap = combineTwoPoint(img([ir], [ii]), img([sr], [si]));
  near(swap.water[0], 0, 1e-6); near(swap.fat[0], W, 1e-6);
});

test("zeros and equal echoes give numbers, not NaN", () => {
  const r = combineTwoPoint(img([0, 0, 0.5]), img([0, 0.4, 0.5]));
  for (const k of ["ip", "op", "water", "fat"]) for (const v of r[k]) assert.ok(Number.isFinite(v));
  near(r.water[1], 0.2, 1e-6); near(r.fat[1], 0.2, 1e-6);
  near(r.water[2], 0.5, 1e-6); near(r.fat[2], 0, 1e-6);
});

test("leak of a water pixel: equal at 1/(4 dTE), swapped at 1/(2 dTE)", () => {
  const dTE = 1.118;
  near(leak(0, dTE).water, 1, 1e-12); near(leak(0, dTE).fat, 0, 1e-12);
  const q = leak(1000 / (4 * dTE), dTE);
  near(q.water, Math.SQRT1_2, 1e-9); near(q.fat, Math.SQRT1_2, 1e-9);
  const s = leak(1000 / (2 * dTE), dTE);
  near(s.water, 0, 1e-9); near(s.fat, 1, 1e-9);
});

// ---- B0 map ----
import { b0Shape } from "./dixon.js";

test("B0 shape: peak 1 above the frontal sinus, small in the middle of the head, smooth", () => {
  let max = -Infinity, min = Infinity, steep = 0;
  for (let x = -70; x <= 70; x += 5) for (let y = -105; y <= 115; y += 5) for (let z = -150; z <= 95; z += 5) {
    const v = b0Shape(x, y, z);
    max = Math.max(max, v); min = Math.min(min, v);
    steep = Math.max(steep, Math.abs(b0Shape(x + 1, y, z) - v), Math.abs(b0Shape(x, y + 1, z) - v), Math.abs(b0Shape(x, y, z + 1) - v));
  }
  assert.ok(max <= 1 + 1e-9 && max > 0.97, `max ${max}`);
  assert.ok(min >= -1, `min ${min}`);
  assert.ok(steep < 0.05, `steepest ${steep} per mm`);
  assert.ok(b0Shape(0, 70, 0) > 0.6);
  assert.ok(Math.abs(b0Shape(0, 0, 10)) < 0.3);
  near(b0Shape(52, -12, -42), b0Shape(-52, -12, -42), 1e-12); // left and right ears alike
  assert.ok(b0Shape(52, -12, -42) > 0.5);
});

test("echo-time slider range: at every field and bandwidth the automatic pair, and a legal hand-set pair, fit on the slider", async () => {
  const { FIELDS } = await import("./physics.js");
  const { dixonTeRange } = await import("./dixon.js");
  for (const field of FIELDS) for (let BW = DIXON_BW_RANGE[0]; BW <= DIXON_BW_RANGE[1]; BW += 10) {
    const r = dixonTeRange(field, BW), a = dixonAutoTimes(field, BW), lim = dixonLimits(BW);
    assert.ok(r.step === 0.01 || r.step === 0.5, `${field} step`);
    assert.ok(Math.max(a.TEop, a.TEip) <= r.max, `${field} ${BW}: automatic ${a.TEop}/${a.TEip} within ${r.max}`);
    assert.ok(lim.minTE + lim.minSpacing + r.step <= r.max, `${field} ${BW}: a legal pair exists`);
    assert.ok(r.max >= 12 * 500 / fatShiftHz(field) - 1e-9 && Number.isFinite(r.max));
  }
});
