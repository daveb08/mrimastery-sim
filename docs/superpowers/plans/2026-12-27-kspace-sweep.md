# K-space Explorer Sweep (Regression Testing Stage 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Try several hundred combinations of k-space explorer settings and require the same five rules of every one, so a fault in a corner nobody opened by hand is found by a test.

**Architecture:** One list of cases, each written as a page address (`?seq=EPI&matrix=64&slew=70`), so any failing case can be opened in the browser as it is. A new unit test file builds each case's scan with the page's own DOM-free modules and applies the five rules. A new entry in `tools/smoke.mjs`, left out of the quick run, opens 40 of the cases in headless Chrome.

**Tech Stack:** Static ES modules, `node --test`, `tools/smoke.mjs` (headless Chrome over CDP). No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-25-regression-testing-design.md` (section "Stage 2: sweep with rules, k-space explorer").

## For the owner: what to review

Three things in this plan are yours to accept or change before anything is built.

**1. The combinations (section "The cases").** 414 for the numbers part, 40 for the browser part. Say if a combination that matters to you is missing.

**2. The tolerances (section "The five rules").** Each has the largest value measured on 2026-12-27 beside it.

**3. One change to the design's rule 3, which needs your decision.** The design says the drawn path stays within 5 % of a grid step of the exact path. Measured on the page as it is today, that holds on the read-out lines and EPI turns except for EPI at matrix 256, and it does not hold on the curved pre-phasing lobes:

| Where | Largest gap between the drawn and the exact path | On the page's 560-pixel k-space picture |
|---|---|---|
| Read-out lines and EPI turns, matrix 32 to 128 | 0.03 grid step | under 0.1 pixel |
| EPI turns, matrix 256 | 0.15 grid step | about 0.3 pixel |
| Pre-phasing lobes (the curve from the centre to the start of a line), any matrix | 0.14 % of the width of the sampled box: 0.04 grid step at matrix 32, 0.18 at 128, 0.30 at 256 | about 0.6 pixel |

The cause is that each curved stretch is drawn as 8 straight pieces whatever its length. Nothing here is visible: every gap is under one pixel. Two ways to settle it:

- **A (recommended): state the rule in what the eye can see.** On read-out lines and EPI turns: within 5 % of a grid step, or 0.1 % of the width of the sampled box, whichever is larger. Elsewhere: within 0.25 % of the width of the path's whole extent (about one pixel). The page is not changed.
- **B: keep 5 % of a grid step everywhere and change the drawing** so long curves get more pieces. That is a change to the page (`shared/ktraj.js`), which also alters the small k-spaces in the strip, for no visible gain.

This plan is written for A. Choosing B adds one task before Task 4 and changes rule 3's numbers; nothing else moves.

**Also for you to know:** the quick run of all page checks now takes 11 to 12 minutes, over the design's limit of "about 8 minutes", because of the checks added on 2026-12-26 and 2026-12-27. This plan does not change that. The browser sweep is kept out of the quick run, as the design says.

## Global Constraints

- Tests only. No file of the page changes (`kspace/*.js` except the new test, `shared/*.js`, `contrast/*.js`, `kspace/index.html`). A rule that fails on the unbroken page is a finding: report it to the owner with the case's address and stop work on that rule. Do not fix the page and do not loosen a tolerance to make it pass.
- Every tolerance below is fixed by this plan. If a measured value is over one, that is a finding, not a reason to edit the number.
- A case is a page address. The unit test turns it into builder parameters with `explorerParams(initialState(address))` from `kspace/settings.js`, exactly as the page does.
- The numbers part runs in at most 30 seconds on this computer (measure with `node --test kspace/sweep.test.js`). If it is slower, report the time; trim group G only with the owner's agreement.
- The browser part runs in at most 4 minutes and is not part of the quick run. Full run (quick run plus browser sweep) at most 20 minutes.
- Each rule is proven by breaking the code on purpose: the named change is made, the rule's test must fail, and `git checkout` restores the file. A rule that does not fail is not finished.
- Repo files are CRLF. Edit `tools/smoke.mjs` with the editor, not a shell heredoc (backslashes). Run unit tests with `--test-concurrency=1`.
- Work on local branch `dixon-explorer` in `.worktrees/dixon-explorer`. No merge, no push. Commit messages end with the session's attribution trailer.

## Review Focus

- **A case whose timing is impossible** (red message: TE or TR too short, gradient above the limit). The page still draws a sequence, so all five rules apply to what is drawn. Task 2 requires every message to be one of the known kinds and prints how many cases carry one.
- **Echo trains that do not divide the matrix** (FSE, ETL 3, 5 or 7): the last TRs are shorter. Rule 2 must still find every row exactly once; rule 3's "same number of points" compares only TRs with the same number of read-outs.
- **The TR that holds the centre line** (ky = 0): its phase-encode lobe has zero height, so its path has fewer points. Rule 3 compares it only with itself.
- **Several passes**: a slice belongs to exactly one pass, and each pass must fill every row of each of its slices. Task 2 builds every pass, not only the first.
- **Dixon**: two echoes per TR; rules 1, 2 and 5 hold for each echo's k-space separately.
- **One inversion per slice with several slices** (FLAIR-type stacks): blocks are not back to back; rule 4 must use the full sequence of the TR (`scan.full(i)`), not the single-slice one.

---

## The five rules

All five are applied to every case. "Grid step" is Δk = 1 / FOV. Measured values are the largest over the trial cases run on 2026-12-27.

| Rule | Requirement | Tolerance | Measured |
|---|---|---|---|
| 1. Samples on the grid | For every sample of every TR, the exact k position from `adcSamples` is a grid point: `colExact` and `rowExact` are whole numbers, 0 to n − 1 | 1e-6 grid step | 1.5e-11 |
| 2. Every row once | Over a full scan, every cell (row, column) of every slice's k-space is sampled exactly once (Dixon: once per echo). Every slice is in exactly one pass | exact | exact |
| 3a. Drawn path, read-out | Between the first and last sample of each read-out (EPI: of the whole train), the straight pieces of `traceTrajectory` stay within the larger of 5 % of a grid step and 0.1 % of n grid steps of `kAt` | as stated | 0.03 step (0.15 at EPI 256, which is 0.06 % of the box) |
| 3b. Drawn path, elsewhere | Everywhere else, within 0.25 % of the path's whole extent (the larger of n grid steps and the path's own width or height) | as stated | 0.15 % |
| 3c. Repeated shapes | EPI: every interior turn has the same number of points and, mirrored, the same shape (1e-9 of a grid step). FSE: every echo interval without the centre line has the same number of points. Across TRs: TRs with the same number of read-outs and without the centre line have the same number of points | exact count | holds |
| 4. No collisions | In the full sequence of a TR (every slice block): on each gradient axis no lobe starts before the previous one on that axis ends; no gradient lobe, RF pulse or read-out lies outside 0 to TR; no two RF pulses overlap; no read-out overlaps an RF pulse or another read-out | 1e-9 ms | 0 violations |
| 5. Image | With the mask built from the scan's samples, `reconstruct(kspaceOf(slice), mask)` equals the phantom slice. With the mask of the first half of the TRs it does not | 1e-4 of the brightest pixel (equal); over 1e-2 (not equal) | to be measured in Task 5 |

Rule 5 is checked on the generated phantom (it needs no data file), at the stack centre, for matrix 32 and 64 cases only, to keep the run short.

## The cases

`tools/sweepcases.js` exports two arrays of addresses. Unless a value is given, a case uses the page's defaults for its sequence.

**`NUMBER_CASES` (414), built by loops so the list cannot drift from this table:**

| Group | Combinations | Count |
|---|---|---|
| A. Matrix | 5 sequences (SE, GRE, FSE, EPI, DIXON) × matrix 32, 64, 128, 256 | 20 |
| B. Gradient hardware | 5 sequences × max gradient 20, 80 × slew 70, 200, at matrix 64 | 20 |
| C. Geometry | 5 sequences × (FOV, bandwidth) = (120, 50), (120, 3000), (400, 50), (400, 3000), at matrix 64; 5 sequences × slice 1 mm, 10 mm | 30 |
| D. Echo train | FSE with ETL 2, 3, 4, 5, 7, 16, 32 at matrix 64 and ETL 5, 7, 32 at matrix 128; FSE ETL 8 with TE 10 and TE 200 | 12 |
| E. Inversion | SE and FSE × one inversion, two inversions, at matrix 64; SE one inversion with TI 20 and TI 4000 | 6 |
| F. Dixon | echo times by hand (3 and 9 ms; 9 and 3 ms); B0 non-uniformity 300 Hz; all at matrix 64 | 3 |
| G. Several slices | 5 sequences × slices 2, 3, 5, 8, 16, 32 × order sequential, interleaved × concatenations auto, 1, 2, 3, 4, at matrix 32 (300); 5 sequences with 5 slices and a 100 % gap (5) | 305 |
| H. Inversion with slices | SE and FSE × one inversion × slices 3, 8 × concatenations auto, 2 × both orders (16); SE and FSE × two inversions × 3 slices (2) | 18 |

**`PAGE_CASES` (40), written out one by one:**

- Matrix 32 and 256 for each of the 5 sequences (10)
- 5 slices for each sequence (5)
- 8 slices in 2 concatenations: SE, GRE, DIXON (3); the same GRE case with `passes=all` (1)
- One inversion on SE; two inversions on FSE; FSE one inversion with 5 slices; SE one inversion with 8 slices in 2 concatenations (4)
- FSE with ETL 32 and ETL 3 (2)
- EPI with 4 slices; EPI at 20 mT/m and slew 70 (2)
- Dixon with B0 300 Hz; Dixon with echo times by hand (2)
- GRE, 32 slices, matrix 32 (1)
- Impossible timing: GRE FOV 120, bandwidth 3000, matrix 256, max gradient 20; SE TE 1; SE TR 10 (3)
- Generated phantom: SE and DIXON (2)
- 5 slices with the first and with the last slice selected (2)
- 6 slices interleaved; 5 slices with a 100 % gap (2)
- Opened from the contrast page: `from=FLAIR&field=1.5T` on an FSE inversion case (1)

---

### Task 1: The case list

**Files:**
- Create: `tools/sweepcases.js`
- Test: `tools/sweepcases.test.js`

**Interfaces:**
- Produces: `export const NUMBER_CASES: string[]` (414 addresses, each starting with `?seq=`), `export const PAGE_CASES: string[]` (40 addresses), `export const groupOf(address): "A" | … | "H"`.

- [ ] **Step 1: Write the failing test**

```js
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
    const asked = new URLSearchParams(c), kept = new URLSearchParams(toQuery(initialState(c)));
    for (const [k, v] of asked) if (k !== "from" && k !== "field" && k !== "phantom") assert.equal(kept.get(k), v, `${c}: ${k}`);
  }
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `node --test tools/sweepcases.test.js`
Expected: FAIL, cannot find module `./sweepcases.js`.

- [ ] **Step 3: Write `tools/sweepcases.js`**

Loops over the table's values for `NUMBER_CASES`; a literal array for `PAGE_CASES`. Address keys are those in `kspace/settings.js` (`seq`, `matrix`, `gmax`, `slew`, `fov`, `bw`, `slice`, `etl`, `te`, `inv`, `ti`, `auto`, `teop`, `teip`, `b0`, `slices`, `order`, `conc`, `gap`, `sel`, `passes`, `phantom`, `from`, `field`). `groupOf` returns the letter of the loop that made the address.

- [ ] **Step 4: Run it and see it pass**

Run: `node --test tools/sweepcases.test.js`
Expected: 2 tests pass. If the second test fails because the page clamps a value in the table (for example a Dixon echo time outside its range), that is a fault in the table: report it and correct the table with the owner, not the page.

- [ ] **Step 5: Commit**

```bash
git add tools/sweepcases.js tools/sweepcases.test.js
git commit -m "K-space sweep: the list of cases, as page addresses"
```

### Task 2: Rules 1 and 2 (samples on the grid, every row once)

**Files:**
- Create: `kspace/sweep.test.js`

**Interfaces:**
- Consumes: `NUMBER_CASES` (Task 1); `initialState`, `explorerParams` (`kspace/settings.js`); `buildShots(name, P, sel)` (`kspace/scan.js`); `adcSamples(seq, prep)` (`shared/ktraj.js`).
- Produces (inside the test file, used by Tasks 3 to 5): `const scanOf = (address, sel) => ({ s, P, scan })` and `const passesOf = (address) => scan[]` (one scan per pass, built with `sel` = the first slice of each pass).

- [ ] **Step 1: Write the tests**

```js
const KNOWN_MESSAGES = ["TE too short", "TR too short", "TI too short", "TI1 must be at least", "TI2 too short", "Echoes too close", "Readout gradient", "Slice-select gradient"];

test("rule 1: in every case every sample lies on a grid point of k-space (1e-6 of a grid step)", () => {
  let worst = 0, messages = 0;
  for (const c of NUMBER_CASES) for (const scan of passesOf(c)) {
    for (const e of scan.first.errors) assert.ok(KNOWN_MESSAGES.some((m) => e.startsWith(m)), `${c}: unknown message "${e}"`);
    messages += scan.first.errors.length > 0;
    for (const shot of scan.shots) for (const a of adcSamples(shot.seq, shot.prep)) {
      const d = Math.max(Math.abs(a.colExact - Math.round(a.colExact)), Math.abs(a.rowExact - Math.round(a.rowExact)));
      worst = Math.max(worst, d);
      assert.ok(d <= 1e-6, `${c}: a sample of row ${a.row} is ${d} grid steps off the grid`);
      assert.ok(Math.round(a.colExact) >= 0 && Math.round(a.colExact) < scan.shots[0].seq.info.nx, `${c}: column outside the grid`);
      assert.ok(Math.round(a.rowExact) >= 0 && Math.round(a.rowExact) < scan.shots[0].seq.info.ny, `${c}: row outside the grid`);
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
```

- [ ] **Step 2: Run**

Run: `node --test kspace/sweep.test.js`
Expected: both pass on the unbroken code, and the console line names the worst value (about 1e-11). A failure here is a finding: stop and report the case's address.

- [ ] **Step 3: Prove each rule can fail**

Rule 1: in `shared/sequence.js`, in `readoutGeometry`, multiply the returned `halfArea` by 1.001. Run: rule 1 must FAIL. `git checkout shared/sequence.js`.
Rule 2: in `contrast/acquisition.js`, make `acquiredRows` return its rows with the last one replaced by the first. Run: rule 2 must FAIL. `git checkout contrast/acquisition.js`.
Rule 2, passes: in `kspace/scan.js`, change `passOf` to `(sel, C) => 0`. Run: rule 2 must FAIL with "slices are in no pass". `git checkout kspace/scan.js`.

- [ ] **Step 4: Commit**

```bash
git add kspace/sweep.test.js
git commit -m "K-space sweep: every sample on a grid point, every cell once, in 414 cases"
```

### Task 3: Rule 4 (no collisions in time)

**Files:**
- Modify: `kspace/sweep.test.js`

**Interfaces:**
- Consumes: `passesOf` (Task 2); `scan.full(i)` (`kspace/scan.js`), which returns the TR with every slice block; `gradEnd(g)` (`shared/sequence.js`).

- [ ] **Step 1: Write the test**

One test, "rule 4: in every case no two events on one axis overlap and nothing lies outside its TR". For each pass of each case and for TR 0, the middle TR and the last TR, take `seq = scan.full(i).seq` and require, with `eps = 1e-9`:

- gradients: for each axis x, y, z, sorted by `start`, `g[k].start >= gradEnd(g[k - 1]) - eps`; `g.start >= -eps` and `gradEnd(g) <= seq.tr + eps`;
- RF: sorted by `center`, `rf[k].center - rf[k].duration / 2 >= rf[k - 1].center + rf[k - 1].duration / 2 - eps`; each pulse inside 0 to `seq.tr`;
- read-outs: with `a.tc ± (a.n / 2) * a.dwell` as the window, none overlaps another or any RF pulse; each inside 0 to `seq.tr`.

Each assertion's message gives the address, the pass, the TR, the axis and the two events' labels and times.

- [ ] **Step 2: Run**

Run: `node --test kspace/sweep.test.js`
Expected: PASS. A failure is a finding.

- [ ] **Step 3: Prove it can fail**

In `shared/sequence.js`, in `spinEcho`, start the read-out pre-phaser 1 ms earlier (`ex.end - 1`), so it overlaps nothing on x but begins inside the slice-select lobe's time: this must still PASS (different axes may overlap). Then start the phase-encode lobe at `ex.end` on axis `"z"` instead of `"y"`: the test must FAIL naming the z axis. `git checkout shared/sequence.js`.
Then in `multiSlice`, shorten the block length by 1 ms (`const block = Math.max(...grads.map(gradEnd)) - 1`): the test must FAIL for cases of group G. `git checkout shared/sequence.js`.

- [ ] **Step 4: Commit**

```bash
git add kspace/sweep.test.js
git commit -m "K-space sweep: no gradient, RF pulse or read-out collides or leaves its TR"
```

### Task 4: Rule 3 (the drawn path is true)

**Files:**
- Modify: `kspace/sweep.test.js`

**Interfaces:**
- Consumes: `traceTrajectory(seq, t0, t1, prep)` (`shared/ktraj.js`), called exactly as `kspace/ui.js` calls it for one slice: `traceTrajectory(shot.seq, 0, shot.activeEnd, shot.prep)`; `shot.prep.kAt(t)` for the exact path.

- [ ] **Step 1: Write the tests**

Three tests, over groups A to F (one slice; with several slices the page draws the same single-slice path, moved in time).

"rule 3a and 3b: the drawn path stays on the exact path". For TR 0, six TRs spread evenly and the last TR of each case: for each drawn piece longer than 1e-8 ms, compare the piece with `kAt` at 1/8, 2/8, …, 7/8 of its length; the gap is `hypot(Δkx / dkx, Δky / dky)` in grid steps. Inside a read-out (from the first to the last sample of an ADC event; for EPI from the first sample of the first to the last sample of the last): at most `max(0.05, 0.001 * nx)`. Elsewhere: at most `0.0025 * max(nx, pathWidth / dkx, pathHeight / dky)`. The test prints the worst value of each kind and its case.

"rule 3c: every EPI turn is drawn from the same points". For each EPI case: split the drawn points at the read-out centres; every interior interval has the same number of points, and `|kx − kx at the interval's start|` and `ky − ky at the interval's start`, in grid steps, agree with the first interior interval's to 1e-9.

"rule 3c: TRs of the same kind are drawn with the same number of points". For each case, group the TRs by (number of read-outs, whether the TR holds row ny / 2); within a group every TR's drawn path has the same number of points. For FSE, within a TR, every interval between two refocusing pulses that does not hold row ny / 2 has the same number of points.

- [ ] **Step 2: Run**

Run: `node --test kspace/sweep.test.js`
Expected: PASS, with the worst read-out value about 0.15 grid step (EPI, matrix 256) and the worst elsewhere about 0.15 %. A failure is a finding.

- [ ] **Step 3: Prove each can fail**

3a/3b: in `shared/ktraj.js`, change `perRamp = 8` to `perRamp = 2`. Must FAIL. Restore.
3c, turns: in `traceTrajectory`, go back to even time steps for EPI (replace the returned `times` by 2500 evenly spaced ones between `t0` and `t1`): the turns test must FAIL (this is the fault found by hand on 2026-12-24). Restore.
3c, TRs: in `traceTrajectory`, add one extra point (`times.push(times[times.length - 1])` before the arrays are built) only when `seq.events` holds an ADC of row 3: the TR test must FAIL. `git checkout shared/ktraj.js`.

- [ ] **Step 4: Commit**

```bash
git add kspace/sweep.test.js
git commit -m "K-space sweep: the drawn path stays on the exact path, and repeated shapes are drawn alike"
```

### Task 5: Rule 5 (the image from the full k-space is the phantom slice)

**Files:**
- Modify: `kspace/sweep.test.js`

**Interfaces:**
- Consumes: `createPhantom()` (`phantom/phantom.js`); `sampleSlice(phantom, "axial", zMm, { nx, ny, fovRead, fovPhase, thicknessMm })`, `composeSignal(sampled, lut)`, `labelSignals(model, p)` (`contrast/image.js`); `computeModel`, `defaultParams` (`contrast/physics.js`); `kspaceOf(values, nx, ny)`, `reconstruct(K, mask, nx, ny, 0)` (`contrast/kspace.js`). `kspace/scan.test.js` already builds a model this way (see its "FLAIR stack opened from the contrast page" test) and is the pattern to follow.

- [ ] **Step 1: Write the test**

"rule 5: the image rebuilt from every sample of the scan is the phantom slice; from half the TRs it is not". For each case of groups A to F with matrix 32 or 64: `slice` = the generated phantom's signal image at z = `P.stackCenterMm`; `K = kspaceOf(slice, nx, ny)`; `mask` = 1 at `row * nx + col` for every sample of every shot (echo 0); `img = reconstruct(K, mask, nx, ny, 0)`. Require `max |img − slice| <= 1e-4 * max(slice)`, and `max(slice) > 0`. Then the same with the mask of the first half of the TRs (for EPI, the first half of the samples): require `max |img − slice| > 1e-2 * max(slice)`. Print the worst full-scan difference.

- [ ] **Step 2: Run**

Run: `node --test kspace/sweep.test.js`
Expected: PASS. If the full-scan difference is over 1e-4 because of the FFT's own precision, report the measured value to the owner before changing the tolerance.

- [ ] **Step 3: Prove it can fail**

In `kspace/scan.js`, in `shotOf`, record `row: Math.round(s.rowExact) % 2 === 0 ? Math.round(s.rowExact) : 0`. Rules 2 and 5 must both FAIL. `git checkout kspace/scan.js`.

- [ ] **Step 4: Check the time and commit**

Run: `node --test kspace/sweep.test.js` and read the total. Expected: at most 30 s. Then the whole suite: `node --test --test-concurrency=1 "**/*.test.js"`. Expected: every test passes.

