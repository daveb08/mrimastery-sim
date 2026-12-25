import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeSpeed, speedCheck, speedCounts } from "./speedcheck.js";

test("a measurement over its limit is information only by default: no problem, and the line says it was slow", () => {
  const r = judgeSpeed("redraw", false, "612 ms, limit 500 ms", false);
  assert.equal(r.problem, null);
  assert.equal(r.line, "redraw: 612 ms, limit 500 ms (SLOWER THAN THE LIMIT)");
});

test("with speed checks switched on, a measurement over its limit is a problem", () => {
  assert.equal(judgeSpeed("redraw", false, "612 ms, limit 500 ms", true).problem,
    "speed check failed: redraw: 612 ms, limit 500 ms (SLOWER THAN THE LIMIT)");
});

test("a measurement within its limit is never a problem", () => {
  for (const strict of [false, true]) {
    const r = judgeSpeed("redraw", true, "40 ms, limit 500 ms", strict);
    assert.equal(r.problem, null);
    assert.equal(r.line, "redraw: 40 ms, limit 500 ms");
  }
});

test("speed checks count only with --speed on the command line or SPEED=1 in the environment", () => {
  assert.equal(speedCounts(["node", "smoke.mjs", "kspace"], {}), false);
  assert.equal(speedCounts(["node", "smoke.mjs", "--speed"], {}), true);
  assert.equal(speedCounts(["node"], { SPEED: "1" }), true);
  assert.equal(speedCounts(["node"], { SPEED: "0" }), false);
});

test("speedCheck in a unit test: prints the measurement, throws only when speed checks count", () => {
  const out = [];
  speedCheck("build", 90, 60, { strict: false, log: (s) => out.push(s) });
  assert.deepEqual(out, ["Speed (information only): build: 90.0 ms, limit 60 ms (SLOWER THAN THE LIMIT)"]);
  assert.throws(() => speedCheck("build", 90, 60, { strict: true, log: () => {} }), /speed check failed: build: 90\.0 ms/);
  speedCheck("build", 10, 60, { strict: true, log: (s) => out.push(s) });
  assert.equal(out[1], "Speed: build: 10.0 ms, limit 60 ms");
});
