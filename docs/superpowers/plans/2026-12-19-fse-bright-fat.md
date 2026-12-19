# Bright fat in fast spin echo (first-order J-coupling model): design and implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** draft for the owner's approval (2026-12-19). Nothing is built until the owner approves the five decisions below.

**Goal:** In the contrast simulator's echo-train sequences, fat gets brighter as the echo spacing gets shorter, as it does on a scanner. A student can see it by changing ETL or bandwidth, switch it off to compare, and read fat's apparent T2 for the current settings.

**Architecture:** A new DOM-free module `contrast/brightfat.js` holds one function: fat's apparent T2 as a function of echo spacing. `contrast/physics.js` applies it to the fat entry of the model's tissue table for the echo-train sequences, so the bars, SNR, images and echo-train blur all follow from the one changed number. `contrast/curves.js` applies it point by point along a sweep. `contrast/ui.js` adds a checkbox, a read-out and the explanation.

**Tech stack:** Static HTML, ES modules, Plotly, `node --test`, `tools/smoke.mjs`.

## Design

### What is modelled

Triglyceride protons are J-coupled. In a conventional spin echo the coupling dephases the fat signal by the echo time, which looks like a shorter T2. Closely spaced 180° pulses suppress that dephasing (and reduce the loss from diffusion through local field gradients), so fat decays more slowly in an echo train. The simulator already knows the echo spacing (`derivedTiming(...).espMs`), so the effect goes in as an apparent T2:

```
T2app(esp) = T2 / (1 − f · exp(−(esp / esp0)²))        f = 0.45,  esp0 = 45 ms
```

- `T2` is the simulator's table value for fat at the chosen field. It is treated as the long-echo-spacing (conventional spin echo) value.
- `esp` is the spacing between refocusing pulses. With ETL = 1 the model already sets `espMs = TE`, which is right for a single echo: no special case is needed, and a conventional spin echo at a long TE shows dark fat.
- Short spacing: `T2app → T2 / (1 − f)` (1.82 × T2). Long spacing: `T2app → T2`.

### Calibration (checked 2026-12-19)

Henkelman et al., J Magn Reson Imaging 1992;2:533–540 (doi:10.1002/jmri.1880020511), 1.5 T, pork fat, multi-echo with 20 ms pulse spacing against a single echo at the same TE:

| TE (ms) | Measured ratio | Model, f = 0.45, esp0 = 45 ms, T2 = 70 ms |
|---|---|---|
| 20 | about 1.0 | 1.00 |
| 80 | 1.6–1.7 | 1.49 |
| 160 | 1.9–2.4 | 2.33 |
| 240 | 2.2–3.5 | 3.55 |

- The ratio returns to about 1.0 for spacings above 100 ms in the paper; the model gives 1.01 at 100 ms.
- The model's apparent T2 at 20 ms spacing is 111 ms; the paper's multi-echo T2 of pork fat is 111–120 ms.
- Resulting apparent fat T2 at 3 T (table T2 60 ms): 106 ms at 9 ms spacing (200 Hz/px), 91 ms at 24 ms (50 Hz/px), 69 ms at 50 ms. At TE eff. 100 ms that is 2.1×, 1.8× and 1.2× the fat signal of the current build.
- The numbers above were read from a summary of the paper's text and figures, not from the PDF itself. Task 1 opens the paper and corrects the table and the two constants if they differ.

### Known limits (to state on the page and in the code comment)

1. **Mechanism.** Henkelman 1992 attributes at most 20–30 % of the enhancement to J-coupling and the rest to diffusion through susceptibility gradients; later density-matrix work (Stables et al., J Magn Reson 1999;140:305–314, doi:10.1006/jmre.1998.1655) finds J-coupling largely responsible. The model is an empirical fit to the size of the effect and does not separate the two. Page text says "mainly J-coupling; reduced diffusion losses also contribute".
2. **Field strength.** The fit is at 1.5 T. A conference abstract (Mulkern, Packard, Gambarota: field dependence of the bright fat effect) reports the short-versus-long-spacing difference as pronounced at 1.5 T, modest at 3 T and absent at 0.2 T, because the coupled groups change between weak and strong coupling. The plan applies the 1.5 T fit at every field (decision 1).
3. **Not modelled:** the oscillation of the echo amplitudes with spacing, the separate fat peaks, temperature, stimulated echoes, magnetization transfer.

### Decisions for the owner

| # | Decision | Plan's default | Alternative |
|---|---|---|---|
| 1 | Field strength | The 1.5 T fit at all nine fields, with a line in the page note saying so | Scale `f` by field (full at 1–1.5 T, smaller at 3 T and above, zero at 0.2 T and below). Rests on one conference abstract. |
| 2 | Control | A checkbox "Bright fat (echo-spacing effect)", on by default, shown for FSE, FLAIR, STIR and DIR | Always on, no checkbox |
| 3 | Table values | The fat T2 in `contrast/tables.js` stays and is taken as the long-spacing value | Lower the table values so that today's images are the short-spacing case |
| 4 | Sequences | FSE, FLAIR, STIR, DIR (the echo-train sequences). STIR's fat null is set by T1 and does not move. | FSE only |
| 5 | Scope | Contrast simulator only | Also the k-space explorer's images (a later plan) |