```bash
git add kspace/sweep.test.js
git commit -m "K-space sweep: the image from a full scan is the phantom slice"
```

### Task 6: The browser sweep

**Files:**
- Modify: `tools/smoke.mjs` (import `PAGE_CASES`; a new page entry `kspace-sweep`; the `--full` flag; pages marked `slow: true` are left out unless named or `--full` is given)
- Modify: `CLAUDE.md` (Run / test), `.claude/skills/qc` only if it lists the commands

**Interfaces:**
- Consumes: `PAGE_CASES` (Task 1); the step kinds `url`, `click`, `wait`, `expect` and the `KS` helpers already in `tools/smoke.mjs`.
- Produces: `node tools/smoke.mjs kspace-sweep` (the sweep alone), `node tools/smoke.mjs --full` (every page and the sweep), `node tools/smoke.mjs` (as today, without the sweep).

- [ ] **Step 1: Add the entry**

`{ name: "kspace-sweep", path: "kspace/", slow: true, steps: PAGE_CASES.flatMap(sweepCase) }` where `sweepCase(address)` gives `["url", address]`, `["click", "fillAll"]`, `["wait", 700]` and one `expect` named `sweep ${address}` that requires:

- the k-space picture is not blank: in `#kCanvas` more than 1 % of the pixels differ from the top-left pixel (Dixon: `#kCanvas2` too);
- the image is not blank: in `#rCanvas` the brightest pixel is above 30 and at least 2 % of the pixels are above 30;
- the time slider reaches the end of the scan: after `jump(max of #trJump)` and `at(1000)`, the clock reads `TR N of N` and its `t` is within 1 % of the TR in the information panel;
- several slices: the strip has as many figures as slices and one is marked selected;
- every red message ends with one of the two notes (`NEAREST`, `AS_ASKED`).

