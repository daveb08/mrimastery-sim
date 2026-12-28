import test from "node:test";
import assert from "node:assert/strict";
import { scan, echoEnvelope } from "./model.js";

for (const [missing, signal, encoded, image] of [
  [null, true, true, "reference"],
  ["magnet", false, false, null],
  ["shim", true, true, "uneven"],
  ["gradients", true, false, null],
  ["transmit", false, false, null],
  ["receive", false, false, null],
  ["computer", true, true, null],
]) {
  test("Recorded data and reconstruction without " + (missing ?? "any omissions"), () => {
    assert.deepEqual(scan(missing), { signal, encoded, image });
  });
}

test("Only the missing computer leaves k-space without an image", () => {
  for (const part of [null, "magnet", "shim", "gradients", "transmit", "receive", "computer"]) {
    const { encoded, image } = scan(part);
    assert.equal(encoded && !image, part === "computer");
  }
});

test("The illustrative echo rises to a central peak and falls back to baseline", () => {
  assert.equal(echoEnvelope(0.5), 1);
  assert.ok(echoEnvelope(0) < 0.01);
  for (let i = 0; i < 50; i++) {
    const value = echoEnvelope(i / 100);
    assert.ok(value >= 0 && value < echoEnvelope((i + 1) / 100));
    assert.ok(Math.abs(value - echoEnvelope(1 - i / 100)) < 1e-12);
  }
});
