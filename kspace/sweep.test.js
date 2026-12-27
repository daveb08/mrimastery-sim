// The k-space explorer sweep, numbers part (docs/superpowers/plans/2026-12-27-kspace-sweep.md): 414 combinations of
// settings, each a page address from tools/sweepcases.js, and the same five rules required of every one. A failing
// case can be opened as it is: kspace/ + the address in the failure message.
import test from "node:test";
import assert from "node:assert/strict";
import { NUMBER_CASES, groupOf } from "../tools/sweepcases.js";
import { initialState, explorerParams } from "./settings.js";
import { buildShots } from "./scan.js";
import { adcSamples } from "../shared/ktraj.js";

// The scan the page builds for an address, with slice sel selected (as kspace/ui.js does).
const scanOf = (address, sel) => {
  const s = initialState(address), P = explorerParams(s);
  return { s, P, scan: buildShots(s.seq, P, sel) };
};
// One scan per pass (concatenation): pass k holds slice k, so selecting slices 0 .. C - 1 gives every pass.
const built = new Map();
const passesOf = (address) => {
  if (!built.has(address)) {
    const first = scanOf(address, 0).scan;
    built.set(address, [first, ...Array.from({ length: first.C - 1 }, (_, k) => scanOf(address, k + 1).scan)]);
  }
  return built.get(address);
};

const KNOWN_MESSAGES = ["TE too short", "TR too short", "TI too short", "TI1 must be at least", "TI2 too short", "Echoes too close", "Readout gradient", "Slice-select gradient"];

test("rule 1: in every case every sample lies on a grid point of k-space (1e-6 of a grid step)", () => {
  let worst = 0, messages = 0;
  for (const c of NUMBER_CASES) for (const scan of passesOf(c)) {
    for (const e of scan.first.errors) assert.ok(KNOWN_MESSAGES.some((m) => e.startsWith(m)), `${c}: unknown message "${e}"`);
    messages += scan.first.errors.length > 0;
    const { nx, ny } = scan.shots[0].seq.info;
    for (const shot of scan.shots) for (const a of adcSamples(shot.seq, shot.prep)) {
      const d = Math.max(Math.abs(a.colExact - Math.round(a.colExact)), Math.abs(a.rowExact - Math.round(a.rowExact)));
      worst = Math.max(worst, d);
      assert.ok(d <= 1e-6, `${c}: a sample of row ${a.row} is ${d} grid steps off the grid`);
      assert.ok(Math.round(a.colExact) >= 0 && Math.round(a.colExact) < nx, `${c}: column outside the grid`);
      assert.ok(Math.round(a.rowExact) >= 0 && Math.round(a.rowExact) < ny, `${c}: row outside the grid`);
    }
  }
  console.log(`rule 1: worst ${worst.toExponential(1)} grid step; ${messages} scans drawn with a timing message`);
});

test("rule 2: in every case every cell of every slice's k-space is sampled exactly once, and every slice is in exactly one pass", () => {
  for (const c of NUMBER_CASES) {
    const passes = passesOf(c), N = passes[0].N, seen = new Map();
    for (const scan of passes) {
      const echoes = scan.shots[0].samples.some((p) => p.echo === 1) ? 2 : 1, { nx, ny } = scan.shots[0].seq.info;
      const count = new Uint8Array(nx * ny * echoes);
      for (const shot of scan.shots) for (const p of shot.samples) count[p.echo * nx * ny + p.row * nx + p.col]++;
      assert.ok(count.every((v) => v === 1), `${c}, pass ${scan.pass + 1}: ${count.filter((v) => v !== 1).length} cells not sampled exactly once`);
      for (let j = 0; j < N; j++) if (scan.offset(j) !== null) seen.set(j, (seen.get(j) ?? 0) + 1);
    }
    assert.equal(seen.size, N, `${c}: ${N - seen.size} slices are in no pass`);
    assert.ok([...seen.values()].every((v) => v === 1), `${c}: a slice is in two passes`);
  }
});
