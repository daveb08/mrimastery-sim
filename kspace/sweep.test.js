// The k-space explorer sweep, numbers part (docs/superpowers/plans/2026-12-27-kspace-sweep.md): 414 combinations of
// settings, each a page address from tools/sweepcases.js, and the same five rules required of every one. A failing
// case can be opened as it is: kspace/ + the address in the failure message.
import test from "node:test";
import assert from "node:assert/strict";
import { NUMBER_CASES, groupOf } from "../tools/sweepcases.js";
import { initialState, explorerParams } from "./settings.js";
import { buildShots } from "./scan.js";
import { adcSamples, adcTimes, traceTrajectory } from "../shared/ktraj.js";
import { gradEnd } from "../shared/sequence.js";
import { createPhantom } from "../phantom/phantom.js";
import { sampleSlice, composeSignal, labelSignals } from "../contrast/image.js";
import { defaultParams, computeModel } from "../contrast/physics.js";
import { kspaceOf, reconstruct } from "../contrast/kspace.js";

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

// ---- rule 3 ----
const ONE_SLICE = NUMBER_CASES.filter((c) => "ABCDEF".includes(groupOf(c))); // with several slices the page draws the same single-slice path
// The path as the page draws it for one TR (kspace/ui.js).
const drawn = (shot) => traceTrajectory(shot.seq, 0, shot.activeEnd, shot.prep);
const adcsOf = (seq) => seq.events.filter((e) => e.kind === "adc").sort((a, b) => a.tc - b.tc);
// First and last sample time of a read-out.
const sampleSpan = (adc) => { const t = adcTimes(adc); return [Math.min(t[0], t[t.length - 1]), Math.max(t[0], t[t.length - 1])]; };
const spread = (n) => [...new Set([0, ...Array.from({ length: 6 }, (_, k) => Math.round(((k + 1) * (n - 1)) / 7)), n - 1])];

// Findings of 2026-12-27, which the owner decided the same day to leave as known cases: the drawn path is over the limit on the page
// as it is. The limit is not loosened for them: the test fails if any other case goes over, and also if one of these
// stops going over (then its line is removed). Largest gap measured: 0.069 grid step against 0.064, in the EPI turns.
const OVER_3A = ["?seq=EPI&matrix=64&fov=120&bw=3000"];

test("rule 3a and 3b: the drawn path stays on the exact path", () => {
  const worst = { read: { v: 0 }, rest: { v: 0 } }, over = new Map(); // over: per case and kind, the largest gap above its limit
  for (const c of ONE_SLICE) {
    const { s, scan } = scanOf(c, 0), epi = s.seq === "EPI";
    for (const i of spread(scan.shots.length)) {
      const shot = scan.shots[i], { nx, dkx, dky } = shot.seq.info, p = drawn(shot), adcs = adcsOf(shot.seq);
      const spans = epi ? [[sampleSpan(adcs[0])[0], sampleSpan(adcs[adcs.length - 1])[1]]] : adcs.map(sampleSpan);
      const width = (Math.max(...p.kx) - Math.min(...p.kx)) / dkx, height = (Math.max(...p.ky) - Math.min(...p.ky)) / dky;
      const limit = { read: Math.max(0.05, 0.001 * nx), rest: 0.0025 * Math.max(nx, width, height) };
      for (let k = 1; k < p.t.length; k++) {
        const a = p.t[k - 1], b = p.t[k];
        if (b - a <= 1e-8) continue; // the jump at an RF centre
        for (let m = 1; m < 8; m++) {
          const f = m / 8, t = a + (b - a) * f, [kx, ky] = shot.prep.kAt(t);
          const gap = Math.hypot((p.kx[k - 1] + (p.kx[k] - p.kx[k - 1]) * f - kx) / dkx, (p.ky[k - 1] + (p.ky[k] - p.ky[k - 1]) * f - ky) / dky);
          const kind = spans.some(([t0, t1]) => t >= t0 && t <= t1) ? "read" : "rest";
          if (gap > worst[kind].v) worst[kind] = { v: gap, c, pct: (100 * gap) / Math.max(nx, width, height) };
          if (gap > limit[kind] && gap > (over.get(c + kind)?.gap ?? 0)) over.set(c + kind, { gap, text: `${c}, TR ${i + 1}, at ${t.toFixed(4)} ms (${kind === "read" ? "in a read-out" : "outside the read-outs"}): the drawn path is ${gap.toFixed(4)} grid steps from the exact one (limit ${limit[kind].toFixed(4)})` });
        }
      }
    }
  }
  console.log(`rule 3a: worst in a read-out ${worst.read.v.toFixed(3)} grid step (${worst.read.c}); rule 3b: worst elsewhere ${worst.rest.v.toFixed(3)} grid step = ${worst.rest.pct.toFixed(3)} % of the extent (${worst.rest.c})`);
  const known = (text) => OVER_3A.some((c) => text.startsWith(`${c}, `) && text.includes("in a read-out"));
  assert.deepEqual([...over.values()].map((v) => v.text).filter((text) => !known(text)), [], "a case not among the known findings is over the limit");
  for (const c of OVER_3A) assert.ok(over.has(c + "read"), `${c} is listed as a known finding but is now within the limit: remove it from OVER_3A`);
  for (const v of over.values()) console.log(`rule 3a, known finding: ${v.text}`);
});

