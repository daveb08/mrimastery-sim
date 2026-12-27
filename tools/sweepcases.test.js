import test from "node:test";
import assert from "node:assert/strict";
import { NUMBER_CASES, PAGE_CASES, PAGE_MESSAGES, groupOf } from "./sweepcases.js";
import { initialState, toQuery, explorerParams } from "../kspace/settings.js";
import { buildShots } from "../kspace/scan.js";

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

test("every case that asks for inversions or several slices is built with them (the page does not drop them)", () => {
  for (const c of [...NUMBER_CASES, ...PAGE_CASES]) {
    const asked = new URLSearchParams(c), s = initialState(c), P = explorerParams(s);
    if (asked.has("inv")) assert.equal(P.inversion, asked.get("inv"), `${c}: built with inversion ${P.inversion}`);
    if (asked.has("slices")) assert.equal(buildShots(s.seq, P, 0).N, Number(asked.get("slices")), `${c}: slices`);
  }
});

test("the page cases listed with red messages are the ones whose scan reports a timing fault, with those messages", () => {
  for (const c of Object.keys(PAGE_MESSAGES)) assert.ok(PAGE_CASES.includes(c), `${c} is not a page case`);
  for (const c of PAGE_CASES) {
    const s = initialState(c), errors = buildShots(s.seq, explorerParams(s), 0).first.errors, want = PAGE_MESSAGES[c] ?? [];
    assert.equal(errors.length, want.length, `${c}: the scan reports ${errors.length} messages (${errors.join(" | ")})`);
    want.forEach((start, k) => assert.ok(errors[k].startsWith(start), `${c}: message ${k + 1} is "${errors[k]}"`));
  }
});
