# Multi-slice inversion recovery (FLAIR and STIR), stage 1: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unlock several slices for FLAIR and STIR on the contrast page, with every slice's inversion history simulated and shown.

**Architecture:** A regular-interleave scheduler in `shared/sequence.js` places one inversion and one read-out per slice per TR. The existing cross-talk engine already applies every RF pulse to Mz(z); it gains a signed "level" output. The contrast page adds the neighbours' effect (level with all slices minus level alone) to its textbook FLAIR equation.

**Tech stack:** Static HTML, ES modules, Plotly 2.35.2, `node --test`, `tools/smoke.mjs` (headless Chrome).

**Spec:** `docs/superpowers/specs/2026-12-03-multislice-ir-design.md` (approved by the owner 2026-12-03). Read it first.

## Global constraints

- Work only in `.worktrees/multislice-ir` (branch `multislice-ir`). Do not merge to `main`, push, or touch `data/brainweb/`.
- With one slice, every number on the contrast page is exactly what it is today. `contrast/golden.json` is not edited.
- With `inversion: "none"`, every builder in `shared/sequence.js` returns exactly what it returns today.
- The k-space explorer's behaviour does not change in this stage.
- DIR stays single-slice with the "coming next" note.
- Physics goes in DOM-free modules as pure functions, test first. Units: ms, Hz, mT/m, mm.
- Text that changes width stays off slider rows.
- Unit tests: `node --test --test-concurrency=1 "**/*.test.js"` (469 pass before this work). Page checks: `node tools/smoke.mjs contrast` (over 2 minutes: run in the background).
- Commit after each task; messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- **Stop rule (spec):** if the default FLAIR protocol (TR 9000, TI 2500, TE 90, ETL 16, 5 mm, 12 slices, gap 20 %, interleaved, inversion 2×) does not show a clear CSF residual at 1 concatenation and a clear improvement at 2, stop and tell the owner. Do not tune.

## Review focus

Each line has a test in the task named.

1. TR shorter than TI + one read-out (no slice fits): `maxSlices` is 1, a message says so, nothing throws or goes negative. (Task 1)
2. More slices than fit with Concatenations fixed at 1: concatenations rise with the existing message, as for FSE. (Task 1)
3. The explorer with inversion on and then Slices raised above 1: its sequence is the same as today (non-inversion multi-slice). (Task 1)
4. An old link or pinned state without `invThick`: FLAIR gets 2, STIR 1, others 1; no NaN. (Task 3)
5. 32 slices, ETL 32, inversion 3×: the middle-slice shift computes in under 500 ms after the first call and all values are finite. (Task 3)

---

### Task 1: Scheduler and interleaved inversion events

**Files:** Modify `shared/sequence.js`; test `shared/sequence.test.js`; read `kspace/settings.js`, `kspace/scan.js`.

**Interfaces — produces:**
- `DEFAULTS.invThick = 1`.
- `irSchedule({ TR, invMs, slotMs, r0Ms }) → { n, deltaMs, maxSlices }` (exported, pure):
  `n = floor((r0Ms − invMs)/(invMs + slotMs))`; `deltaMs = n ≥ 1 ? (r0Ms − invMs)/n : r0Ms + slotMs`;
  `maxSlices = max(1, floor((TR − r0Ms − slotMs)/deltaMs) + 1)`.
- `irSliceTiming(P0, rows, build?) → { slotMs, maxSlices, concatenations, passes, scanFactor, messages, ir: { invMs, slotMs, r0Ms, deltaMs, n } }`.
  Same build lookup and errors as `sliceTiming`; requires `P.inversion === "IR"` (throws otherwise). `invMs` = inversion block length (`lead + tail` of `inversionBlock`), `r0Ms = lead + TI − exciteCentre` with TI raised to the block's minimum TI as `withInversion` does (message "TI too short: the minimum TI is N ms"). Passes come from the existing `packSlices` logic with `maxSlices` from `irSchedule` (refactor `packSlices` to accept a given `maxSlices`).
- `multiSlice(build)`: when `P.inversion === "IR"` and slices > 1, slice at acquisition position `a` gets its inversion block starting at `a·deltaMs` and its imaging events shifted by `a·deltaMs + r0Ms`. Inversion RF events: `role: "invert"`, with `slice`, `zMm`, `gss`, `freqHz` like the others. `info` additionally carries `ir` and `ti`. `"DIR"` with slices > 1 keeps today's behaviour (inversion ignored).
- `inversionBlock`: slice-select amplitude divided by `P.invThick`; spoiler unchanged.

