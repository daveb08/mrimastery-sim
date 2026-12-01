# B1(t) Line and Fixed Brightness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the signed RF envelope B1(t) in µT on the Bloch signal plot, and draw the k-space explorer's image on the
finished image's brightness scale by default.

**Architecture:** Two independent small changes. Each adds one pure, tested function to a DOM-free module and a few lines
in the page's `ui.js`, plus one page check in `tools/smoke.mjs`.

**Tech Stack:** Static HTML, ES modules, Plotly 2.35.2, `node --test`, `tools/smoke.mjs` (headless Chrome).

**Spec:** `docs/superpowers/specs/2026-11-30-bloch-b1-line-design.md` and
`docs/superpowers/specs/2026-11-30-kspace-fixed-brightness-design.md`

## Global Constraints

- Work on branch `group2` in `.worktrees/group2`. Do not merge to `main` or push without the owner's say-so.
- Numbers live in DOM-free modules with a test written first; `ui.js` files only draw.
- A control whose text can change width must not share a slider's row.
- Run `node --test --test-concurrency=1 "**/*.test.js"` (465 tests pass before this work) and `node tools/smoke.mjs`.
- Do not re-save the smoke baseline until the owner has seen the preview.
- Commit messages end with the session's attribution trailer.

## Review Focus

- A pulse of flip angle 0 (B1 slider at 0): the B1 line is flat at zero and the axis range is still finite.
- Spoil events (no duration, one frame): the B1 line stays aligned with `sim.t`.
- The lab-frame toggle: the B1 line is unchanged.
- A slice in air (complete image all zero) with the box ticked: black panel, no NaN window.
- Partial Fourier and multi-slice: "complete" means every sample this scan acquires for the selected slice, and the
  window is refreshed when the slice selection changes.

---

### Task 1: B1(t) line on the Bloch signal plot

**Files:**
- Modify: `bloch/labframe.js` (beside `rfWave` and `rfAt`), `bloch/labframe.test.js`
- Modify: `bloch/ui.js` (`drawTraces`), `tools/smoke.mjs` (bloch page), `docs/roadmap.md` (mark the entry built)

**Interfaces:**
- Produces: `export function b1Trace(events, eventEnds, frameCount) -> Float64Array` of length `frameCount`: the signed
  envelope in µT at each frame (the value of the step that produced the frame), 0 at frame 0, in delays and at spoil
  frames. µT = `rfWave(ev)[j] / HZ_PER_MT_M_MM` (import the constant from `./bloch.js`). The RF phase is not applied.

- [ ] **Step 1: Write the failing tests** in `bloch/labframe.test.js`, running `runProgram` to get `eventEnds`:
  - rectangular 90°, 1 ms, then a 5 ms delay: every frame inside the pulse equals `b1ForFlip(90, 1, "rect")` to 1e-9;
    frame 0 and every delay frame are exactly 0; the result's length equals `frames.length`.
  - sinc 90°, 0.5 ms: the first and last pulse frames are negative, the middle frame is positive, and
    `sum(b1) * dt * 1e-3 * HZ_PER_MT_M_MM * 360` is 90 to 1e-6.
  - 90° then 180° of the same duration and shape: the peak of the second is twice the first.
  - events `[rf, {type:"spoil"}, delay]`: length still equals `frames.length` and the spoil frame is 0.
  - flip 0: every value is 0 (no NaN).
- [ ] **Step 2: Run** `node --test bloch/labframe.test.js`; expected: the new tests fail (`b1Trace` is not exported).
- [ ] **Step 3: Implement `b1Trace`** in `bloch/labframe.js`.
- [ ] **Step 4: Run** the same command; expected: all pass.
- [ ] **Step 5: Draw it** in `drawTraces` (`bloch/ui.js`): a trace named `B1 (µT)`, colour `COLORS.b1`, `yaxis: "y2"`,
  built from every frame from one before the pulse's first to one after its last and a single zero point elsewhere
  (do not use the decimated `pick`), and
  `yaxis2: { title: "B1 (µT)", overlaying: "y", side: "right", range: [-R, R], showgrid: false, zeroline: false }`
  with `R = 1.1 × max|b1|` (1 when that is 0). Widen the right margin for the axis. Same trace in both frames.
