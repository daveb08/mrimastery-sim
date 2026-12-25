// Speed measurements in the unit tests and in tools/smoke.mjs. How fast something runs depends on what else this
// computer is doing, so by default a slow measurement is printed and does not fail the run. To make the limits count
// (a deliberate speed check on an idle computer): `node tools/smoke.mjs --speed`, or SPEED=1 for the unit tests.
import assert from "node:assert/strict";

export const speedCounts = (argv = process.argv, env = process.env) => argv.includes("--speed") || env.SPEED === "1";

// One measurement. `line` is what to print; `problem` is null unless the limits count and this one was missed.
export function judgeSpeed(label, ok, detail, strict = speedCounts()) {
  const line = `${label}: ${detail}${ok ? "" : " (SLOWER THAN THE LIMIT)"}`;
  return { line, problem: strict && !ok ? `speed check failed: ${line}` : null };
}

// For a unit test: prints the measurement, and fails the test only when the limits count.
export function speedCheck(label, ms, limitMs, { strict = speedCounts(), log = console.log } = {}) {
  const { line, problem } = judgeSpeed(label, ms < limitMs, `${ms.toFixed(1)} ms, limit ${limitMs} ms`, strict);
  log(`${strict ? "Speed" : "Speed (information only)"}: ${line}`);
  assert.ok(!problem, problem ?? "");
}