- [ ] **Step 1: failing tests** in `shared/sequence.test.js`:
  - `irSchedule` long TI: `{TR: 9000, invMs: 6, slotMs: 194, r0Ms: 2406}` → `n === 12`, `deltaMs === 200`, `maxSlices === 33`.
  - `irSchedule` short TI: `{TR: 3000, invMs: 6, slotMs: 100, r0Ms: 90}` → `n === 0`, `deltaMs === 190`, `maxSlices === 15`.
  - Review focus 1: `{TR: 2000, invMs: 6, slotMs: 194, r0Ms: 2406}` → `maxSlices === 1`; `irSliceTiming` with TR 2000, TI 2500 returns a message matching `/TR/` and does not throw.
  - `BUILDERS.FSE` with `{inversion: "IR", TI: 2500, TR: 9000, ETL: 16, slices: 12, invThick: 2}`: for every slice, excite centre − invert centre equals 2500 within 1e-6; inversions are in acquisition order (0, 2, 4, … then 1, 3, …); no inversion block overlaps any read-out block (compare intervals built from each slice's gradient events); the last gradient ends ≤ TR; brute-force count of slices that fit equals `info.maxSlices`.
  - Same for STIR-like `{TI: 200, TR: 3000, ETL: 8, slices: 6}` (covers `n` of 0 or 1).
  - Inversion gradient: the invert event's `gss` × 2 equals the `gss` with `invThick: 1` (1e-9).
  - Review focus 2: `{slices: 32, TR: 3000, TI: 2500, concatenations: 1, overflow: "passes"}` → `concatenations > 1` and a message matching `/cannot hold/`.
  - Unchanged output: for SE, GRE, FSE, EPI with `inversion: "none"` at slices 1 and 5, `JSON.stringify` of the result equals a snapshot taken from the function before the change (capture the snapshots in the test file first, from unmodified code, and confirm they pass before editing `sequence.js`).
  - Review focus 3: build the explorer's parameters the way `kspace/` does for "inversion on, slices 3" and assert the sequence has no `role: "invert"` event. If the explorer currently passes `inversion: "IR"` through, make `kspace/settings.js` (or the place that assembles builder parameters) send `"none"` when slices > 1, so the explorer is unchanged.
- [ ] **Step 2:** run `node --test shared/sequence.test.js`; the new tests fail, the snapshot tests pass.
- [ ] **Step 3:** implement the interfaces above.
- [ ] **Step 4:** run `node --test shared/sequence.test.js kspace/*.test.js`; all pass.
- [ ] **Step 5:** commit "Sequence: interleaved inversion recovery for several slices".

### Task 2: Engine level output and the physics check

**Files:** Modify `shared/crosstalk.js`; test `shared/crosstalk.test.js`.

**Interfaces — consumes:** Task 1's `BUILDERS` with `inversion: "IR"`. **Produces:** each entry of `crossTalk(seq, tissues).slices` gains `level: { [tissue]: { all, alone } }`: with `S(m) = Σ m(z)·w(z)·dz` (complex, the existing weights) and `S1 = S(1)`, `level = Re(S(m)·conj(S1)) / |S1|²`, for `m` = Mz before the excitation with all slices and with the slice alone. `factor` is unchanged. Update the header comment (invert pulses, `level`).

- [ ] **Step 1: failing tests** (CSF T1 from `TISSUE_T1("3.0T")`; FLAIR parameters from the stop rule; build with `BUILDERS.FSE`, rows from `shotRows` as `contrast/protocol.js` does):
  - A GRE multi-slice sequence: `level.all / level.alone` equals `factor` within 1e-6 for WM (levels positive).
  - FLAIR, 3 slices, gap 400 %, inversion 1×: `|all − alone| < 0.01` for CSF.
  - Stop-rule test: 12 slices, gap 20 %, inversion 2×, middle slice (index 5). With `concatenations: 1`: `|all − alone| > 0.10` for CSF. With `concatenations: 2` (the pass that holds slice 5): `|all − alone|` is less than half the 1-concatenation value.
  - All levels finite and within [−1.05, 1.05].
- [ ] **Step 2:** run; they fail (no `level`).
- [ ] **Step 3:** implement. Print the two stop-rule numbers once (`console.log` in a scratch run, not in the test) and record them in the commit message.
- [ ] **Step 4:** run `node --test --test-concurrency=1 shared/crosstalk.test.js`. **If the stop-rule test fails with a correct implementation, stop and report the numbers to the owner.**
- [ ] **Step 5:** commit "Cross-talk: signed level before the excitation; inversion pulses".

### Task 3: Contrast protocol and signal

**Files:** Modify `contrast/protocol.js`, `contrast/physics.js`; tests `contrast/protocol.test.js`, `contrast/physics.test.js`.

**Interfaces — produces:**
- `protocolMode("FLAIR") === "ir"`, `"STIR"` → `"ir"`, `"DIR"` → `"single"`.
- `defaultInvThick(seq)` → 2 for FLAIR, else 1. `PROTOCOL_DEFAULTS.invThick = 1`. `invThickOf(p)` = finite `p.invThick` clamped to [1, 3], else `defaultInvThick(p.seq)`; used everywhere `p.invThick` is read.
- `builderParams(p)`: for mode `"ir"`, `inversion: "IR"`, `TI: p.TI`, `invThick: invThickOf(p)`, builder name FSE (SE when ETL is 1); otherwise as today.
- `KEYS` gains `"TI"` and `"invThick"`.
- `protocolTiming(p)` for `"ir"`: one slice → today's single result but with `mode: "ir"`; more → from `irSliceTiming`, plus `ir`.
- `middleSliceIrShift(p) → { [tissue]: number } | null`: `level.all − level.alone` of the middle slice in its pass; null unless mode `"ir"`, slices > 1 and `crossTalkOn`. Memoised like `middleSliceFactors`, which returns null for `"ir"`.
- `irResidual(p, shift = 0) → { tissue: "CSF" | "Fat", value, alone }` (null unless FLAIR or STIR): `L = 1 − 2e^(−TI/T1) + e^(−TR/T1)`, `value = |L + shift| / (1 − e^(−TR/T1))`, `alone = |L| / (1 − e^(−TR/T1))`, T1 of CSF (FLAIR) or Fat (STIR) at `p.field`.
- `flairSignal(TR, TI, TE, T1, T2, PD, fatSat, isFat, shift = 0)`: the bracket becomes `|1 − 2E_TI + E_TR + shift|`.
- `computeModel(p, { scanFactor, crossTalk, irShift = null })`: for FLAIR and STIR passes `irShift[name] ?? 0` to the signal; returns `irShift` in the model.

- [ ] **Step 1: failing tests**
  - Replace "inversion sequences run single-slice": FLAIR and STIR with `slices: 12` give `mode "ir"`, `N 12`, a finite `maxSlices`, `ir.deltaMs > 0`; DIR with `slices: 12` gives `N 1`.
  - FLAIR with `slices: 1`: `protocolTiming` has `N 1`, `scanFactor 1`; `middleSliceIrShift` is null; `computeModel` equals `computeModel` called with no options (deep equal on `signals` and `snrs`).
  - `flairSignal` with shift 0 equals the 8-argument call; with `T1 = 4000, TR = 9000`, TI at `csfNullTi(9000, 4000)` and shift 0.2 the result is `PD·0.2·e^(−TE/T2)` within 1e-9.
  - `irResidual` at the null TI: `alone < 0.01`; with shift 0.2: `value` = `0.2/(1 − e^(−9000/4000))` within 1e-9; STIR returns `tissue "Fat"`; FSE returns null.
  - Stop-rule protocol through `middleSliceIrShift`: `irResidual(...).value` with Concatenations 1 exceeds the value with 2 by more than 0.05; `crossTalkOn: false` → null.
  - Review focus 4: `p.invThick` undefined, NaN or 9 → `builderParams` gives 2 (FLAIR), 1 (STIR), 3 (clamped 9).
  - Review focus 5: FLAIR, 32 slices, ETL 32, `invThick: 3`: all shifts finite; a second call with TI changed by 50 ms takes under 500 ms (same style as the existing "speed" test).
  - Changing only `TI` or only `invThick` changes the `protocolTiming` result (cache key).
- [ ] **Step 2:** run both test files; new tests fail.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run `node --test --test-concurrency=1 "contrast/*.test.js"`; all pass, golden tests untouched.
- [ ] **Step 5:** commit "Contrast: multi-slice FLAIR and STIR timing, residual and signal shift".

### Task 4: TR strip layout

**Files:** Modify `contrast/trstrip.js`; test `contrast/trstrip.test.js`.

**Interfaces — consumes:** `timing.mode === "ir"`, `timing.ir`. **Produces:** `trStripLayout(timing, TR, order, scanSec)` in `"ir"` mode with N > 1 returns rows whose `blocks` are `{ slice, kind: "inv" | "read", x0, x1 }` (fractions of TR, clamped to 1): for acquisition position `a`, inv = `[a·Δ, a·Δ + invMs]/TR`, read = `[a·Δ + r0Ms, a·Δ + r0Ms + slotMs]/TR`; `idleFrom` = the last read block's `x1`; plus `ti: { x0, x1 }` from the first slice's inversion start to its read-out start. Caption format unchanged. Other modes return exactly today's objects (no `kind`, no `ti`).

- [ ] **Step 1: failing tests:** with `ir = { invMs: 6, slotMs: 194, r0Ms: 2406, deltaMs: 200, n: 12 }`, TR 9000, 4 slices interleaved in one pass: 8 blocks; slice labels of the inv blocks are 1, 3, 2, 4; each read block starts `2406/9000` after its inv block; `ti` is `{ x0: 0, x1: 2406/9000 }`; the existing tests still pass unchanged.
- [ ] **Step 2–4:** run (fail), implement, run (pass).
- [ ] **Step 5:** commit "TR strip: inversion marks and read-outs for inversion recovery".

### Task 5: Page

**Files:** Modify `contrast/ui.js`, `contrast/index.html`, the stylesheet that holds `.trstrip` (find with grep), `tools/smoke.mjs`.

**Consumes:** Tasks 3 and 4.

- [ ] **Step 1: page checks first** in the `contrast` entry of `tools/smoke.mjs` (they fail before the UI change):
  - FLAIR, Slices 12: the slices slider is enabled; `#trstrip` is visible and has inversion marks (count 12 in row 1) and read-out blocks; the residual read-out matches `Residual CSF: \\d+ %`; the Siemens sentence is present with Concatenations Auto.
  - Set Concatenations 2: the residual percentage is lower than before; the Siemens sentence is gone.
  - Inversion thickness control: visible, value 2 for FLAIR; switch to STIR → value 1 and the read-out says `Residual fat`.
  - Slices back to 1 on FLAIR: no strip, no residual read-out, no inversion-thickness control.
  - DIR: slices slider disabled and the "coming next" note shown.
  - FSE with 5 slices: strip and meters as before (existing checks stay).
- [ ] **Step 2:** implement in `ui.js`:
  - Slider `invThick`, label "Inversion thickness (× slice)", 1–3 step 0.25, shown when mode is `"ir"` and slices > 1; its value text on its own line. Hint for FLAIR: "2× is a Siemens-like default for head FLAIR: a wider inversion also inverts CSF about to flow into the slice." On sequence change set `p.invThick = defaultInvThick(seq)`.
  - `syncSliceControls`: `single` only for mode `"single"`; concatenations and cross-talk box shown for `"packed"` and `"ir"`; the "coming next" note only for DIR.
  - `computeModel(p, { scanFactor, crossTalk: middleSliceFactors(p), irShift: middleSliceIrShift(p) })`.
  - Read-out element (new `<p id="irResidual">` near the strip, not on a slider row): line 1 `Residual CSF: 21 % of its signal without the inversion (one slice alone: 0 %)` (or `Residual fat`); line 2 when `value − alone ≥ 0.05`: "Neighbouring inversions overlap this slice. Try 2 concatenations or a wider gap." plus, for FLAIR with Concatenations Auto resolving to 1, " Siemens recommends at least 2 concatenations for head FLAIR for this reason." Hidden unless mode `"ir"` and slices > 1.
  - Strip drawing: `kind: "inv"` as a narrow mark (minimum 2 px) in the slice's colour, `"read"` as today's block, a bracket labelled "TI" from `layout.ti`. Caption below the strip in `"ir"` mode, exact text from the spec.
  - `sliceMeterText` works for `"ir"` as for `"packed"`.
- [ ] **Step 3:** run `node tools/smoke.mjs contrast` in the background; all checks pass. Look at the screenshot of the FLAIR strip in `qc-out/`.
- [ ] **Step 4:** commit "Contrast page: multi-slice FLAIR and STIR".

### Task 6: Documents and full check

**Files:** `docs/roadmap.md` (multi-slice IR: FLAIR and STIR built on the contrast page; explorer and DIR next), `README.md` if it describes the contrast page's slice limits, `CLAUDE.md` only if a new gotcha was found.

- [ ] **Step 1:** update the documents.
- [ ] **Step 2:** run `node --test --test-concurrency=1 "**/*.test.js"` and `node tools/smoke.mjs` (background). Report exact counts. Known noise: the cross-talk speed tests and the 500 ms slider check under machine load; rerun once before judging.
- [ ] **Step 3:** commit. Then the final independent review of the whole branch, and offer the owner a local preview. No merge, no push.
