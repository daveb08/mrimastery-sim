# K-space Explorer Approved Pictures (Regression Testing Stage 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep a set of pictures of the k-space explorer that the owner has looked at and approved, and have a test say so whenever the page stops looking like them.

**Architecture:** One list of page states (an address plus a few control moves) in `tools/pictures.js`. `tools/smoke.mjs` gains a `--sheet` option that photographs every state and writes one HTML sheet. Approved pictures live in `tools/reference/kspace/` (committed). When a reference exists, the same option compares each new picture with it and the sheet shows old, new and difference side by side.

**Tech Stack:** `tools/smoke.mjs` (headless Chrome over CDP) and its existing `compare` function. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-25-regression-testing-design.md` (section "Stage 3: approved pictures, k-space explorer").

## For the owner: what to review

Four things are yours to accept or change before anything is built.

**1. The states (section "The pictures").** 22 of them. Say if a view that matters to you is missing, or if one is not worth keeping.

**2. What counts as "changed".** A pixel counts as different when any of its red, green or blue values differs by more than 24 out of 255 (the rule `tools/smoke.mjs` already uses). Proposed: **a picture is changed when even one pixel is different.** A trial on 2026-12-27 photographed four states twice each and the files came out identical byte for byte, so a strict rule should not give false alarms. Task 2 measures this properly (every state, five times); if any picture differs between repeats, that is reported to you before the rule is fixed.

**3. Whole page or panels.** Proposed: **the whole page at 1440 pixels wide**, so a label that moves anywhere is seen. Measured size: 150 to 290 KB per picture, so about 5 MB for the set, added to the repo's history each time the whole set is re-approved. The other way is one picture per panel (diagram, k-space, image, strip), which is smaller per file but four times as many files to look at.

**4. When the comparison runs.** Proposed: **not in the plain run** (which is already 11 to 12 minutes against the design's 8). It runs with `node tools/smoke.mjs kspace --sheet` and as part of `--full`, the run made before a push to `main`. It is skipped on GitHub, whose fonts differ.

**Also for you to know:**

- Once pushed, the reference pictures are public, like the rest of the repo. They show your simulator with the Colin27 phantom (its licence file is already in the repo) and, in one picture, the generated phantom. No picture uses BrainWeb, and Task 3 adds a guard that refuses to photograph a page showing it.
- Only you approve a reference. The command that saves references is run only on your word, after you have looked at the sheet.

## Global Constraints

- Tests and tools only. No file of the page changes (`kspace/*`, `shared/*`, `contrast/*`, `phantom/*`). A picture that looks wrong to the owner is a finding: it is reported, not fixed, unless the owner asks.
- No picture is saved as a reference without the owner's approval of the sheet in this session. The builder never runs `--approve` on its own judgment.
- Never photograph BrainWeb: a state whose page reports the BrainWeb phantom fails and writes no picture.
- The comparison never runs when the environment variable `CI` is set (GitHub Actions sets it).
- `node tools/smoke.mjs` (plain) is unchanged: same pages, same time.
- The picture run takes at most 3 minutes; the full run (`--full`) at most 20 minutes.
- A state is set with sliders and buttons, never with Play, so no picture depends on timing.
- The comparison is proven by breaking the page on purpose: the named change is made, the named pictures must be reported as changed, and `git checkout` restores the file.
- Repo files are CRLF. Edit `tools/smoke.mjs` with the editor, not a shell heredoc. Work on local branch `dixon-explorer` in `.worktrees/dixon-explorer`. No merge, no push. Commit messages end with the session's attribution trailer.

## Review Focus

- **A picture taken before the page has finished drawing.** Colin27 loads from a file and the strip's small k-spaces fill in after the main panels. Each picture is taken only after two successive captures, 300 ms apart, are identical.
- **A reference of a different size** (the page grew taller). It is reported as changed, with both sizes, not as an error.
- **A state added to or removed from the list.** A state with no reference is reported as "new, not approved" and fails the run; a reference with no state is reported as "left over".
- **The text-size and narrow-window states leaking into the next picture.** Every state starts with a fresh page load at 1440 pixels and normal text size.
- **A reference changed by hand or by a tool.** The sheet names the commit that last touched each reference, so the owner can see when it was approved.

---

## The pictures

`tools/pictures.js` exports `KSPACE_PICTURES`, 22 entries of `{ id, title, look, address, steps }`. `look` is one sentence on what the owner should check in that picture; it is printed under the picture on the sheet. `steps` use the step kinds of `tools/smoke.mjs` (`click`, `set`, and the new `do`).

| id | Address | Then | What to look at |
|---|---|---|---|
| `se-mid` | `?seq=SE` | TR 64, time slider 600 | cursor in the diagram, path and dot mid read-out, half-built image |
| `se-full` | `?seq=SE` | Fill all | finished image and full k-space |
| `gre-full` | `?seq=GRE` | Fill all | gradient-echo diagram, rewinder and spoiler |
| `fse-tr1` | `?seq=FSE` | TR 1, time slider 1000 | the echo train's path with its jumps at each 180° |
| `fse-full` | `?seq=FSE` | Fill all | finished image |
| `epi-mid` | `?seq=EPI` | time slider 700 | zigzag part drawn, blips in the diagram |
| `epi-full` | `?seq=EPI` | Fill all | whole zigzag, finished image |
| `epi-turns` | `?seq=EPI&matrix=32` | time slider 1000 | the turns, large enough to judge their shape (the fault of 2026-12-24) |
| `dixon-ip` | `?seq=DIXON` | Fill all | two k-spaces, in-phase image |
| `dixon-water` | `?seq=DIXON` | Fill all, Water | water image |
| `dixon-fat` | `?seq=DIXON` | Fill all, Fat | fat image |
| `dixon-b0` | `?seq=DIXON&b0=300` | Fill all, B0 map | B0 map and its scale |
| `slices-5` | `?seq=SE&slices=5` | Fill all | strip of five, small k-spaces, slice profiles |
| `passes-2` | `?seq=GRE&slices=8&conc=2&sel=1` | TR 64, time slider 500 | second pass shown, slices of the other pass marked |
| `flair-stack` | `?seq=FSE&inv=IR&slices=5` | Fill all | inversions in the diagram, strip |
| `ir-one` | `?seq=SE&inv=IR` | time slider 500 | one inversion before the excitation |
| `dir` | `?seq=FSE&inv=DIR` | Fill all | two inversions, image |
| `te-too-short` | `?seq=SE&te=1` | (as opened) | red message and what is drawn |
| `gradient-over` | `?seq=GRE&matrix=256&fov=120&bw=3000&gmax=20` | (as opened) | two red messages, gradient values under the labels |
| `zoom-echo` | `?seq=SE` | "Zoom to the centre echo", time slider 600 | zoomed diagram, labels outside the window not drawn |
| `text-large` | `?seq=DIXON&slices=2` | largest text size, Fill all | no label cut off, captions not overlapping |
| `generated` | `?seq=SE&phantom=generated` | Fill all | the generated phantom's image |

One further view is taken for `slices-5` only: the same state with the window 1100 pixels wide (`slices-5-narrow`), which makes 23 files from 22 states.

---

### Task 1: The list of pictures

**Files:**
- Create: `tools/pictures.js`
- Test: `tools/pictures.test.js`

**Interfaces:**
- Produces: `export const KSPACE_PICTURES: { id: string, title: string, look: string, address: string, steps: [kind, a, b?][], width?: number }[]`. `width` is given only by `slices-5-narrow` (1100).

- [ ] **Step 1: Write the failing test**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { KSPACE_PICTURES } from "./pictures.js";
import { initialState, toQuery } from "../kspace/settings.js";

test("the k-space pictures: 23 files from 22 states, ids unique and usable as file names, each with a title and what to look at", () => {
  assert.equal(KSPACE_PICTURES.length, 23);
  assert.equal(new Set(KSPACE_PICTURES.map((p) => p.id)).size, 23);
  assert.equal(new Set(KSPACE_PICTURES.map((p) => p.id.replace("-narrow", ""))).size, 22);
  for (const p of KSPACE_PICTURES) {
    assert.match(p.id, /^[a-z0-9-]+$/);
    assert.ok(p.title.length > 3 && p.look.length > 10, p.id);
    assert.ok(p.steps.every(([kind]) => ["click", "set", "do"].includes(kind)), `${p.id}: a step kind the picture run does not know`);
  }
});

test("no picture asks for BrainWeb, and every address is one the page accepts as written", () => {
  for (const p of KSPACE_PICTURES) {
    assert.ok(!p.address.includes("brainweb"), p.id);
    const asked = new URLSearchParams(p.address), kept = new URLSearchParams(toQuery(initialState(p.address)));
    for (const [k, v] of asked) if (k !== "phantom") assert.equal(kept.get(k), v, `${p.id}: ${k}`);
  }
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `node --test tools/pictures.test.js`
Expected: FAIL, cannot find module `./pictures.js`.

- [ ] **Step 3: Write `tools/pictures.js`** from the table above. Control ids: `fillAll`, `trJump`, `time`, `dix_water`, `dix_fat`, `dix_b0`. The view radio and the text size have no id, so they use `do` steps: `document.querySelector('input[name=view][value=echo]').click()` and `document.documentElement.style.setProperty("--ts", "1.3"); window.dispatchEvent(new Event("textsizechange"))`.

- [ ] **Step 4: Run it and see it pass**

Run: `node --test tools/pictures.test.js`
Expected: 2 tests pass.

- [ ] **Step 5: Commit**

```bash
git add tools/pictures.js tools/pictures.test.js
git commit -m "K-space pictures: the list of states to photograph"
```

### Task 2: Photograph the states and write the sheet

**Files:**
- Modify: `tools/smoke.mjs` (import `KSPACE_PICTURES`; the step kind `do`; the `--sheet` option; function `takePictures`)

**Interfaces:**
- Consumes: `KSPACE_PICTURES` (Task 1); `load`, `evaluate`, the step loop and `DESKTOP` inside `tools/smoke.mjs`.
- Produces: `node tools/smoke.mjs kspace --sheet` writes `qc-out/<stamp>/pictures/kspace/<id>.png` (23 files) and `qc-out/<stamp>/sheet-kspace.html`, prints the sheet's path, and skips the page's ordinary checks. `async function takePictures(cdp, base, pictures, dir): { id, file, width, height, problem? }[]`. New step kind `["do", javascript]`: evaluates the expression and waits 250 ms.

- [ ] **Step 1: Write `takePictures`**

For each picture: set the window to `width ?? 1440` by 900; load `kspace/` + `address`; run its steps; then capture the full page (as `shoot` does, height capped at 6000) repeatedly 300 ms apart until two captures in a row are identical, at most 20 tries; a picture that never settles gets `problem: "the page did not stop changing"`. Before capturing, read `document.getElementById("phantomSrc").value`: if it is `brainweb`, write no file and set `problem: "BrainWeb is showing: not photographed"`. Page errors while a state is open are problems, named with the picture's id.

- [ ] **Step 2: Write the sheet**

`sheet-kspace.html`: a heading with the date, the commit (`git rev-parse --short HEAD`) and whether the working tree has uncommitted changes; then for each picture its title, its address as a link to `http://localhost:8000/kspace/<address>`, the sentence `look`, and the picture at full size. Plain HTML, pictures referenced by relative path, no script needed to read it.

- [ ] **Step 3: Run it**

Run: `node tools/smoke.mjs kspace --sheet`
Expected: 23 pictures, no problem, in at most 3 minutes. Open three of the pictures with the Read tool and confirm each shows the state its row names (for example `dixon-water` shows the Water button pressed).

- [ ] **Step 4: Measure repeatability**

Run the command five times. With a scratch script (not committed), compare each picture's five files byte for byte, and for any that differ count the different pixels with the `compare` function's rule.
Expected: every picture identical in all five runs. If not, stop and report to the owner which pictures differ and by how many pixels, before Task 3 fixes the rule.

- [ ] **Step 5: Commit**

```bash
git add tools/smoke.mjs
git commit -m "K-space pictures: photograph every state and write one sheet to look at"
```

### Task 3: Compare with the reference

**Files:**
- Modify: `tools/smoke.mjs` (comparison inside `--sheet`; the `--approve` option; `--full` includes the pictures)
- Create: `tools/reference/kspace/README.md` (what the folder is, how a picture gets in, that only the owner approves)

**Interfaces:**
- Consumes: `takePictures` (Task 2); `compare(cdp, current, baseline, diffFile)`, which returns `{ pct, resized, png }` and needs one addition: `changed`, the number of different pixels.
- Produces: with `tools/reference/kspace/<id>.png` present and `CI` unset, `--sheet` gives each picture a verdict: `same`, `changed (N pixels)`, `changed (size W×H, was W×H)`, `new, not approved`; and lists references without a state as `left over`. Anything but `same` is a problem and the run exits 1. The sheet puts the changed pictures first, each as reference, new and difference side by side, then the rest. `node tools/smoke.mjs kspace --sheet --approve` copies this run's pictures over the references, deletes left-over ones, and prints what it replaced. `--full` runs the pictures after the pages.

- [ ] **Step 1: Write a test reference by hand**

Copy the pictures of the last Task 2 run into `tools/reference/kspace/` (not committed: this is for developing the comparison, and the folder is emptied again in Step 5).

- [ ] **Step 2: Implement the comparison and the sheet's three-across layout**

A picture is changed when `compare` counts one pixel or more (subject to the owner's answer to review point 2 and Task 2's measurement).

- [ ] **Step 3: Run it unbroken**

Run: `node tools/smoke.mjs kspace --sheet`
Expected: 23 `same`, exit 0.

- [ ] **Step 4: Prove it can fail**

Each change is made alone, the run must report the pictures named, then `git checkout` restores the file.

- In `shared/seqdiagram.js`, move the text under the Gss label 3 pixels to the right: every picture changed (all show the diagram).
- In `kspace/ui.js`, draw the dot on the k-space path 2 pixels larger: every picture with a dot changed; `te-too-short` and `gradient-over` too if they show one.
- In `contrast/dixon.js`, swap water and fat in the separation: `dixon-water` and `dixon-fat` changed, `dixon-ip` same.
- In `shared/ktraj.js`, `perRamp = 8` to `perRamp = 2`: `epi-turns` changed (the kind of fault found by hand on 2026-12-24).
- Delete one reference file: that picture is `new, not approved`. Add a file `tools/reference/kspace/old-state.png`: reported `left over`.
- Run with `CI=1` in the environment: no comparison, exit 0, and the output says the comparison was skipped.
- Temporarily add `phantom=brainweb` handling to one state's `do` step (`document.getElementById("phantomSrc").value = "brainweb"` without loading anything): that picture is refused with "BrainWeb is showing".

- [ ] **Step 5: Empty the test reference, write the README, commit**

Remove the pictures copied in Step 1, so the repo holds no unapproved reference.

```bash
git add tools/smoke.mjs tools/reference/kspace/README.md
git commit -m "K-space pictures: compare with the approved reference, old, new and difference side by side"
```

### Task 4: The owner's approval (the builder stops here)

- [ ] **Step 1:** Run `node tools/smoke.mjs kspace --sheet` and open the sheet in Chrome for the owner (the file path, on the local drive). Tell the owner: 23 pictures, each with a sentence on what to check; anything that looks wrong is to be named by its id.
- [ ] **Step 2:** Wait for the owner. Pictures the owner calls wrong are findings: list them, with the address, and leave them out of the reference until the owner decides (fix first, or approve as it is).
- [ ] **Step 3:** Only on the owner's word: `node tools/smoke.mjs kspace --sheet --approve`, then

```bash
git add tools/reference/kspace
git commit -m "K-space pictures: reference approved by the owner on <date>"
```

- [ ] **Step 4:** Run `node tools/smoke.mjs kspace --sheet` again. Expected: every approved picture `same`.

### Task 5: Documents, full run, report

**Files:**
- Modify: `CLAUDE.md` (Run / test: the two commands, and the rule that only the owner approves a reference), `docs/testing/kspace-features.md` (a section "Stage 3 pictures": the list, what each picture covers, which feature rows it adds to, what is not proven), `docs/superpowers/specs/2026-12-25-regression-testing-design.md` (status line), `.claude/skills/qc/SKILL.md` only if it lists the commands.

- [ ] **Step 1:** Write the documents.
- [ ] **Step 2:** `node --test --test-concurrency=1 "**/*.test.js"`. Expected: all pass.
- [ ] **Step 3:** `node tools/smoke.mjs` (plain). Expected: the same 8 pages, no pictures taken, 8/8.
- [ ] **Step 4:** `node tools/smoke.mjs --full`, or its parts one after another if the tool's time limit cuts it off (say so). Expected: every page, the sweep and the pictures pass, in at most 20 minutes in total.
- [ ] **Step 5:** Commit, and report to the owner: the pictures approved, any findings, the time of each run, what was not proven. Nothing is pushed.

## What the pictures will not prove

- That a picture was right when it was approved. The reference is only as good as the owner's look at the sheet; the sentence under each picture is there to help that look.
- Anything on another computer. Fonts differ, so the comparison runs on this computer only, and never on GitHub.
- States outside the 22. The sweep (stage 2) covers many settings with rules; the pictures cover few settings by eye.
- Playback. Every state is set with the sliders, so a fault that shows only while playing is left to the playback checks of 2026-12-26.
- Phone layout. The plain run already saves a phone screenshot of each page, but it is not compared with a reference.
