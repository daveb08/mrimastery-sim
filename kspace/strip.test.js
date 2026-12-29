import test from "node:test";
import assert from "node:assert/strict";
import { thumbMatrix, thumbRow, createSampleCache, pump, kspaceWindow, kspaceSlices, excitesOf, playingSlice, sliceSpan, nextPassSlice, passSlice } from "./strip.js";

test("thumbRow maps central rows", () => {
  assert.equal(thumbMatrix(32), 32); assert.equal(thumbMatrix(256), 64);
  assert.equal(thumbRow(128, 256, 64), 32); assert.equal(thumbRow(96, 256, 64), 0); assert.equal(thumbRow(95, 256, 64), -1);
  assert.equal(thumbRow(160, 256, 64), -1); assert.equal(thumbRow(159, 256, 64), 63);
  assert.equal(thumbRow(5, 32, 32), 5);
});

test("sample cache reuses a sampling", () => {
  let calls = 0;
  const cache = createSampleCache((z, th, fov, m) => { calls++; return { z, th, fov, m }; });
  const a = cache.get(1, 5, [240, 240], 64);
  assert.equal(cache.get(1, 5, [240, 240], 64), a);
  assert.equal(calls, 1);
  cache.get(2, 5, [240, 240], 64);
  assert.equal(calls, 2);
  cache.get(1, 5, [240, 240], 32); // a different thumbnail matrix is a different sampling
  assert.equal(calls, 3);
});

test("pump stops at the budget but always runs one", () => {
  let clock = 0;
  const now = () => clock;
  const queue = [1, 2, 3, 4, 5, 6], ran = [];
  const n = pump(queue, (x) => { ran.push(x); clock += 10; }, 40, now);
  assert.equal(n, 4); assert.deepEqual(ran, [1, 2, 3, 4]); assert.deepEqual(queue, [5, 6]);
  assert.equal(pump([], () => {}, 40, now), 0);
  const q2 = [1, 2];
  assert.equal(pump(q2, () => { clock += 100; }, 0, now), 1);
});

test("pump stops early when the next item would overrun", () => {
  let clock = 0;
  const now = () => clock;
  const queue = [1, 2, 3];
  // 30 ms spent so far, last item cost 30: another would end at 60 > 40
  assert.equal(pump(queue, () => { clock += 30; }, 40, now), 1);
  assert.equal(queue.length, 2);
});

test("kspaceWindow: every slice below the cap, else a window around the selected slice kept inside the stack", () => {
  assert.deepEqual(kspaceWindow(5, 2, 12), [0, 5]);
  assert.deepEqual(kspaceWindow(12, 11, 12), [0, 12]);
  assert.deepEqual(kspaceWindow(32, 16, 12), [10, 22]);
  assert.deepEqual(kspaceWindow(32, 0, 12), [0, 12]);
  assert.deepEqual(kspaceWindow(32, 31, 12), [20, 32]);
  assert.deepEqual(kspaceWindow(8, 7, 6), [2, 8]);
  for (let sel = 0; sel < 32; sel++) { const [lo, hi] = kspaceWindow(32, sel, 6); assert.ok(hi - lo === 6 && lo <= sel && sel < hi && lo >= 0 && hi <= 32); }
});

test("playingSlice and sliceSpan follow the excitations, not other pulses", () => {
  const events = [
    { kind: "rf", role: "invert", center: 1, slice: 2 },
    { kind: "rf", role: "excite", center: 10, slice: 0 },
    { kind: "rf", role: "invert", center: 12, slice: 1 }, // another slice's inversion inside slice 0's span
    { kind: "rf", role: "excite", center: 30, slice: 2 },
    { kind: "rf", role: "excite", center: 20, slice: 1 },
    { kind: "grad", start: 0 },
  ];
  const ex = excitesOf(events);
  assert.deepEqual(ex, [{ t: 10, slice: 0 }, { t: 20, slice: 1 }, { t: 30, slice: 2 }]);
  assert.equal(playingSlice(ex, 0), 0); // before the first excitation: the first slice
  assert.equal(playingSlice(ex, 12), 0);
  assert.equal(playingSlice(ex, 20), 1);
  assert.equal(playingSlice(ex, 999), 2);
  assert.equal(playingSlice([], 5), undefined);
  assert.deepEqual(sliceSpan(ex, 0), [-Infinity, 20]);
  assert.deepEqual(sliceSpan(ex, 1), [20, 30]);
  assert.deepEqual(sliceSpan(ex, 2), [30, Infinity]);
  assert.equal(sliceSpan(ex, 7), null);
});

test("the first slice played in the next pass, or null after the last pass", () => {
  const slices = [0, 1, 2, 3, 4, 5].map((index) => ({ index, pass: index % 2, acq: [0, 0, 2, 2, 1, 1][index] }));
  assert.equal(nextPassSlice(slices, -1), 0);
  assert.equal(nextPassSlice(slices, 0), 1);
  assert.equal(nextPassSlice(slices, 1), null);
});

test("the slice shown when the page moves to a pass: its middle slice, or its first played slice once the visitor has picked one", () => {
  // 32 slices in 2 passes, interleaved within a pass: pass 0 holds slices 1, 3, ... 31 and plays slice 1 first (in air)
  const slices = Array.from({ length: 32 }, (_, index) => ({ index, pass: index % 2, acq: (index >> 1) % 2 === 0 ? index >> 2 : 8 + (index >> 2) }));
  assert.equal(passSlice(slices, 0, false), 14); // members 0, 2, ... 30: the middle one of 16 is the 8th
  assert.equal(passSlice(slices, 1, false), 15);
  assert.equal(passSlice(slices, 0, true), 0);
  assert.equal(passSlice(slices, 1, true), 1);
  assert.equal(passSlice(slices, 2, false), null);
  assert.equal(passSlice(slices, 2, true), null);
  // 5 slices in 2 passes: pass 0 holds 0, 2, 4, pass 1 holds 1, 3 (the lower of the two middle ones, as clampSel does)
  const five = [0, 1, 2, 3, 4].map((index) => ({ index, pass: index % 2, acq: index >> 1 }));
  assert.equal(passSlice(five, 0, false), 2);
  assert.equal(passSlice(five, 1, false), 1);
});

test("kspaceSlices: all slices up to the cap; above it the neighbours with one pass, the shown pass's slices with several", () => {
  const stack = (N, C) => Array.from({ length: N }, (_, index) => ({ index, pass: index % C, acq: Math.floor(index / C) }));
  assert.deepEqual(kspaceSlices(stack(5, 1), 2, 12), [0, 1, 2, 3, 4]);
  assert.deepEqual(kspaceSlices(stack(12, 3), 5, 12), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); // fits: every pass keeps its k-spaces
  assert.deepEqual(kspaceSlices(stack(32, 1), 16, 12), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  assert.deepEqual(kspaceSlices(stack(32, 7), 0, 12), [0, 7, 14, 21, 28]);
  assert.deepEqual(kspaceSlices(stack(32, 7), 22, 12), [1, 8, 15, 22, 29]);
  assert.deepEqual(kspaceSlices(stack(32, 2), 0, 12), [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]); // 16 in the pass: 12 around the selected one
  assert.deepEqual(kspaceSlices(stack(32, 2), 31, 12), [9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31]);
  for (let sel = 0; sel < 32; sel++) { const s = kspaceSlices(stack(32, 2), sel, 12); assert.ok(s.length === 12 && s.includes(sel) && s.every((j) => j % 2 === sel % 2)); }
});
