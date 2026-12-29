import { test } from "node:test";
import assert from "node:assert/strict";
import { cutawaySvg, PART_IDS, AXIS, ISOCENTER_X } from "./cutaway.js";

const parts = Object.fromEntries(PART_IDS.map((k, i) => [k, { name: "Part " + k, color: "#" + String(i + 1).repeat(6) }]));
const svg = cutawaySvg(parts);
const count = (re) => (svg.match(re) || []).length;

test("every part has one clickable group and one label", () => {
  for (const k of PART_IDS) {
    assert.equal(count(new RegExp(`<g class="part" data-k="${k}"`, "g")), 1, k);
    assert.equal(count(new RegExp(`<g class="lab" data-k="${k}"`, "g")), 1, k);
    assert.ok(svg.includes(`aria-label="Locate Part ${k}"`), k);
    assert.ok(svg.includes(`>Part ${k}</text>`), k);
  }
});

test("the bore layers are nested in the real order: transmit coil, gradients, shim, magnet", () => {
  // the upper copy of each layer's first rect: its lower edge is the layer's inner radius
  const inner = (k) => {
    const g = svg.slice(svg.indexOf(`<g class="part" data-k="${k}"`));
    const [, y, h] = g.match(/<rect x="\d+" y="(\d+)" width="\d+" height="(\d+)"/);
    return AXIS - (Number(y) + Number(h));
  };
  const r = ["transmit", "gradients", "shim", "magnet"].map(inner);
  assert.deepEqual([...r].sort((a, b) => a - b), r);
  assert.ok(r[0] > 78, "the transmit coil lies outside the bore liner");
});

test("the receive coil sits on the isocenter line, midway along the magnet", () => {
  const coil = svg.match(/data-k="receive"[^>]*><path d="M(\d+) \d+ L\d+ \d+ Q\d+ \d+ \d+ \d+ L\d+ \d+ Q(\d+)/);
  const [left, right] = [Number(coil[1]), Number(coil[2])];
  assert.ok(left < ISOCENTER_X && ISOCENTER_X < right);
  assert.equal(ISOCENTER_X, (190 + 670) / 2);
});

test("the end-on inset has a ring for each bore layer and the receive coil", () => {
  for (const k of ["magnet", "shim", "gradients", "transmit", "receive"]) assert.equal(count(new RegExp(`class="ring" data-k="${k}"`, "g")), 1, k);
});
