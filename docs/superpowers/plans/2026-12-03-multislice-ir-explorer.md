# Multi-slice inversion recovery in the k-space explorer (stage 2): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The k-space explorer keeps "One inversion (FLAIR, STIR)" on with several slices, plays the real interleave, and shows each slice's residual CSF or fat.

**Architecture:** Reuse stage 1's shared scheduler (`shared/sequence.js`) and engine (`shared/crosstalk.js`). The explorer's settings pass the inversion through; `kspace/scan.js` learns the interleaved block offsets and gains one helper that turns a slice's cross-talk result into label signals; the page draws from those.

**Tech stack:** Static HTML, ES modules, `node --test`, `tools/smoke.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-03-multislice-ir-explorer-design.md` (approved by the owner 2026-12-03; execution method chosen: native, one independent reviewer at the end).

## Global constraints

- Work only in `.worktrees/multislice-ir-explorer` (branch `multislice-ir-explorer`). No merge to `main`, no push, nothing under `data/brainweb/`.
- With one slice, or with inversion "none", the explorer behaves exactly as today (existing tests and page checks pass unchanged).
- "Two inversions (DIR)" with several slices stays off, with a note.
- The explorer's residual equals the contrast page's for the same protocol and slice. If it differs by more than rounding, stop and find out why.
- The contrast page's single-slice diagram does not change (`shared/seqdiagram.js` labels only RF events that carry a slice).
- Pure functions with a test first. Text that changes width stays off slider rows.
- Unit tests: `node --test --test-concurrency=1 "**/*.test.js"` (495 pass before this work). Page checks: `node tools/smoke.mjs kspace` and `contrast` (minutes each: run in the background). In `tools/smoke.mjs`, edit regular expressions with the editor, not through a shell heredoc (the shell halves backslashes).
- Commit after each task; messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review focus

