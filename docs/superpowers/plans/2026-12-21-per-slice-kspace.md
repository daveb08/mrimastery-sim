# Per-slice k-spaces in the explorer's strip: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each slice in the k-space explorer's strip gets its own small live k-space (two for Dixon), so the path, dot and filling rows always appear in the k-space of the slice that is playing.

**Architecture:** Three pure helpers in `kspace/strip.js` decide which slices get a k-space, which slice is playing at time t, and each slice's part of the TR. `kspace/ui.js` makes the full-matrix k-space of any slice (not only the selected one), reuses `drawKspace` for the small canvases, and restricts the large panels' path and dot to the selected slice's part of the TR.

**Tech Stack:** Static HTML, ES modules, canvas 2D; `node --test`; `tools/smoke.mjs` (headless Chrome).

**Spec:** `docs/superpowers/specs/2026-12-21-per-slice-kspace-design.md`

## Global Constraints

- Branch `dixon-explorer`, worktree `.worktrees/dixon-explorer`. No merge to `main`, no push.
- Physics and decisions go in DOM-free modules with a test first; `ui.js` only draws.
- At most 12 small k-space diagrams: 12 slices, or 6 for Dixon (two each).
- One slice: no change anywhere (strip hidden, large panel as today).
- Small k-spaces are 112 px wide (the thumbnails' width) and show the full matrix.
- Unit tests: `node --test --test-concurrency=1 "**/*.test.js"`. Page checks: `node tools/smoke.mjs kspace` (about 3 minutes; write output to a file and read its head).
- In `tools/smoke.mjs` `expect` strings, backslashes are doubled; edit that file with the editor, not a shell heredoc.
- Many files are CRLF; keep each file's line endings.
- No test-only code in the page. Checks read the DOM: `figure.now`, `canvas.dataset.dot`, canvas pixels, `#status` text.

## Review Focus

1. **Echo trains (FSE, EPI) with several slices:** several rows per TR and refocusing jumps. Each small k-space must fill only its own slice's rows, and the dashed jump lines must not connect one slice's path to the next. Check in Task 3 (FSE, 3 slices).
2. **One inversion per slice (FLAIR or STIR with several slices):** another slice's inversion pulse falls inside a slice's part of the TR. "Playing" is decided by excitations only (`role === "excite"`), never by inversions. Unit test in Task 1; page check in Task 3.
3. **Several concatenations:** a TR holds only one pass's slices. Slices of other passes show a full (pass done) or empty (not started) small k-space, never a dot. Check in Task 3.
4. **Window at the ends of the stack:** selected slice 1 or N with more slices than the cap; the window stays inside the stack and always holds the selected slice. Unit test in Task 1.
5. **Matrix 256 with 12 slices:** playback must stay smooth. Only the playing slice's canvases are redrawn every frame; the rest are queued. Timed check in Task 3.

---

### Task 1: Pure helpers (window, playing slice, slice span)

**Files:**
- Modify: `kspace/strip.js`
- Test: `kspace/strip.test.js`

**Interfaces:**
- Produces:
  - `kspaceWindow(N, sel, cap) -> [lo, hi)`: 0-based slice indices that get a small k-space. `N <= cap` gives `[0, N]`. Otherwise `cap` consecutive slices centred on `sel` (`lo = sel - floor(cap / 2)`), shifted to stay inside `0..N`.
  - `excitesOf(events) -> [{ t, slice }]`: the excitations (`kind === "rf" && role === "excite" && slice !== undefined`) sorted by `center`, as `{ t: center, slice }`.
  - `playingSlice(excites, t) -> slice | undefined`: slice of the last excitation with `t >= its t`; before the first one, the first one's slice; `undefined` for an empty list.
  - `sliceSpan(excites, j) -> [from, to) | null`: from slice j's excitation to the next excitation (`Infinity` after the last); the first slice's span starts at `-Infinity`; `null` when j is not in the list.

- [ ] **Step 1: Write the failing tests** in `kspace/strip.test.js`:

```js
test("kspaceWindow: every slice below the cap, else a window around the selected slice kept inside the stack", () => {
  assert.deepEqual(kspaceWindow(5, 2, 12), [0, 5]);
  assert.deepEqual(kspaceWindow(12, 11, 12), [0, 12]);
  assert.deepEqual(kspaceWindow(32, 16, 12), [10, 22]);
  assert.deepEqual(kspaceWindow(32, 0, 12), [0, 12]);
  assert.deepEqual(kspaceWindow(32, 31, 12), [20, 32]);
  assert.deepEqual(kspaceWindow(8, 7, 6), [2, 8]);
  for (let sel = 0; sel < 32; sel++) { const [lo, hi] = kspaceWindow(32, sel, 6); assert.ok(hi - lo === 6 && lo <= sel && sel < hi && lo >= 0 && hi <= 32); }
});

test("playingSlice and sliceSpan follow the excitations, not other pulses", () => {
  const events = [
    { kind: "rf", role: "invert", center: 1, slice: 2 },
    { kind: "rf", role: "excite", center: 10, slice: 0 },
    { kind: "rf", role: "invert", center: 12, slice: 1 }, // another slice's inversion inside slice 0's span
    { kind: "rf", role: "excite", center: 30, slice: 2 },
    { kind: "rf", role: "excite", center: 20, slice: 1 },
    { kind: "grad", start: 0 },
  ];
  const ex = excitesOf(events);
  assert.deepEqual(ex, [{ t: 10, slice: 0 }, { t: 20, slice: 1 }, { t: 30, slice: 2 }]);
  assert.equal(playingSlice(ex, 0), 0);   // before the first excitation: the first slice
  assert.equal(playingSlice(ex, 12), 0);
  assert.equal(playingSlice(ex, 20), 1);
  assert.equal(playingSlice(ex, 999), 2);
  assert.equal(playingSlice([], 5), undefined);
  assert.deepEqual(sliceSpan(ex, 0), [-Infinity, 20]);
  assert.deepEqual(sliceSpan(ex, 1), [20, 30]);
  assert.deepEqual(sliceSpan(ex, 2), [30, Infinity]);
  assert.equal(sliceSpan(ex, 7), null);
});
```

- [ ] **Step 2: Run** `node --test kspace/strip.test.js`. Expected: FAIL (the three names are not exported).
- [ ] **Step 3: Implement** the four functions in `kspace/strip.js`.
- [ ] **Step 4: Run** `node --test kspace/strip.test.js`. Expected: all pass.
- [ ] **Step 5: Check the slice index convention.** Add to `kspace/scan.test.js` a test that for a 4-slice GRE with 2 concatenations, `excitesOf(buildShots("GRE", P, 1).full(0).seq.events).map((e) => e.slice)` holds exactly the full-stack indices of pass 2 (`[1, 3]` in some order), the same numbers as `full(0).samples[*].slice`. Expected: PASS. If it fails, the excitations carry a pass-local index: rule on the fix (map through `first.info.slices`), ledger it, and make this test pass.
- [ ] **Step 6: Commit** `K-space explorer: helpers for the per-slice k-spaces (window, playing slice, slice span)`.

### Task 2: The large panels show the path and dot only while the selected slice plays

**Files:**
- Modify: `kspace/ui.js` (`drawKspace`, `drawKspaces`)
- Modify: `tools/smoke.mjs` (kspace entry)

**Interfaces:**
- Consumes: `excitesOf`, `sliceSpan` (Task 1).
- Produces:
  - `sliceMine(shot, j) -> (t) => boolean`: true inside slice j's span of this TR; always true when the TR has no slice-tagged excitation (one slice); always false when j is not played in this TR.
  - `echoSplit(shot) -> (t) => boolean`: the existing `second(t)` logic of `drawKspaces`, moved out unchanged (Dixon: t is in a second-echo part of the path).
  - `drawKspace(cv, K, m, mine, small = false)` sets `cv.dataset.dot = "1"` when it draws the dot and removes the attribute when it does not.

- [ ] **Step 1: Write the failing page checks** after the existing "Dixon, 2 slices, end of the TR" check (URL `?seq=DIXON&slices=2&sel=1`, time 999 is still set):
  - "slice 2 of 2 shown, end of the TR (slice 2 played last): the dot is drawn": `document.getElementById("kCanvas2").dataset.dot === "1"`.
  - then `["url", "?seq=DIXON&slices=2&sel=0"], ["wait", 1500], ["set", "time", 999], ["wait", 300]` and "slice 1 of 2 shown, end of the TR: neither large k-space has a dot, and the second one still shows slice 1's path down the left edge": both canvases have `dataset.dot === undefined`, and the `blue("kCanvas2")` count (same helper as the existing check) is `> 0`.
- [ ] **Step 2: Run** `node tools/smoke.mjs kspace`. Expected: FAIL on the first new check (`dataset.dot` is never set).
- [ ] **Step 3: Implement.** In `drawKspaces`, the large panels' `mine` becomes `sliceMine(shot, state.sel)` combined with the echo split (non-Dixon: `sliceMine` alone). In `drawKspace`, break the path (start a new sub-path, no dashed jump line) wherever `mine` turns from false to true, as it already does.
- [ ] **Step 4: Run** `node tools/smoke.mjs kspace`. Expected: `kspace pass`. An existing check that expected a path during another slice's part of the TR is a plan conflict: rule against the spec ("the large panels draw the path and dot only while the selected slice is playing") and ledger it.
- [ ] **Step 5: Commit** `K-space explorer, several slices: the large k-space shows the path and dot only while its own slice plays`.

### Task 3: Small live k-spaces in the strip

**Files:**
- Modify: `kspace/ui.js` (`phantomKspace`, `dixonKspaces`, `mask`, `buildStrip`, `markStrip`, `refreshStrip`, `renderThumb`, `renderFrame`; new `drawTiles`, `renderTile`)
- Modify: `kspace/index.html` (strip CSS, caption sentence)
- Modify: `tools/smoke.mjs`

**Interfaces:**
- Consumes: `kspaceWindow`, `excitesOf`, `playingSlice` (Task 1); `sliceMine`, `echoSplit`, `drawKspace(..., small)` (Task 2).
- Produces:
  - `phantomKspace(P, seq, j = state.sel)` and `dixonKspaces(P, j = state.sel)`: slice j's full-matrix k-space(s). `kCache` keeps up to 40 entries (was 6) so a full window survives.
  - `mask(echo = 0, j = state.sel)`: slice j's samples so far. A slice in an earlier pass: all ones; in a later pass: all zeros.
  - DOM: each `#strip figure` holds `<canvas class="thumb">` (the image, as today), then for slices in the window `<canvas class="ktile" data-echo="0">` (and `data-echo="1"` for Dixon), 224 x 224 internal pixels, then the `figcaption`. The figure of the slice that is playing has class `now`.
  - `K_DIAGRAM_CAP = 12`; the cap in slices is `K_DIAGRAM_CAP / (scan.KE ? 2 : 1)`.

**Behaviour to build:**
- `buildStrip` creates the canvases for the window `kspaceWindow(N, state.sel, cap)`. `selectSlice` rebuilds the strip's k-space canvases when the window changes (image thumbnails are kept).
- `renderThumb` uses `canvas.thumb` explicitly.
- `renderTile(j)` draws slice j's canvases with `drawKspace(cv, K, mask(e, j), mine, true)`. `small` leaves out the axis text and draws a 4 px dot; everything else is the large panel's drawing, so the colour map and path rules are identical.
- `drawTiles(force)`, called from `renderFrame`: every frame, redraw the playing slice's canvases and those of the slice that was playing in the previous frame (to remove its dot), and move class `now`. When `force` is true or `play.shot` changed, queue every window slice through the existing `pump` (budget 40 ms per frame), selected slice first.
- CSS in `kspace/index.html`: `#strip canvas.ktile { margin-top: 4px; image-rendering: auto; }`, `#strip figure.now canvas { outline-color: #e8c468; }` (gold; the selection outline stays `#7fd8ff` and wins on the selected slice's image thumbnail only: `#strip figure.sel canvas.thumb { outline-color: #7fd8ff; }`).
- Caption, added to the strip's caption paragraph as a span `#stripKNote`, exact copy:
  - always: `The small k-space under each image is that slice's own: it fills, and shows the path and the dot, only while that slice is being played (gold outline).`
  - appended when N is above the cap: ` Only the ${cap} slices nearest the selected one have a k-space.`
  - Dixon uses `The two small k-spaces under each image are that slice's own (echo 1 above echo 2): they fill, and show the path and the dot, only while that slice is being played (gold outline).`

- [ ] **Step 1: Update the three existing checks** that count `#strip canvas` (5 slices, 3 slices, and the Dixon 8-slice check) to count `#strip canvas.thumb`.
- [ ] **Step 2: Write the failing page checks** (each sets the time slider, then confirms from `#status` or `figure.now` that the intended slice is playing before asserting):
  1. `?seq=GRE&slices=5`: 5 `canvas.thumb`, 5 `canvas.ktile`; no `#stripKNote` text about "nearest".
  2. `?seq=GRE&slices=32&sel=15`: 32 `canvas.thumb`, exactly 12 `canvas.ktile`, all inside figures `data-j` 9 to 20; the note says "Only the 12 slices nearest". Click `figure[data-j="31"]`: the 12 are now in figures 20 to 31.
  3. `?seq=DIXON&slices=8&sel=5`: exactly 12 `canvas.ktile` in 6 figures (`data-j` 2 to 7), each with echo 0 and echo 1.
  4. `?seq=GRE&slices=3&sel=0`, time 999 (the last slice played is not slice 1): exactly one `figure.now`, it is not `data-j="0"`; exactly one `canvas.ktile` has `dataset.dot === "1"` and it is inside `figure.now`; `#kCanvas` has no `dataset.dot`.
  5. Same URL after `Fill all`: every `canvas.ktile` has lit pixels (more than 2 % of pixels brighter than 40), using the `lit` helper pattern already in the file.
  6. Same URL, first TR, time 999: slice 1's small k-space has lit pixels in exactly one row band and the large `#kCanvas` shows the same (both more than 0, both less than 5 % lit).
  7. Review focus 1: `?seq=FSE&slices=3&sel=1`, `Fill all`: all three small k-spaces lit; then `Reset`, time 999: exactly one dot among the small k-spaces.
  8. Review focus 2: a several-slice FLAIR URL (take the query from the existing multi-slice IR check in this file), time 500: exactly one `figure.now` and its `data-j` equals the slice named in `#status` when the status names one; no exception.
  9. Review focus 3: `?seq=GRE&slices=4&conc=2&sel=0` (take the exact concatenation query key from the existing concatenation check), `Fill all`: the small k-spaces of `figure.other` slices have no lit pixels and no dot; select a pass-2 slice: pass-1 slices' small k-spaces are fully lit.
  10. Review focus 5: `?seq=GRE&slices=12&matrix=256`, after `Fill all` and a wait, time a single `input` event on `#time` (value 500) with `performance.now()` around the dispatch: under 500 ms (the same budget as the existing slider check).
- [ ] **Step 3: Run** `node tools/smoke.mjs kspace`. Expected: FAIL at check 1 (no `canvas.ktile`).
- [ ] **Step 4: Implement** the behaviour above.
- [ ] **Step 5: Run** `node tools/smoke.mjs kspace`. Expected: `kspace pass`.
- [ ] **Step 6: Look at it.** Take screenshots with the smoke run's own output (`qc-out/<run>/`) for GRE 5 slices and Dixon 8 slices and read them: tiles aligned, nothing overlapping the caption, the phone-width rule (`@media` block in `kspace/index.html`) still wraps the strip.
- [ ] **Step 7: Run** `node --test --test-concurrency=1 "**/*.test.js"`. Expected: every test passes.
- [ ] **Step 8: Commit** `K-space explorer: a small live k-space for each slice in the strip (two for Dixon), at most 12`.

### Task 4: Documents and the full check

**Files:**
- Modify: `README.md` (kspace row: per-slice k-spaces in the strip), `docs/roadmap.md` (note under the explorer: built on branch `dixon-explorer`, not merged), `CLAUDE.md` (one gotcha line: "k-space explorer: 'playing' is decided by excitations (`excitesOf`); the small strip k-spaces reuse `drawKspace`")

- [ ] **Step 1: Edit the three documents.**
- [ ] **Step 2: Run** `node --test --test-concurrency=1 "**/*.test.js"` and `node tools/smoke.mjs`. Expected: every unit test passes; `8/8 pages passed`.
- [ ] **Step 3: Commit** `Docs: per-slice k-spaces in the explorer's strip`.
