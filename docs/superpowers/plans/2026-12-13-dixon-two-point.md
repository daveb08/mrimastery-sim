# Two-point Dixon in the contrast simulator (Dixon stage 1): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The contrast simulator gains a "Dixon (2-point GRE)" sequence that shows in-phase, opposed-phase, water and fat images, a one-voxel fat-fraction plot, and the failure of the simple method where B0 is not uniform.

**Architecture:** A new DOM-free module `contrast/dixon.js` holds the fat frequency, echo-time rules, B0 map and the two-point combination. `contrast/physics.js` treats Dixon as a spoiled gradient echo at the in-phase TE, so bars, curves, SNR and window/level work unchanged. `contrast/image.js` gains a complex two-echo pipeline; `contrast/ui.js` draws it.

**Tech stack:** Static HTML, ES modules, Plotly, `node --test`, `tools/smoke.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-13-dixon-two-point-design.md` (approved by the owner 2026-12-13; execution: native, one independent reviewer at the end).

## Global constraints

- Work only in `.worktrees/dixon` (branch `dixon`). No merge to `main`, no push, nothing under `data/brainweb/`.
- With any other sequence chosen, the contrast simulator behaves exactly as today: every existing unit test and page check passes unchanged.
- The sequence's value in code is `"Dixon"`; its label on the page is "Dixon (2-point GRE)".
- Fat: one peak, 3.5 ppm below water; γ/2π = 42.577 MHz/T. Minimum first TE = 0.7 + 500 / BW ms; minimum echo spacing = 1000 / BW + 0.3 ms. Dixon bandwidth slider: 50–2000 Hz/px.
- `contrast/dixon.js` imports nothing from `contrast/physics.js` (physics imports it).
- Pure functions with a test first. Text that changes width stays off slider rows.
- Unit tests: `node --test --test-concurrency=1 "**/*.test.js"` (510 pass before this work). Page checks: `node tools/smoke.mjs contrast` (run in the background). Edit regular expressions in `tools/smoke.mjs` with the editor.
- Commit after each task; messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review focus

1. Field strengths at the ends of the list (0.064 T: period about 105 ms; 11.7 T: about 0.57 ms): echo times, sliders and plots stay finite and usable. (Tasks 1, 2, 4)
2. Leaving Dixon for another sequence with the bandwidth above 500 Hz/px: the bandwidth returns to what it was before, and no slider shows an out-of-range value. (Task 4)
3. Hand-set echo times that are not an opposed/in-phase pair, or are equal: images still render, no NaN, the error message appears where a limit is broken. (Tasks 1, 3)
4. Phase FOV smaller than the head (wrap-around): the B0 phase of the wrapped signal comes from where that tissue really is. (Task 3)
5. Dixon with several slices: timing, cross-talk and the TR strip work as for GRE and show no stray "TE too short" message from the shared builder. (Task 2)

---

### Task 1: Dixon numbers (`contrast/dixon.js`)

**Files:** create `contrast/dixon.js`, `contrast/dixon.test.js`.

**Produces:**
- `FAT_PPM = 3.5`, `GAMMA_MHZ_PER_T = 42.577`, `DIXON_TE_OVERHEAD_MS = 0.7`, `DIXON_GAP_MS = 0.3`, `DIXON_BW_RANGE = [50, 2000]`.
- `fieldTesla(field: "3.0T") → 3`; `fatShiftHz(field) → number` (positive: 447.06 at 3 T).
- `dixonLimits(BW) → { minTE, minSpacing }`.
- `dixonAutoTimes(field, BW) → { TEop, TEip }`: echoes sit at k × half-period (odd k opposed, even k in-phase); the first is the smallest k with time ≥ minTE, the second the next k of the other kind at least minSpacing later.
- `dixonDefaultBW(field) → number`: the lowest multiple of 10 in the range that makes k = 1 and k = 2 both feasible; the range maximum when none does; the range minimum when even that is more than enough.
- `dixonTiming({ field, BW, TR, TEop, TEip }) → { TE1, TE2, minTE, minSpacing, shiftHz, adjacent: boolean, messages: [{ level, text }] }` (errors: first TE below minTE; spacing below minSpacing; TR below TE2 + 500 / BW + 0.5).
- `combineTwoPoint(ip: {re, im}, op: {re, im}) → { ip, op, water, fat }` (Float32Array magnitudes): remove the in-phase image's phase from both, then water = |IP + OP| / 2, fat = |IP − OP| / 2; a pixel with |IP| = 0 gives water = fat = |OP| / 2.
- `leak(deltaHz, dTEms) → { water, fat }` = |cos(π δ ΔTE)|, |sin(π δ ΔTE)| (used by the page note and tests).

