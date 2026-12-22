# Play Through Every Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With several concatenations, let the visitor choose whether Play stops at the end of a pass (today) or carries on through every pass.

**Architecture:** A new setting `allPasses` (address key `passes=all`) and a small select beside Speed. At the end of a pass's last TR, playback calls the existing `selectSlice` on the first slice played in the next pass and keeps playing; that path already rebuilds the page for the new pass. One pure helper picks the slice.

**Tech Stack:** Static HTML, ES modules, `node --test`, `tools/smoke.mjs` (headless Chrome).

**Spec:** `docs/superpowers/specs/2026-12-22-play-through-passes-design.md`

## Global Constraints

- Default is "stop": with the option untouched, the page behaves exactly as before. With one concatenation the control is hidden and nothing changes.
- The option changes Play only. Fill all, Reset, the TR box and Previous/Next TR work within the pass shown. The clock counts TRs within the pass.
- Control text, exactly: label `At the end of a pass`, options `stop` and `continue to the next pass`.
- Address: `passes=all` when on; absent when off or when there is one slice.
- Repo files are CRLF; edit `tools/smoke.mjs` with the editor. Run unit tests with `--test-concurrency=1`.
- Work on local branch `dixon-explorer`; no merge, no push.

## Review Focus

- Changing a setting (TR, slices, concatenations) while playing through: playback must stop cleanly, no exception, option kept.
- Auto concatenations dropping to 1 (for example raising TR) with `passes=all` set: control hidden, Play stops at the end as with one pass.
- Clicking a slice in another pass while playing through: playback stops (as today), no jump back.
- Dixon with several concatenations: the boundary step works and both small k-spaces of finished passes show full.
- Pressing Play at the end of a pass that is not the last, with "continue": goes on to the next pass rather than replaying this one (ruling below).

---

### Task 1: The setting and the helper (no page change)

**Files:**
- Modify: `kspace/settings.js` (`KEYS`, `fromQuery`, `applies`, `toQuery`)
- Modify: `kspace/strip.js`
- Test: `kspace/settings.test.js`, `kspace/strip.test.js`

**Interfaces:**
- Produces: state key `allPasses` (`true` or absent); `nextPassSlice(slices, pass) -> number | null` exported from `kspace/strip.js`, where `slices` is `scan.xt.slices` (`[{ index, pass, acq }]`): the `index` of the slice with `pass === pass + 1` and the smallest `acq`, or `null` when there is no such pass. `nextPassSlice(slices, -1)` is therefore the first slice played in pass 1.

- [ ] **Step 1: Write the failing tests**

`kspace/settings.test.js`:

```js
test("playing through every pass is kept in the address only when on and with several slices", () => {
  assert.ok(toQuery({ seq: "SE", slices: 6, allPasses: true }).includes("passes=all"));
  assert.ok(!toQuery({ seq: "SE", slices: 6 }).includes("passes"));
  assert.ok(!toQuery({ seq: "SE", slices: 1, allPasses: true }).includes("passes"));
  assert.equal(fromQuery("slices=6&passes=all").allPasses, true);
  assert.equal(fromQuery("slices=6&passes=yes").allPasses, undefined);
});
```

`kspace/strip.test.js`:

```js
test("the first slice played in the next pass, or null after the last pass", () => {
  const slices = [0, 1, 2, 3, 4, 5].map((index) => ({ index, pass: index % 2, acq: [0, 0, 2, 2, 1, 1][index] }));
  assert.equal(nextPassSlice(slices, -1), 0);
  assert.equal(nextPassSlice(slices, 0), 1);
  assert.equal(nextPassSlice(slices, 1), null);
});
```

- [ ] **Step 2: Run them, see them fail**

Run: `node --test --test-concurrency=1 kspace/settings.test.js kspace/strip.test.js`
Expected: FAIL (`passes=all` missing; `nextPassSlice` is not exported).

- [ ] **Step 3: Implement**

`settings.js`: add `allPasses: "passes"` to `KEYS`; in `fromQuery`, `if (q.get(KEYS.allPasses) === "all") out.allPasses = true;`; in `applies`, `allPasses` joins the `multi` line; in `toQuery`, `if (key === "allPasses") { if (s.allPasses === true) q.set(name, "all"); continue; }`.
`strip.js`: `nextPassSlice` as in Interfaces.

- [ ] **Step 4: Run them, see them pass**

Run: same command. Expected: all pass.

- [ ] **Step 5: Commit** (`Play through passes: setting and helper`)

### Task 2: The control and the playback

**Files:**
- Modify: `kspace/index.html` (transport row, after the Speed label)
- Modify: `kspace/ui.js` (`selectSlice`, `advance`, Play click handler, where `passNote` is shown)
- Test: `tools/smoke.mjs` (kspace entry)