- [ ] **Step 6: Add the page check** to the bloch entry of `tools/smoke.mjs`: set the pulse shape to sinc, then expect
  a trace named `B1 (µT)` on `#traces` whose minimum is below 0 and maximum above 0, on axis `y2`.
- [ ] **Step 7: Run** `node tools/smoke.mjs bloch`; expected: pass. Look at the screenshot in `qc-out/`.
- [ ] **Step 8: Mark** the roadmap's "B1(t) on the Bloch signal plot" entry "built 2026-11-30" and **commit**.

### Task 2: Fixed brightness for the k-space explorer's image

**Files:**
- Modify: `contrast/kspace.js` (beside `autoWindowLevelObject`), `contrast/kspace.test.js`
- Modify: `kspace/index.html` (checkbox), `kspace/ui.js` (`drawRecon`), `tools/smoke.mjs` (kspace page), `CLAUDE.md`
  (remove "a fixed window and level for the reconstructed image" from the paused ideas)

**Interfaces:**
- Produces: `export function reconWindowLevel(partial, complete, fixed) -> {window, level}`: when `fixed` is true and
  `complete` is given, `autoWindowLevelObject(complete)`; otherwise `autoWindowLevelObject(partial)`.

- [ ] **Step 1: Write the failing tests** in `contrast/kspace.test.js`:
  - `reconWindowLevel(partial, complete, true)` deep-equals `autoWindowLevelObject(complete)` for a partial image that
    is `complete` scaled by 0.1;
  - with `false`, and with `true` but `complete` null, it deep-equals `autoWindowLevelObject(partial)`;
  - an all-zero `complete` with `true` returns finite numbers.
- [ ] **Step 2: Run** `node --test contrast/kspace.test.js`; expected: the new tests fail.
- [ ] **Step 3: Implement `reconWindowLevel`.**
- [ ] **Step 4: Run** the same command; expected: all pass.
- [ ] **Step 5: Add the checkbox** to `kspace/index.html` on its own line under the image canvas, inside that panel's
  `div`: `<label><input type="checkbox" id="fixedWl" checked> Keep brightness fixed (scale of the finished image)</label>`
  with a `title`: "Ticked: every frame uses the grey scale of the finished image, so you see the image build up on one
  scale; the first lines look dark because they hold little of the signal. Unticked: the grey scale is re-fitted to
  each frame, which exaggerates the change when the centre of k-space arrives." (The k-space page does not use
  `shared/hint.js`; the `title` is the hint.)
- [ ] **Step 6: Use it** in `kspace/ui.js`: `drawRecon` draws with
  `reconWindowLevel(rec, completeRecon(), $("fixedWl").checked)`. `completeRecon()` reconstructs once from a mask of
  every sample in `scan.shots` and caches the result on the `scan.K` object (a new `scan.K` is made whenever the scan
  or the selected slice changes, so the cache clears itself). An all-zero complete image keeps today's black panel
  (`imageRgba` already does this). A `change` listener on the box calls `drawRecon(true)`.
- [ ] **Step 7: Add the page check** to the kspace entry of `tools/smoke.mjs`: move the time slider so only the first
  lines are acquired; with the box ticked the mean of the image canvas's red channel is under half its value with the
  box unticked; at the end of the scan the two are equal.
- [ ] **Step 8: Run** `node --test --test-concurrency=1 "**/*.test.js"` and `node tools/smoke.mjs`; expected: all unit
  tests pass and 8/8 pages pass (a screenshot difference on the kspace and bloch pages is expected).
- [ ] **Step 9: Commit.** Offer the owner a local preview of both pages.