1. An address with `inv=IR&slices=5` but no `invt` (links made before this change, which then showed no inversion): opens with the inversion on at 2×; nothing is NaN. (Task 1)
2. Inversion on, several slices, then the sequence changed to GRE or EPI: no inversion events, no thickness control. (Task 1)
3. TR too short for the stack with Concatenations 1 (the explorer's "raise TR" mode): TR is raised with the error message; sample times still match the sequence. (Task 2)
4. A slice in another pass selected: `offset(j)` is null as today and the thumbnail caption still shows its residual. (Tasks 2, 4)
5. TI below the block's minimum with several slices: the sequence plays the raised TI and the residual uses that played TI. (Task 3)

---

### Task 1: Settings

**Files:** `kspace/settings.js`, `kspace/settings.test.js`.

**Produces:**
- `RANGES.invThick = [1, 3]`; address key `invt`; `invThick` is numeric (kept to steps of 0.25).
- `applies(key, s)`: with several slices, `inversion` applies as with one slice; `TI` applies when inversion is "IR"; `TI1`/`TI2` do not apply with several slices; `invThick` applies when slices > 1 and inversion is "IR" (and the sequence is SE or FSE).
- `explorerParams(s)`: several slices → inversion "IR" passes through with `invThick: s.invThick ?? 2`; "DIR" → "none". One slice: as today (`invThick` 1).
- `fromContrast(p, timing)`: `timing.mode === "ir"` with N > 1 carries slices, gap, order, `conc`, `sel` like "packed", plus `invThick` (finite `p.invThick` clamped to the range, else 2 for FLAIR and 1 for STIR).

- [ ] Step 1: failing tests: round trip of `invt` (present only when it applies); `applies` cases above; `explorerParams` for IR and DIR at 1 and 3 slices; `fromContrast` for a 12-slice FLAIR (`inversion "IR"`, `slices 12`, `invThick 2`, `sel 5`, `conc` = the timing's) and STIR (`invThick 1`); review focus 1 (`initialState("?seq=FSE&inv=IR&slices=5")` → `explorerParams` has `inversion "IR"`, `invThick 2`) and 2 (`seq: "GRE"` → inversion "none", `applies("invThick")` false).
- [ ] Step 2: run `node --test kspace/settings.test.js` (new tests fail). Update the existing tests that assert the inversion is dropped with several slices.
- [ ] Step 3: implement. Step 4: run (pass). Step 5: commit "Explorer settings: one inversion with several slices, inversion thickness".

### Task 2: Scan timing

**Files:** `kspace/scan.js`, `kspace/scan.test.js`.

**Produces:** `buildShots` and `stackCrossTalk` use `irSliceTiming` for the number of concatenations when `P.inversion === "IR"` and slices > 1. One internal helper gives the time from a single-slice shot to acquisition position `a`'s read-out block: `a × block` without inversion, `a × ir.deltaMs + ir.r0Ms` with it (from `first.info.ir`); `offset(j)` and `full(i)` use it. Return shape unchanged.

- [ ] Step 1: failing tests: FSE, `inversion "IR"`, TI 2500, TR 9000, ETL 8, matrix 64, 6 slices: for shots 0 and 1, the sample times of `full(i)` equal, slice by slice, the ADC sample times computed from `full(i).seq` (as the existing "several slices" test does); `offset(j)` equals excitation centre of slice j minus the single-slice shot's excitation centre; `C` equals `irSliceTiming(...).concatenations`; `scanMs` = TR × shots × C. Review focus 3: 20 slices, TR 3000, `concatenations: 1, overflow: "tr"` → `first.tr > 3000`, an error starting "TR too short", samples still match. Review focus 4: 6 slices, 2 concatenations, `sel` in pass 0 → `offset` of a pass-1 slice is null. `stackCrossTalk` returns `level` for every slice of every pass.
- [ ] Steps 2–4: run (fail), implement, run `node --test kspace/scan.test.js` (pass). Step 5: commit "Explorer scan: interleaved inversion-recovery slice blocks".

### Task 3: Slice signals and residual

**Files:** `shared/crosstalk.js` (+ test), `contrast/protocol.js`, `kspace/scan.js` (+ test).

**Produces:**
- `irShiftOf(slice) → { [tissue]: level.all − level.alone }` in `shared/crosstalk.js`; `middleSliceIrShift` uses it.
- In `kspace/scan.js`: `sliceLabelSignals(p, slice, inverted) → Float32Array(8)` (p: the contrast-model parameters the page already builds; slice: an entry of `stackCrossTalk(...).slices`, or null for one slice). `inverted` false: `labelSignals(computeModel(p), p)` × `labelFactors(slice.factor)` (today's values). `inverted` true: `labelSignals(computeModel(p, { irShift: irShiftOf(slice) }), p)`.
- `sliceResidual(p, slice) → { tissue: "CSF" | "Fat", value, alone, added }`: evaluates `irResidual` for CSF (as FLAIR) and fat (as STIR) at p's TR, TI and field, picks the tissue with the smaller `alone`, and applies that tissue's shift.

- [ ] Step 1: failing tests: `irShiftOf` on a FLAIR stack equals the differences; `sliceLabelSignals` with `inverted` false equals today's computation (lut × factors) for an FSE stack; for the default FLAIR protocol with 12 slices (TR 9000, TI 2500, TE 90, ETL 16, 256 matrix, FOV 280, gap 20 %, 2×), the explorer path (settings from `fromContrast`, `stackCrossTalk`, middle slice) gives a CSF label signal equal to the contrast page's `computeModel(p, { irShift: middleSliceIrShift(p) })` within 1e-6 relative, and `sliceResidual(...).value` equal to `irResidual(p, shift.CSF).value` within 1e-6; residual of slice 0 < residual of the middle slice; TI 200, TR 3000 picks "Fat". Review focus 5: TI 5 ms with several slices → the model TI passed is the played TI (`first.info.ti[0]`), residual finite.
- [ ] Steps 2–4: run (fail), implement, run `node --test --test-concurrency=1 "shared/*.test.js" "kspace/*.test.js" "contrast/*.test.js"` (pass). **If the agreement test fails with a correct implementation, stop (global constraint).** Step 5: commit "Explorer: per-slice signals and residual for inversion recovery".

### Task 4: Page and diagram

**Files:** `kspace/ui.js`, `kspace/index.html` (if needed), `shared/seqdiagram.js` (+ `shared/seqdiagram.test.js`), `contrast/ui.js` (the link), `tools/smoke.mjs`.

- [ ] Step 1: unit test for the diagram: an inversion RF event with `slice` gets the `S<n>` label; without `slice` the SVG is byte-identical to today's (fingerprint from unmodified code).
- [ ] Step 2: page checks in the `kspace` entry (written before the page change): address `?seq=FSE&inv=IR&ti=2500&tr=9000&te=90&etl=16&slices=12&gap=20&invt=2&matrix=64`: 12 thumbnails whose captions match `CSF \\d+ %`; the diagram contains inversion labels; the thickness control is visible with value 2; the middle slice's caption percentage is greater than slice 1's; set Concatenations 2 → the middle slice's percentage drops; play, wait, pause without console errors; `inv=DIR&slices=3` shows the DIR note and no inversion in the diagram; `inv=IR&slices=1` behaves as before. In the `contrast` entry: FLAIR with 12 slices → the explorer link's address contains `slices=12`, `inv=IR` and `invt=2`.
- [ ] Step 3: implement:
  - `CONTROLS`: `{ key: "invThick", label: "Inversion thickness (× slice)", min: 1, max: 3, step: 0.25 }` after TI; switching the inversion to "IR" sets `state.invThick ??= 2`.
  - Main image (`phantomKspace`) and thumbnails (`renderThumb`) take their label signals from `sliceLabelSignals`; cache keys include the shift.
  - Captions: with the inversion, `S6 · #3 · CSF 12 %` (from `sliceResidual`), else today's `WM ±x %`. Info line: with the inversion, "Residual CSF (this slice) 12 % · alone 4 %" in place of the three "Cross-talk signal change" items.
  - Notes: with several slices and "IR": "Every slice has its own inversion, one TI before its read-out; inversions of later slices are played while earlier slices wait." With several slices and "DIR": "Two inversions (DIR) are off with more than one slice: that is not modelled yet."
  - Playback text for an inversion pulse names its slice.
  - `shared/seqdiagram.js`: the slice label also under inversion pulses that carry a slice.
  - `contrast/ui.js`: nothing if the link already goes through `fromContrast(p, timing)`; otherwise pass what it needs.
- [ ] Step 4: run `node tools/smoke.mjs kspace` and `contrast` in the background; all pass. Step 5: commit "K-space explorer: multi-slice FLAIR and STIR".

### Task 5: Documents and full check

- [ ] `docs/roadmap.md`: stage 2 built; the assistant entry's order corrected (explorer stage, DIR, Dixon / IDEAL, then the assistant). `CLAUDE.md`: add the heredoc/backslash gotcha.
- [ ] Run every unit test and `node tools/smoke.mjs` (background); report exact counts. Commit. Then the independent whole-branch review; offer the owner a preview. No merge, no push.