- [ ] Step 1: failing tests: 3 T shift 447.06 Hz (±0.01), 1.5 T 223.53; `dixonAutoTimes("3.0T", 1300)` → 1.118 and 2.237 ms (±0.001); at 200 Hz/px both limits hold and the pair is later and further apart; every field in `FIELDS` at BW 50, 200 and 2000 gives finite TEop ≠ TEip that satisfy both limits (review focus 1); `dixonDefaultBW("3.0T")` = 1230 and `"1.5T"` = 520, and the adjacent pair is feasible there but not at 10 Hz/px less; `dixonTiming` errors for each broken limit and none for the auto pair with TR 200; `combineTwoPoint` separates W = 0.7, F = 0.3 exactly, swaps them when OP carries an extra phase π, splits equally at π/2, handles equal echoes and zeros without NaN (review focus 3).
- [ ] Steps 2–4: run `node --test contrast/dixon.test.js` (fail), implement, run (pass). Step 5: commit "Dixon: fat frequency, echo-time rules and the two-point combination".

### Task 2: Dixon as a sequence in the model

**Files:** `contrast/physics.js`, `contrast/physics.test.js`, `contrast/protocol.js`, `contrast/protocol.test.js`, `contrast/curves.js`, `contrast/curves.test.js`.

**Consumes:** Task 1's functions. **Produces:**
- `SEQUENCES` gains `"Dixon"` (last). `SEQUENCE_LABELS = { Dixon: "Dixon (2-point GRE)" }` (others label as their value).
- `applyDixon(p) → p` (mutates and returns): when `p.seq === "Dixon"`: `fatSat = false`; if `p.dixAuto` set `TEop`, `TEip` from `dixonAutoTimes`; `TE = TEip`. No-op otherwise.
- `defaultParams("Dixon", field)`: TR 200, FA 40, `dixAuto: true`, `BW: dixonDefaultBW(field)`, `b0On: false`, `b0Hz: 150`, then `applyDixon`.
- `tissueSignal("Dixon", p, …)` = `greSignal` at `p.TE` without fat saturation. `calcScanTime` as GRE. `trRange("Dixon")` = 50–2000 step 10 (capped by the field's maximum). `sequenceControls("Dixon")` = flip angle 1–90.
- `derivedTiming("Dixon", p)`: `out.dixon = dixonTiming(p)`, its messages, `out.minTE`.
- `keyMetric("Dixon")` = `{ label: "Fat–water shift", value: "447 Hz" }`.
- `protocol.js`: mode "packed"; `builderName` → "GRE"; `builderParams` TE = max(TEop, TEip); cache key includes TEop and TEip.
- `curves.js`: `voxelCurve(p, fatFraction, n = 240) → { x, y, marks: [{ te, kind: "op" | "ip", y }] }`: |(1 − ff) · S_WM(TE) + ff · S_Fat(TE) · e^(−i 2π Δf TE)| over 0 … max(4 periods, 1.5 × later echo), with the spoiled-GRE magnitudes of WM and fat at the current TR and flip angle.

- [ ] Step 1: failing tests: `defaultParams("Dixon", "3.0T")` has BW 1230, TEop 1.118, TEip 2.237, TE = TEip; `computeModel` on it has no error messages and finite signals for every field in `FIELDS` (focus 1); `tissueSignal("Dixon")` equals `greSignal` at TEip and ignores `fatSat`; `applyDixon` leaves hand-set TEs alone when `dixAuto` is false and reports the spacing error through `computeModel(...).timing.messages`; `protocolTiming` for Dixon with 8 slices returns mode "packed", finite `maxSlices` and no message containing "TE too short" (focus 5); `voxelCurve` at ff 0 and 1 is monotonically decaying, at ff 0.5 its minimum near TEop is below 15 % of its value at TEip, and `marks` hold the two echoes with the curve's values.
- [ ] Steps 2–4: run (fail), implement, run `node --test --test-concurrency=1 "contrast/*.test.js"` (pass). Step 5: commit "Contrast model: Dixon as a two-echo spoiled gradient echo".

### Task 3: B0 map and the two-echo image

**Files:** `contrast/dixon.js` (+ test), `contrast/image.js`, `contrast/image.test.js`.

**Produces:**
- In `dixon.js`: `b0Shape(x, y, z) → number` in [−1, 1] with maximum exactly 1 (patient mm, the phantom's frame): smooth Gaussian blobs above the frontal and sphenoid sinuses and at both ear canals, plus a gentle linear ramp. The centres are chosen by inspecting both phantoms (check first that Colin27 and the generated phantom share a frame; if they do not, stop and rule).
- In `image.js`: `sampleB0(plane, position, { nx, ny, fovRead, fovPhase }) → Float32Array[]` (one array of `b0Shape` values per wrap shift, in the order `sampleSlice` uses); `planePoint` reused.
- `dixonEchoes(sampled, shape, luts: { op: Float32Array, ip: Float32Array }, { TEop, TEip, shiftHz, b0Hz, sigma, seed }) → { ip: {re, im}, op: {re, im} }`: per wrap shift and pixel, water sum + fat sum × e^(−i 2π Δf TE), times e^(−i 2π b0Hz · shape · TE); complex Gaussian noise of `sigma` on each echo (different seeds).
- `renderDixon(sampled, shape, model pair, p, { noiseSeed }) → { ip, op, water, fat, b0 }` (Float32Array each; `b0` in Hz, zero when `p.b0On` is false).

- [ ] Step 1: failing tests: `b0Shape` max 1 over a grid of the head, |gradient| below 0.05 per mm, value above the frontal sinus > 0.6 and at the head centre < 0.3; `sampleB0` returns one array per wrap shift and its values equal `b0Shape` at the pixel centres; with a synthetic `sampled` (pure water, pure fat, and a 70 / 30 pixel made of 10 layers) and no B0 or noise, `renderDixon` returns water and fat equal to the label signals within the T2* difference between the echoes; with a uniform shape of 1 and `b0Hz` = 1 / (2 ΔTE) the water pixel appears in `fat`, and at 1 / (4 ΔTE) equally in both; with `b0On` false the `b0` image is all zero; a wrapped pixel takes the B0 of its true position (focus 4); noise at `sigma` lowers nothing systematically (mean of water over a uniform region within 2 % at SNR 50) and water's standard deviation is below the in-phase image's.
- [ ] Steps 2–4: run (fail), implement, run `node --test --test-concurrency=1 "contrast/*.test.js"` (pass). Step 5: commit "Contrast images: two complex echoes, a B0 map and the two-point water and fat images".

### Task 4: The page

**Files:** `contrast/ui.js`, `contrast/index.html`, `contrast/contrast.css`, `contrast/psd.js` (+ test if one exists for the other sequences), `tools/smoke.mjs`.

- [ ] Step 1: page checks in the `contrast` entry, written before the page change: choose Dixon → the sequence menu reads "Dixon (2-point GRE)"; four selector buttons with thumbnails are visible and the B0 one is hidden; the echo-time values read 1.12 and 2.24 ms at 3 T and change when the field is set to 1.5 T; the "Fat–water" plot tab is selected and has a curve; the fat-saturation box and the explorer link are hidden; ticking "B0 non-uniformity" shows the B0 button; the mean of the fat image over the frontal brain rises when B0 is switched on at 300 Hz (read from a `data-` attribute the page writes for the check); choosing FSE again restores the bandwidth to at most 500, hides every Dixon control and shows the explorer link; no console errors.
- [ ] Step 2: implement:
  - Sequence menu labels from `SEQUENCE_LABELS`. `normalize` calls `applyDixon`. Entering Dixon saves the bandwidth and takes the Dixon default; leaving restores it (focus 2).
  - Contrast pane for Dixon: TR, flip angle, a "Set echo times automatically" box, "TE opposed-phase (ms)" and "TE in-phase (ms)" sliders (disabled and kept in step while automatic; range and step from the fat–water period), a note line giving the fat–water difference in Hz, the two limits at this bandwidth and, when the pair is not adjacent, that a higher bandwidth would bring the echoes closer; then "B0 non-uniformity" and "Peak off-resonance (Hz)" 0–600 step 10.
  - Signal pane: bandwidth to 2000 for Dixon; no fat saturation; the note says bars, curves and SNR use the in-phase echo.
  - Images tab: a row `#dixonBar` of buttons (In-phase, Opposed-phase, Water, Fat, B0 map), each with a small axial thumbnail; the chosen kind is drawn in all three planes. One window/level for the four images; the B0 map is drawn from −peak to +peak. A caption `#dixonNote` (spec item 6) with the offsets that split and swap for the current pair, from `leak`.
  - Plots: a fourth tab "Fat–water", shown and selected when Dixon is chosen, with the `voxelCurve` plot, dots on the two echoes and a "Fat fraction (%)" slider under it (default 30).
  - K-space tab: shows the in-phase echo; the note says so; `#kExplorer` hidden with "The k-space explorer does not play Dixon yet."
  - `psd.js`: a Dixon diagram from the GRE one with a second, reversed read-out lobe and echo, labelled with both TEs.
- [ ] Step 3: run `node tools/smoke.mjs contrast` in the background; pass. Step 4: commit "Contrast simulator: two-point Dixon".

### Task 5: Documents and full check

- [ ] `docs/roadmap.md`: stage 1 built. `README.md`: the contrast simulator's sequence list, if it has one. `CLAUDE.md`: `contrast/dixon.js` in the layout line.
- [ ] Run every unit test and `node tools/smoke.mjs` (background); report exact counts. Commit. Then the independent whole-branch review; offer the owner a preview. No merge, no push.