With the defaults, fat in the echo-train sequences is brighter than in today's build at every setting with a short echo spacing: this is the intended visible change.

## Global constraints

- Work only in `.worktrees/fse-bright-fat` (branch `fse-bright-fat`). No merge to `main`, no push of `main`, nothing under `data/brainweb/`.
- With the checkbox off, and with GRE, bSSFP, DWI, MPRAGE, EPI and Dixon whatever the checkbox, the simulator behaves exactly as today: every existing unit test and page check passes unchanged.
- `fseSignal`, `flairSignal` and `dirSignal` keep their signatures and their golden values (`contrast/golden.json`). The change is in which T2 they are given.
- `contrast/brightfat.js` imports nothing from `contrast/physics.js` (physics imports it).
- Pure functions with a test first. Text that changes width stays off slider rows.
- Unit tests: `node --test --test-concurrency=1 "**/*.test.js"` (539 pass before this work). Page checks: `node tools/smoke.mjs contrast` (run in the background). Edit regular expressions in `tools/smoke.mjs` with the editor.
- Do not save a new screenshot baseline (`--baseline`) until the owner has seen the preview.
- Commit after each task; messages end with the attribution trailer from the session's system reminder.

## Review focus

1. Every field in `FIELDS`, bandwidth 50 and 500 Hz/px, ETL 1 and 32, TE eff. 10 and 300 ms: apparent T2 is finite, at least the table T2 and at most table T2 / (1 − f). (Tasks 1, 2)
2. The signal curves against TE: each point uses the echo spacing that TE would give, so the fat curve is smooth where the effective echo index steps, or the step is understood and noted. (Task 2)
3. Fat saturation on: fat stays suppressed (5 %) and the read-out still makes sense. (Task 3)
4. FLAIR and STIR with several slices (`irShift`), and cross-talk: unchanged apart from fat's T2. (Task 2)
5. Leaving an echo-train sequence and returning: the checkbox keeps its state; other sequences show no bright-fat read-out. (Task 3)

---

### Task 1: the apparent T2 (`contrast/brightfat.js`)

**Files:** create `contrast/brightfat.js`, `contrast/brightfat.test.js`.

**Produces:**
- `BRIGHT_FAT_F = 0.45`, `BRIGHT_FAT_ESP0_MS = 45`, `BRIGHT_FAT_SEQUENCES = ["FSE", "FLAIR", "STIR", "DIR"]`.
- `fatT2Apparent(T2, espMs) → number` (the formula above; `espMs ≤ 0` or not finite returns `T2 / (1 − f)`).
- `brightFatRatio(T2, TE, espMs) → number`: multi-echo signal at spacing `espMs` over single-echo signal (spacing = TE) at the same TE, both by `fatT2Apparent`.
- A header comment with the mechanism, the sources and the three known limits.

- [ ] Step 0: open Henkelman 1992 (PDF) and confirm the calibration table and the pork-fat T2 values; adjust `f` and `esp0` if needed and record what was read. If the paper cannot be opened, keep the values and say so in the comment.
- [ ] Step 1: failing tests: at T2 = 70, spacing 20: ratio 1.00 at TE 20, within 1.4–1.8 at TE 80, 1.9–2.5 at TE 160; ratio within 0.98–1.05 at spacing 100, TE 200; `fatT2Apparent` decreases monotonically with spacing from 1 to 300 ms, equals T2 within 0.1 % at 300 ms and T2 / (1 − f) within 1 % at 1 ms; finite and within bounds for every fat T2 in `FIELD_STRENGTH_TISSUES` (focus 1).
- [ ] Steps 2–4: run `node --test contrast/brightfat.test.js` (fail), implement, run (pass). Step 5: commit "Bright fat: fat's apparent T2 against echo spacing".

### Task 2: the model and the curves

**Files:** `contrast/physics.js`, `contrast/physics.test.js`, `contrast/curves.js`, `contrast/curves.test.js`, `contrast/echotrain.js` (comment only).

**Consumes:** Task 1. **Produces:**
- `COMMON_DEFAULTS` gains `brightFat: true`. A missing `p.brightFat` counts as on.
- `modelTissues(p, timing) → tissues`: `tissuesAt(p.field)`, and for a bright-fat sequence with `p.brightFat !== false`, `Fat = { ...Fat, T2: fatT2Apparent(Fat.T2, timing.espMs), T2long: Fat.T2 }`.
- `computeModel` computes `derivedTiming` first and uses `modelTissues`; `model.tissues.Fat.T2` is then the apparent value, so `contrast/image.js` (T2 map of the labels) and `contrast/echotrain.js` (blur and detail per tissue) follow without edits. `model.brightFat = { on, T2long, T2app, gain }` with `gain` = fat signal with the effect over fat signal without it (null for other sequences).
- `optimalWindowLevel` is unchanged (it uses WM, GM and CSF only).
- `curves.js` `sweep`: for a bright-fat sequence, each point builds its own parameters, calls `derivedTiming` for that point and uses `modelTissues`, so a TE sweep shows the fat curve with the spacing each TE would have. `voxelCurve` and the Dixon curves are untouched.
- `echotrain.js`: its "Not modelled" comment drops J-coupling and points to `brightfat.js`.