**Interfaces:**
- Consumes: `state.allPasses`, `nextPassSlice` from Task 1.
- Produces: `<label id="passEndWrap" hidden>At the end of a pass <select id="passEnd"><option value="stop">stop</option><option value="all">continue to the next pass</option></select></label>`; `selectSlice(j, keepPlaying = false)`.

- [ ] **Step 1: Write the failing page checks** (kspace entry, after the existing two-pass checks). Each returns `true` or a detail string.

1. `?seq=SE&slices=6&conc=2&sel=0&matrix=32`: `#passEndWrap` is visible and `#passEnd` value is `stop`. `?seq=SE&slices=6&conc=1&tr=3000`: `#passEndWrap` is not visible.
2. `?seq=SE&slices=6&conc=2&sel=0&matrix=32`, speed "10 TRs per second", click Play, wait 9000: `#passNote` starts with `Pass 1 of 2`, slice 2's caption (`figure[data-j="1"]`) contains `not started`, Play button is not in the playing state (clock unchanged over 300 ms).
3. Same address, set `#passEnd` to `all` (dispatch `change`), click Play, wait 12000: `#passNote` starts with `Pass 2 of 2`; `location.search` contains `passes=all` and `sel=1`; every `#strip canvas.ktile` has `dataset.samples === "1024"`; the clock is unchanged over 300 ms.
4. Continuing from 3, click Play, wait 400, click Play: `#passNote` starts with `Pass 1 of 2` (restart from pass 1).
5. `?seq=SE&slices=6&conc=2&sel=0&matrix=32&passes=all`: `#passEnd` value is `all`. Click Fill all, then Play, wait 400, click Play: `#passNote` starts with `Pass 2 of 2`.
6. `?seq=DIXON&slices=6&conc=2&sel=0&matrix=32&passes=all`, speed "10 TRs per second", Play, wait 12000: `#passNote` starts with `Pass 2 of 2`, all 12 `canvas.ktile` have equal, non-zero `dataset.samples`.
7. `?seq=SE&slices=6&conc=2&sel=0&matrix=32&passes=all`, speed "10 TRs per second", Play, wait 1000, set `k_TR` to its maximum (dispatch `input` and `change`), wait 1500: no visible alert caused by an exception (the runner fails on JS errors), `#passEnd` value still `all` when `#passEndWrap` is visible.

- [ ] **Step 2: Run, see them fail**

Run: `node tools/smoke.mjs kspace`
Expected: FAIL on check 1 (`passEndWrap` missing).

- [ ] **Step 3: Implement**

- `index.html`: the label above, styled like the Speed label.
- `ui.js`:
  - show `passEndWrap` only when `scan.C > 1` (beside the `passNote` lines); set `passEnd.value` from `state.allPasses`; on `change`, set or delete `state.allPasses` and `history.replaceState` with `toQuery(state)`.
  - `selectSlice(j, keepPlaying = false)`: skip `stop()` when `keepPlaying`; after the rebuild set `play.lastT = 0`.
  - `advance`: at the end of the last TR, `const next = state.allPasses && scan.C > 1 ? nextPassSlice(scan.xt.slices, scan.pass) : null;` if `next !== null`, `selectSlice(next, true)`; otherwise stop as now.
  - Play click at the very end: with `state.allPasses && scan.C > 1`, select `nextPassSlice(scan.xt.slices, scan.pass) ?? nextPassSlice(scan.xt.slices, -1)` (next pass, or pass 1 after the last) and play; otherwise restart this pass as now.

Ruling: Play at the end of a pass that is not the last, with "continue", goes on to the next pass (the spec names only the last pass).

- [ ] **Step 4: Run, see them pass**

Run: `node tools/smoke.mjs kspace`
Expected: `1/1 pages passed`.

- [ ] **Step 5: Commit** (`k-space explorer: option to play through every pass`)

### Task 3: Words and the full run

**Files:**
- Modify: `kspace/ui.js` (pass-order note), `tools/smoke.mjs` (its exact-text check), `README.md`, `docs/roadmap.md`, `CLAUDE.md`

- [ ] **Step 1:** Pass-order note second sentence becomes, with "stop": `This page plays one pass at a time: pass N, which holds the selected slice. Click a slice in another pass to play that pass, or choose "continue to the next pass" beside Play.` With "continue": `This page is showing pass N; Play carries on through the remaining passes.` Update the exact-text page check first and see it fail, then change the text.
- [ ] **Step 2:** README kspace row, roadmap line (built on `dixon-explorer`, not merged), CLAUDE.md k-space gotcha: playing through passes reuses `selectSlice`.
- [ ] **Step 3:** Run `node --test --test-concurrency=1 "**/*.test.js"` and `node tools/smoke.mjs`. Expected: every unit test passes; 8/8 pages pass.
- [ ] **Step 4: Commit** (`Play through passes: wording and docs`)