Page errors and console errors are already recorded as problems by the runner for every step; confirm this by reading `runPage` before relying on it, and if an exception during a step is not recorded, add that to the `expect`.

- [ ] **Step 2: Run the sweep**

Run: `node tools/smoke.mjs kspace-sweep`
Expected: `kspace-sweep pass`, in at most 4 minutes. A failing case is a finding: report its address.

- [ ] **Step 3: Prove it can fail**

In `kspace/ui.js`, make `mask()` return an empty mask when `scan.ny === 256`: the two matrix-256 cases must FAIL on "image is blank". Restore. Then throw an error in `buildStrip` when there are 32 slices: that case must FAIL. `git checkout kspace/ui.js`.

- [ ] **Step 4: Check the quick run is unchanged**

Run: `node tools/smoke.mjs`
Expected: the 8 pages of today, no `kspace-sweep` line, 8/8 pass.

- [ ] **Step 5: Documents and commit**

`CLAUDE.md`, Run / test: add `node tools/smoke.mjs --full` ("every page and the k-space sweep; before a push to main") and `node tools/smoke.mjs kspace-sweep`. `docs/testing/kspace-features.md`: rows A8, A9, D1, D2, E1 take their new status with the test names, gap 1 is marked filled with the date, and a section "Stage 2 sweep" gives the counts, the measured worst values and what is not proven. `docs/superpowers/specs/2026-12-25-regression-testing-design.md`: status line, and rule 3's wording as the owner settled it.