- [ ] Step 1: failing tests: `computeModel(defaultParams("FSE", "3.0T"))` has `tissues.Fat.T2` = `fatT2Apparent(60, espMs)` and `brightFat.gain > 1`; with `brightFat: false` every number of the model equals today's (compare against the same call on `main`'s values already in the tests); WM, GM and CSF signals are identical on and off; GRE, bSSFP, DWI, MPRAGE, EPI and Dixon models are identical on and off and have `brightFat` null; FSE at ETL 1, TE 100: `T2app` within 2 % of the table T2 (conventional spin echo, dark fat); bandwidth 500 against 50 Hz/px at ETL 16, TE 100: fat signal is higher at 500; STIR default: residual fat signal changes by less than 0.01 on the 0–1 scale; FLAIR with `irShift` and with `crossTalk`: only fat differs between on and off (focus 4); `sweep("FSE", p, "TE", …)` fat curve is finite, positive and never above the PD-weighted limit (focus 2).
- [ ] Step 2: existing tests that pin fat's signal in an echo-train sequence: set `brightFat: false` in those tests' parameters with a one-line comment, so the old physics stays pinned. Do not edit `golden.json`.
- [ ] Steps 3–5: run (fail), implement, run `node --test --test-concurrency=1 "contrast/*.test.js"` (pass). Step 6: commit "Contrast model: fat's T2 follows the echo spacing in echo-train sequences".

### Task 3: the page

**Files:** `contrast/ui.js`, `contrast/index.html` (only if the note text lives there), `tools/smoke.mjs`.

- Checkbox `brightFat`, label "Bright fat (echo-spacing effect)", beside "Fat saturation", shown only for the bright-fat sequences. Its state is kept across sequence changes (add to `GEOMETRY_KEEP` or the equivalent).
- A chip beside "Echo-train blur WM": "Fat T2 here" with the value, e.g. "106 ms (60 ms at long spacing)"; hidden when the checkbox is off or the sequence has no echo train. The chip row is not a slider row.
- Hint (hover, focus, tap, via `shared/hint.js`) on the checkbox and the chip: "Fat's protons are coupled to their neighbours (J-coupling). In a single spin echo that coupling dephases fat by the echo time. Closely spaced 180° pulses suppress it, so fat decays more slowly and looks brighter. Shorten the echo spacing (higher bandwidth) to see more of it; set ETL to 1 for a conventional spin echo."
- The images note (near line 803): one sentence when the effect raises fat by 10 % or more: "Fat is ×1.8 brighter than a conventional spin echo at this TE would show, because the echo spacing is short." Plus the limits: "A first-order model fitted at 1.5 T; reduced diffusion losses also contribute; magnetization transfer is not modelled."
- Smoke steps for `contrast`: on FSE the chip is present and shows a number; unticking the checkbox hides the chip and lowers the fat bar; bandwidth 50 against 500 changes the chip's number; choosing GRE hides the checkbox and the chip (focus 5); fat saturation on keeps the fat bar at the suppressed level (focus 3).

- [ ] Step 1: add the smoke steps (they fail). Step 2: implement. Step 3: `node tools/smoke.mjs contrast` in the background until it passes; then the full unit tests. Step 4: commit "Contrast page: bright fat checkbox, read-out and explanation".
- [ ] Step 5: offer the owner a local preview (rule in `CLAUDE.md`). After the owner has seen it, and only then, `node tools/smoke.mjs --baseline` and commit the new reference screenshots.

### Task 4: records

**Files:** `README.md` (contrast page row), `docs/roadmap.md` (a dated line under the contrast simulator), `CLAUDE.md` (Layout: `brightfat.js` in the `contrast/` entry), this plan (tick the boxes, note what Step 0 of Task 1 found).

- [ ] Step 1: edit, run the full unit tests once more, commit "Bright fat: README, roadmap and project notes".
- [ ] Step 2: one independent review of the whole branch against the Review focus list; fix what it finds.
- [ ] Step 3: stop and report to the owner. Merging to `main` and pushing are the owner's call.

## After this plan (not part of it)

- The FSE explainer's "Try it" steps and its note on what the simulator does not model are updated to match (the article is drafted in a Claude Doc, not in this repo yet).
- Magnetization transfer as an optional, default-off effect: a separate plan.
- The same effect in the k-space explorer's images (decision 5).
