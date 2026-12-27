import test from "node:test";
import assert from "node:assert/strict";
import { KSPACE_PICTURES } from "./pictures.js";
import { initialState, toQuery } from "../kspace/settings.js";

test("the k-space pictures: 23 files from 22 states, ids unique and usable as file names, each with a title and what to look at", () => {
  assert.equal(KSPACE_PICTURES.length, 23);
  assert.equal(new Set(KSPACE_PICTURES.map((p) => p.id)).size, 23);
  assert.equal(new Set(KSPACE_PICTURES.map((p) => p.id.replace("-narrow", ""))).size, 22);
  for (const p of KSPACE_PICTURES) {
    assert.match(p.id, /^[a-z0-9-]+$/);
    assert.ok(p.title.length > 3 && p.look.length > 10, p.id);
    assert.ok(p.steps.every(([kind]) => ["click", "set", "do"].includes(kind)), `${p.id}: a step kind the picture run does not know`);
  }
});

test("no picture asks for BrainWeb, and every address is one the page accepts as written", () => {
  for (const p of KSPACE_PICTURES) {
    assert.ok(!p.address.includes("brainweb"), p.id);
    const asked = new URLSearchParams(p.address), kept = new URLSearchParams(toQuery(initialState(p.address)));
    for (const [k, v] of asked) if (k !== "phantom") assert.equal(kept.get(k), v, `${p.id}: ${k}`);
  }
});
