import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { signal, units, startUnits, limit, amplitude, densityMessage, decayMessage, matchMessage, freeMessage, HALF_MS } from "./model.js";
import { WEIGHTINGS, labelLut, imageFromLabels } from "../../home/showcase.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " is not " + b);

test("each proton group gives one signal unit at the start, in every experiment", () => {
  for (const mode of [-1, 0, 1, 3]) for (const l of ["A", "B"]) assert.equal(amplitude(l, 0, mode), 20);
  assert.equal(amplitude("A", 0, 2), 10);
  assert.equal(amplitude("B", 0, 2), 20);
});

test("A halves every 100 ms and B every 50 ms", () => {
  assert.deepEqual(HALF_MS, { A: 100, B: 50 });
  near(amplitude("A", 100, 1), 10);
  near(amplitude("B", 50, 1), 10);
  near(amplitude("B", 100, 1), 5);
  near(amplitude("A", 60, 1), 20 * 2 ** -0.6); // 13.2 units on the page
});

test("experiment 2: equal at the start, then B is always the weaker", () => {
  for (let t = 1; t <= limit(1); t++) assert.ok(amplitude("B", t, 1) < amplitude("A", t, 1), "t = " + t);
});

test("the challenge: B is stronger before 100 ms, the two match at 100 ms with 5 units, and A is stronger after", () => {
  assert.equal(limit(2), 150);
  for (let t = 0; t <= 150; t += 5) {
    const a = amplitude("A", t, 2), b = amplitude("B", t, 2);
    if (t < 100) assert.ok(b > a, "t = " + t);
    else if (t > 100) assert.ok(a > b, "t = " + t);
    else { near(a, 5); near(b, 5); }
  }
  assert.match(matchMessage(0), /twice/);
  assert.match(matchMessage(95), /B is still stronger/);
  assert.match(matchMessage(100), /^Match at 100 ms/);
  assert.match(matchMessage(105), /A is now stronger/);
});

test("measured signal is groups times the percentage left, written with one decimal at most", () => {
  assert.equal(signal(20, 50), 10);
  assert.equal(signal(7, 85), 5.95);
  assert.equal(units(1), "1 unit");
  assert.equal(units(5), "5 units");
  assert.equal(units(5.95), "6 units");
  assert.equal(units(amplitude("B", 60, 1)), "8.7 units");
  assert.equal(startUnits("A", 2), 10);
  assert.equal(startUnits("B", 2), 20);
});

test("experiment 1 names the half, the equal and the empty sample", () => {
  assert.match(densityMessage(10), /half the proton density/);
  assert.match(densityMessage(20), /equal proton density/);
  assert.match(densityMessage(0), /Without protons/);
  assert.match(densityMessage(9), /^B has 11 fewer groups/);
});

test("experiment 2 messages at the start, at 100 ms and in between", () => {
  assert.match(decayMessage(0), /both signals are equal/);
  assert.match(decayMessage(100), /A gives 10 units and B gives 5/);
  assert.match(decayMessage(40), /falls faster/);
});

test("free exploration compares B with A's 10 units and explains both ways to get no signal", () => {
  assert.equal(freeMessage(20, 50), "B: 20 × 50% = 10 units. Both measured signals are equal.");
  assert.equal(freeMessage(10, 100), "B: 10 × 100% = 10 units. Both measured signals are equal.");
  assert.match(freeMessage(7, 85), /^B: 7 × 85% = 6 units\. B gives less signal than A\.$/);
  assert.match(freeMessage(20, 100), /B gives more signal than A/);
  assert.match(freeMessage(0, 100), /= 0 units\. Without protons/);
  assert.match(freeMessage(20, 0), /= 0 units\. None of B’s initial signal is left/);
});

test("the brain slice the page draws: fluid is brightest, compact bone is black, fat is in between", () => {
  const raw = gunzipSync(readFileSync(here + "../../data/colin27/home-axial-slice.u8.gz"));
  assert.equal(raw.length, 81920);
  const slice = imageFromLabels(raw.subarray(0, 65536), labelLut(WEIGHTINGS.find((w) => w.id === "t2"), { field: "3.0T" }));
  // the three pointers in index.html, in the drawing's 512 x 320 units; the slice is drawn 320 wide from x = 96
  const at = (x, y) => Math.round(255 * slice[Math.round(y * 256 / 320) * 256 + Math.round((x - 96) * 256 / 320)]);
  const page = readFileSync(here + "index.html", "utf8");
  const tip = (i) => page.match(new RegExp(`<g data-i="${i}"[^]*?<circle cx="(\\d+)" cy="(\\d+)"`)).slice(1).map(Number);
  const [fluid, fat, bone] = [0, 1, 2].map((i) => at(...tip(i)));
  assert.equal(fluid, 255);
  assert.equal(bone, 0);
  assert.ok(fat > 40 && fat < 200, "fat " + fat);
});