test("rule 3c: every EPI turn is drawn from the same points", () => {
  let turns = 0;
  for (const c of ONE_SLICE.filter((v) => v.startsWith("?seq=EPI"))) {
    const shot = scanOf(c, 0).scan.shots[0], { dkx, dky } = shot.seq.info, p = drawn(shot), tc = adcsOf(shot.seq).map((a) => a.tc);
    // the points after one read-out centre up to the next: one turn of the zigzag
    const turn = (j) => { const idx = []; for (let k = 0; k < p.t.length; k++) if (p.t[k] > tc[j] && p.t[k] <= tc[j + 1]) idx.push(k); return idx; };
    const shape = (idx) => idx.map((k) => [Math.abs(p.kx[k] - p.kx[idx[0]]) / dkx, (p.ky[k] - p.ky[idx[0]]) / dky]);
    const ref = shape(turn(1));
    assert.ok(ref.length >= 4, `${c}: a turn has only ${ref.length} points`);
    for (let j = 2; j < tc.length - 2; j++) {
      const sh = shape(turn(j));
      assert.equal(sh.length, ref.length, `${c}: the turn after read-out ${j + 1} is drawn from ${sh.length} points, the first from ${ref.length}`);
      sh.forEach(([x, y], k) => assert.ok(Math.abs(x - ref[k][0]) <= 1e-9 && Math.abs(y - ref[k][1]) <= 1e-9,
        `${c}: point ${k} of the turn after read-out ${j + 1} is (${x}, ${y}) grid steps from its start, in the first turn (${ref[k][0]}, ${ref[k][1]})`));
      turns++;
    }
  }
  console.log(`rule 3c: ${turns} EPI turns compared`);
});

