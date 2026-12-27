import test from "node:test";
import assert from "node:assert/strict";
import { NUMBER_CASES, PAGE_CASES, groupOf } from "./sweepcases.js";
import { initialState, toQuery } from "../kspace/settings.js";

test("the sweep has 414 number cases and 40 page cases, none repeated, in the groups the plan lists", () => {
  assert.equal(NUMBER_CASES.length, 414);
  assert.equal(new Set(NUMBER_CASES).size, 414);
  assert.equal(PAGE_CASES.length, 40);
  assert.equal(new Set(PAGE_CASES).size, 40);
  const count = {};
  for (const c of NUMBER_CASES) count[groupOf(c)] = (count[groupOf(c)] ?? 0) + 1;
  assert.deepEqual(count, { A: 20, B: 20, C: 30, D: 12, E: 6, F: 3, G: 305, H: 18 });
});

test("every case is an address the page accepts as written: no value is dropped or changed on reading it", () => {
  for (const c of [...NUMBER_CASES, ...PAGE_CASES]) {
    assert.ok(c.startsWith("?seq="), c);
    const asked = new URLSearchParams(c), kept = new URLSearchParams(toQuery(initialState(c)));
    for (const [k, v] of asked) if (k !== "from" && k !== "field" && k !== "phantom") assert.equal(kept.get(k), v, `${c}: ${k}`);
  }
});
