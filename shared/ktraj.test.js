import test from "node:test";
import assert from "node:assert/strict";
import { BUILDERS, DEFAULTS } from "./sequence.js";
import { prepare, traceTrajectory } from "./ktraj.js";

const epi = () => BUILDERS.EPI({ ...DEFAULTS, fovRead: 240, fovPhase: 240, TE: 60, TR: 3000, bw: 1500, nx: 32, ny: 32 }, Array.from({ length: 32 }, (_, i) => i));

test("traceTrajectory: the drawn polyline never leaves the exact EPI path by more than 5% of a grid step", () => {
  const seq = epi(), prep = prepare(seq), p = traceTrajectory(seq, 0, seq.tr, prep), { dkx, dky } = seq.info;
  let worst = 0;
  for (let i = 1; i < p.t.length; i++) {
    assert.ok(p.t[i] > p.t[i - 1], "times increase");
    for (const f of [0.25, 0.5, 0.75]) {
      const k = prep.kAt(p.t[i - 1] + f * (p.t[i] - p.t[i - 1]));
      if (Math.hypot(k[0], k[1]) === 0 || (p.kx[i] === 0 && p.ky[i] === 0 && p.kx[i - 1] !== 0)) continue; // across an excitation
      worst = Math.max(worst, Math.abs(k[0] - (p.kx[i - 1] + f * (p.kx[i] - p.kx[i - 1]))) / dkx, Math.abs(k[1] - (p.ky[i - 1] + f * (p.ky[i] - p.ky[i - 1]))) / dky);
    }
  }
  assert.ok(worst < 0.05, `worst deviation ${worst} grid steps`);
  assert.ok(p.t.length < 4000, `${p.t.length} points`);
});

test("traceTrajectory: every turn of the EPI zigzag is drawn from the same points, so all turns have one shape", () => {
  const seq = epi(), prep = prepare(seq), p = traceTrajectory(seq, 0, seq.tr, prep);
  const blips = seq.events.filter((e) => e.kind === "grad" && e.axis === "y").slice(-20); // the blips between lines
  const counts = blips.map((b) => { let n = 0; for (const t of p.t) if (t >= b.start - 1e-9 && t <= b.start + b.rise + b.flat + b.fall + 1e-9) n++; return n; });
  assert.ok(counts[0] >= 5, `${counts[0]} points on a blip`);
  assert.ok(counts.every((n) => n === counts[0]), counts.join(","));
});

test("traceTrajectory: starts and ends at the times asked for, and holds a point just before each refocusing pulse", () => {
  const seq = BUILDERS.FSE({ ...DEFAULTS, fovRead: 240, fovPhase: 240, TE: 80, TR: 3000, ETL: 8, nx: 32, ny: 32 }, [0, 1, 2, 3, 4, 5, 6, 7]);
  const prep = prepare(seq), p = traceTrajectory(seq, 1, 90, prep);
  assert.equal(p.t[0], 1); assert.equal(p.t[p.t.length - 1], 90);
  for (const rf of seq.events.filter((e) => e.kind === "rf" && e.role === "refocus" && e.center < 90)) {
    const i = p.t.indexOf(rf.center);
    assert.ok(i > 0 && rf.center - p.t[i - 1] < 1e-6, "a point just before the pulse centre");
  }
});