test("rule 3c: TRs of the same kind are drawn with the same number of points", () => {
  for (const c of ONE_SLICE) {
    const { s, scan } = scanOf(c, 0), ny = scan.shots[0].seq.info.ny, kinds = new Map();
    scan.shots.forEach((shot, i) => {
      const p = drawn(shot), adcs = adcsOf(shot.seq), key = `${adcs.length} read-outs${adcs.some((a) => a.row === ny / 2) ? ", centre line" : ""}`;
      if (!kinds.has(key)) kinds.set(key, { n: p.t.length, i });
      assert.equal(p.t.length, kinds.get(key).n, `${c}: TR ${i + 1} is drawn from ${p.t.length} points, TR ${kinds.get(key).i + 1} (also ${key}) from ${kinds.get(key).n}`);
      if (s.seq !== "FSE") return;
      const ref = shot.seq.events.filter((e) => e.kind === "rf" && e.role === "refocus").map((e) => e.center).sort((a, b) => a - b);
      let first = null;
      for (let j = 0; j + 1 < ref.length; j++) {
        if (adcs.some((a) => a.tc >= ref[j] && a.tc < ref[j + 1] && a.row === ny / 2)) continue;
        const n = p.t.filter((t) => t >= ref[j] && t < ref[j + 1]).length;
        first ??= { n, j };
        assert.equal(n, first.n, `${c}, TR ${i + 1}: echo interval ${j + 1} is drawn from ${n} points, interval ${first.j + 1} from ${first.n}`);
      }
    });
  }
});

// ---- rule 5 ----
// The signal picture of the generated phantom's slice at the stack centre, on the case's grid (as kspace/ui.js builds
// it; the tissue signals are one fixed set, since the rule is about where the samples land, not about contrast).
const phantom = createPhantom({ seed: 1, sulcalDepthMm: 14 });
const lut = (() => { const p = defaultParams("FSE", "3.0T"); return labelSignals(computeModel(p), p); })();
const sliceCache = new Map();
const sliceOf = (P) => {
  const key = [P.nx, P.fovRead, P.sliceMm].join("|");
  if (!sliceCache.has(key)) sliceCache.set(key, composeSignal(sampleSlice(phantom, "axial", P.stackCenterMm ?? 14, { nx: P.nx, ny: P.ny, fovRead: P.fovRead, fovPhase: P.fovPhase, thicknessMm: P.sliceMm }), lut));
  return sliceCache.get(key);
};

test("rule 5: the image rebuilt from every sample of the scan is the phantom slice; from half the TRs it is not", () => {
  let worst = 0, least = Infinity, cases = 0;
  for (const c of ONE_SLICE) {
    const { P, scan } = scanOf(c, 0), { nx, ny } = scan.shots[0].seq.info;
    if (ny > 64) continue;
    const slice = sliceOf(P), top = slice.reduce((m, v) => Math.max(m, v), 0), K = kspaceOf(slice, nx, ny);
    assert.ok(top > 0, `${c}: the phantom slice is empty`);
    const all = scan.shots.flatMap((shot) => shot.samples), echoes = all.some((p) => p.echo === 1) ? 2 : 1;
    // the first half of the TRs (EPI has one TR: the first half of its samples)
    const half = scan.shots.length > 1 ? scan.shots.slice(0, Math.floor(scan.shots.length / 2)).flatMap((shot) => shot.samples) : all.slice(0, all.length / 2);
    const differs = (samples, echo) => {
      const mask = new Uint8Array(nx * ny);
      for (const p of samples) if (p.echo === echo) mask[p.row * nx + p.col] = 1;
      const img = reconstruct(K, mask, nx, ny, 0);
      let d = 0;
      for (let i = 0; i < img.length; i++) d = Math.max(d, Math.abs(img[i] - slice[i]));
      return d / top;
    };
    for (let echo = 0; echo < echoes; echo++) {
      const full = differs(all, echo), part = differs(half, echo);
      worst = Math.max(worst, full); least = Math.min(least, part);
      assert.ok(full <= 1e-4, `${c}, echo ${echo + 1}: the image from the full scan differs from the phantom slice by ${full.toExponential(2)} of the brightest pixel`);
      assert.ok(part > 1e-2, `${c}, echo ${echo + 1}: the image from half the scan differs from the phantom slice by only ${part.toExponential(2)} of the brightest pixel`);
    }
    cases++;
  }
  console.log(`rule 5: ${cases} cases; worst full-scan difference ${worst.toExponential(1)} of the brightest pixel; smallest half-scan difference ${least.toFixed(3)}`);
});
