// The k-space explorer sweep, numbers part (docs/superpowers/plans/2026-12-27-kspace-sweep.md): 414 combinations of
// settings, each a page address from tools/sweepcases.js, and the same five rules required of every one. A failing
// case can be opened as it is: kspace/ + the address in the failure message.
import test from "node:test";
import assert from "node:assert/strict";
import { NUMBER_CASES, groupOf } from "../tools/sweepcases.js";
import { initialState, explorerParams } from "./settings.js";
import { buildShots } from "./scan.js";
import { adcSamples } from "../shared/ktraj.js";
import { gradEnd } from "../shared/sequence.js";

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

// ---- rule 4 ----
const EPS_MS = 1e-9;
const f3 = (v) => v.toFixed(4);
// Every breach of rule 4 in one sequence (a TR with all its slice blocks), as sentences.
function collisions(seq) {
  const out = [], grads = seq.events.filter((e) => e.kind === "grad"), tr = seq.tr;
  const rf = seq.events.filter((e) => e.kind === "rf").map((e) => ({ what: `${e.role} pulse`, a: e.center - e.duration / 2, b: e.center + e.duration / 2 }));
  const adc = seq.events.filter((e) => e.kind === "adc").map((e) => ({ what: `read-out of row ${e.row}`, a: e.tc - (e.n / 2) * e.dwell, b: e.tc + (e.n / 2) * e.dwell }));
  const inside = (what, a, b) => { if (a < -EPS_MS || b > tr + EPS_MS) out.push(`${what} (${f3(a)} to ${f3(b)} ms) lies outside the TR of ${f3(tr)} ms`); };
  for (const axis of ["x", "y", "z"]) {
    const g = grads.filter((e) => e.axis === axis).sort((p, q) => p.start - q.start);
    g.forEach((e, k) => {
      inside(`${axis} gradient "${e.label}"`, e.start, gradEnd(e));
      if (k > 0 && e.start < gradEnd(g[k - 1]) - EPS_MS) out.push(`on the ${axis} axis "${e.label}" starts at ${f3(e.start)} ms, before "${g[k - 1].label}" ends at ${f3(gradEnd(g[k - 1]))} ms`);
    });
  }
  const windows = [...rf, ...adc].sort((p, q) => p.a - q.a);
  windows.forEach((w, k) => {
    inside(w.what, w.a, w.b);
    // sorted by start, so comparing with the latest end so far finds every overlap
    if (k > 0) { const prev = windows.slice(0, k).reduce((m, v) => (v.b > m.b ? v : m)); if (w.a < prev.b - EPS_MS) out.push(`the ${w.what} starts at ${f3(w.a)} ms, before the ${prev.what} ends at ${f3(prev.b)} ms`); }
  });
  return out;
}

test("rule 4: in every case no two events on one axis overlap and nothing lies outside its TR", () => {
  let checked = 0;
  for (const c of NUMBER_CASES) for (const scan of passesOf(c)) {
    const n = scan.shots.length;
    for (const i of new Set([0, Math.floor(n / 2), n - 1])) {
      const found = collisions(scan.full(i).seq);
      assert.deepEqual(found, [], `${c}, pass ${scan.pass + 1}, TR ${i + 1} of ${n}: ${found[0]}`);
      checked++;
    }
  }
  console.log(`rule 4: ${checked} TRs checked`);
});