```bash
git add tools/smoke.mjs CLAUDE.md docs/testing/kspace-features.md docs/superpowers/specs/2026-12-25-regression-testing-design.md
git commit -m "K-space sweep: 40 cases opened in the browser, left out of the quick run"
```

### Task 7: Full run and report

- [ ] **Step 1:** `node --test --test-concurrency=1 "**/*.test.js"`. Expected: all pass.
- [ ] **Step 2:** `node tools/smoke.mjs --full`. Expected: 9/9, in at most 20 minutes. If the run is cut off by the tool's 10-minute limit, run it as `kspace`, then `kspace-sweep`, then the other seven, and say so.
- [ ] **Step 3:** Report to the owner: the counts, the worst measured value of each rule and its case, every finding with its address, what was not proven, and the time of the quick and full runs. Nothing is pushed.

## What this sweep will not prove

- Rule 5 uses the generated phantom and only the stack's centre slice; Colin27 needs its data file and is left to the page checks.
- The browser part checks that pictures are not blank, not that they are right. Stage 3 (approved pictures) is for that.
- Combinations outside the table. The table varies one group of settings at a time from the defaults; it does not cross every setting with every other.
- Playback over time. The sweep reads the scan's numbers and moves the sliders; the playback checks of 2026-12-26 cover Play.
