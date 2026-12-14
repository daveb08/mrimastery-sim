# Two-point Dixon in the k-space explorer: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The k-space explorer plays two-point Dixon to scale (two echoes per TR, two k-spaces, four images, B0 map), and
the contrast page takes its Dixon echo times from the same builder.

**Architecture:** A new to-scale builder `dixonEcho` in `shared/sequence.js` reports the earliest first echo and the
smallest echo spacing. `contrast/dixon.js` picks the echo pair from those limits for both pages. The explorer tags each
k-space sample with its echo, keeps one k-space and one fill mask per echo, rebuilds each echo as a complex image and
combines them with the existing `combineTwoPoint`.

**Tech stack:** static ES modules, `node --test`, `tools/smoke.mjs` (headless Chrome). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-13-dixon-explorer-design.md`

## Global constraints

- Units: ms, Hz, mT/m, mm. Numbers live in DOM-free modules with a test beside them; UI files only draw.
- SE, GRE, FSE and EPI in the explorer, and every contrast-page sequence other than Dixon, behave exactly as today.
- `shared/seqdiagram.js` changes are opt-in.
- Dixon excitation pulse: 1 ms (`DIXON_RF_MS`), whatever `P.rfExcite` says. Gradient limits unchanged.
- The explorer is 3 T only: its Dixon timing uses field "3.0T".
- Tests: `node --test --test-concurrency=1 "**/*.test.js"`; page checks: `node tools/smoke.mjs`. Edit `tools/smoke.mjs`
  with the editor (doubled backslashes).
- Work on branch `dixon-explorer` in `.worktrees/dixon-explorer`. No merge, no push.

## Review focus

1. Hand-set echo times in either order, and equal times: both pages name each echo by kind and never produce NaN.
2. Gradient limits lowered in the explorer (20 mT/m, slew 70): the automatic pair moves later; no negative gaps or
   overlapping gradients in the built sequence.
3. A slice thinner than about 2.4 mm: the slice-select error shows on both pages and nothing crashes.
4. Several slices with two or more concatenations, selecting a slice in another pass: both k-spaces and the strip follow.
5. The contrast page at fields other than 3 T and at the ends of the bandwidth range: automatic times stay inside the
   echo-time sliders' range, and the default-bandwidth search never returns a bandwidth with a gradient error when a
   clean one exists.

---

### Task 1: the two-echo builder

**Files:** modify `shared/sequence.js`, `shared/sequence.test.js`, `shared/ktraj.js` (+ test) if samples drop `echo`.

**Interfaces (produces):**
- `export const DIXON_RF_MS = 1`
- `export function dixonEcho(P0, row)` → `{ events, te, tr, errors, info }` as `gradientEcho`, with `P.TE` the first echo
  and `P.TE2` the second. Two `adc` events on `row`: `{ dir: 1, echo: 0 }` at `TE`, `{ dir: -1, echo: 1 }` at `TE2`;
  two "readout" lobes of opposite sign. `info` adds `minTE`, `minSpacing` (= flat + 2 × rise), `echoes: [TE, TE2]`.
  Errors: GRE's, plus `Echoes too close: the minimum echo spacing is X ms` (then `TE2 = TE + minSpacing`).
- `BUILDERS.DIXON` (multi-slice wrapper, no inversion) and `sliceTiming({ seq: "DIXON" })`.
- `adcSamples` results carry `echo` (0 when the event has none).

- [ ] Tests first (fail): at nx 256, FOV 280, bw 1230, slice 5: `minTE` 1.80 ± 0.01, `minSpacing` 1.17 ± 0.01; both
  echoes' k = 0 at `TE` and `TE2` after the excitation centre (via `prepare(seq).kAt`); second ADC's samples run from
  +kx to −kx on the same row; `TE2` too close gives the error and is moved; `rfExcite: 2` passed in is ignored; 4 slices
  give 8 ADC events with slice and echo tags; the excitation flip is `P.flip`.
- [ ] Implement, tests pass, commit.

### Task 2: one timing rule, and the contrast page on it

**Files:** modify `contrast/dixon.js`, `contrast/dixon.test.js`, `contrast/physics.js` (+ test), `contrast/protocol.js`
(+ test), `contrast/ui.js`, `tools/smoke.mjs`.

**Interfaces (produces):** `g` below is a bandwidth in Hz/px or an object `{ BW, freqMatrix, phaseMatrix, fovRead,
fovPhase, sliceMm, limits }` (missing fields: 256, 256, 280, 280, 5, `DEFAULT_LIMITS`); a contrast `p` is such an object.
- `dixonLimits(g)` → `{ minTE, minSpacing, errors }` (errors: the builder's gradient-limit messages only)
- `dixonAutoTimes(field, g)` → `{ TEop, TEip }`
- `dixonBest(field, g)` → `{ BW, k1, k2 }`: over the 10 Hz/px grid of `DIXON_BW_RANGE`, among bandwidths without
  gradient errors (all, if none is clean), the smallest first-echo index, then the smallest second, then the lowest BW.
- `dixonDefaultBW(field, g)` → `dixonBest(...).BW`
- `dixonTeRange(field, g)` → `{ step, max }`
- `dixonTiming(p)` → as today (`TE1, TE2, minTE, minSpacing, minTR, shiftHz, halfPeriodMs, adjacent, messages`);
  `minTR` is the built sequence's last gradient end; `adjacent` means the pair is `dixonBest`'s; `messages` also carry
  the gradient-limit errors.
- `DIXON_TE_OVERHEAD_MS`, `DIXON_GAP_MS` removed.
- `contrast/protocol.js`: `builderName` returns `"DIXON"` for Dixon; `builderParams` passes `TE` = first, `TE2` = second.

- [ ] Tests first: limits equal the builder's; 3 T default pair is in-phase 2.237 then opposed-phase 3.355 and the default
  BW is the lowest that gives it (between 1300 and 1500 at the default geometry); 1.5 T gives 2.237 / 4.473; every field ×
  every BW: echoes on the half-period grid, opposite kinds, both limits respected, inside `dixonTeRange`; a 2000 Hz/px,
  256 matrix timing carries the read-out gradient error; protocol timing for Dixon uses the two-echo block.
- [ ] Implement; update the stage-1 unit tests and page checks that hard-code 1.12 / 2.24 / 1230 / 520; contrast page
  shows the gradient messages (they are `level: "error"` messages like the others). Tests and `smoke contrast` pass. Commit.

### Task 3: complex echoes and complex reconstruction

**Files:** modify `contrast/image.js` (+ test), `contrast/kspace.js` (+ test).

**Interfaces (produces):**
- `export function dixonEchoImage(sampled, shape, lut, TE, { shiftHz, b0Hz, sigma, seed })` → `{ re, im }` (today's
  private `dixonEcho`, renamed; `renderDixon` uses it).
- `export function reconstructComplex(K, mask, nx, ny)` → `{ re, im }` (Float64Array), no noise; `reconstruct`'s
  magnitude equals its modulus.

- [ ] Tests first: `kspaceOf` of an echo then `reconstructComplex` with a full mask returns the echo (1e-9); combining
  two such round-tripped echoes equals `renderDixon` with `sigma: 0` (1e-6). Implement. Commit.

### Task 4: explorer settings and scan (DOM-free)

**Files:** modify `kspace/settings.js` (+ test), `kspace/scan.js` (+ test).

**Interfaces (produces):**
- `SEQS` includes `"DIXON"`; `SEQ_DEFAULTS.DIXON = { TR: 200, flip: 40, nx: 128, ny: 128, dixAuto: true, b0On: false, b0Hz: 150 }`;
  `dixonGeometry(s)` → the `g` object for explorer settings; `initialState` and a sequence change give Dixon the bandwidth
  `dixonDefaultBW("3.0T", g)` clamped to the explorer's range when the address gives none (`dixonBw(s)` exported for the UI).
- Address keys: `auto` (written as `0` only when automatic times are off), `teop`, `teip` (only when off), `b0` (Hz,
  only when on). `RANGES.TEop = RANGES.TEip = [0.5, 60]`, `RANGES.b0Hz = [0, 600]`.
- `applies`: `TE` not for DIXON; `flip` for GRE and DIXON; the Dixon keys only for DIXON; `b0Hz` only when `b0On`.
- `fromContrast`: `Dixon` → `DIXON` with flip, automatic flag, hand-set times, B0.
- `explorerParams(s)` for DIXON adds `TE` (first), `TE2` (second), and `dixon: { TEop, TEip }` (automatic: 3 T rule).
- `scan.js`: `shotRows`, `buildOne`, `rowsArg`, `trReadout` treat DIXON like GRE; samples carry `echo`.

- [ ] Tests first: address round trip; `fromContrast` for automatic and hand-set Dixon, with and without B0, from 1.5 T;
  `explorerParams` automatic pair at 128 / 240 mm; a hand-set reversed pair keeps `TE < TE2`; `buildShots("DIXON")` gives
  `2 × nx` samples per TR, half per echo, same row, and `nx × ny` cells per echo over the scan; 3 slices offset correctly.
  Implement. Commit.

### Task 5: explorer page, and the contrast page's link

**Files:** modify `kspace/ui.js`, `kspace/index.html`, `contrast/ui.js`, `contrast/index.html`, `tools/smoke.mjs`,
`shared/seqdiagram.js` only if needed (opt-in).

- Second k-space canvas `kCanvas2` in its own panel (`#kPanel2`, hidden unless Dixon); headings "Echo 1 (in-phase)" etc.
  Echo 1's panel draws the path up to the moment between the two sampling windows, echo 2's from then on.
- `#dixonBar` buttons `dix_ip`, `dix_op`, `dix_water`, `dix_fat`, `dix_b0` with thumbnails; `dataset.view`,
  `dataset.fatFrontal`, `dataset.waterFrontal` as on the contrast page (from the finished images).
- Controls: check boxes `k_dixAuto`, `k_b0On`; sliders `k_TEop`, `k_TEip` (disabled while automatic), `k_b0Hz`.
- Images: per echo `reconstructComplex` of the filled part, `combineTwoPoint`; one window for the four (from in-phase).
- Strip thumbnails show the chosen kind. Info lists both echo times, the minimum spacing and the fat–water shift.
  A note explains the pair chosen. Status line names the echo being sampled.
- Contrast page: explorer link shown for Dixon, `#kExplorerNote` removed.

- [ ] Page checks first (fail): explorer `?seq=DIXON`: second k-space visible, four buttons; after "Fill all" both
  k-spaces are filled and the fat image is nearly empty where the B0 map peaks; with `b0=300` it is not; GRE shows one
  k-space; stepping one TR fills one row in each k-space; the contrast page's Dixon link opens the explorer with the
  same echo kinds and B0. Implement. All tests and all page checks pass. Commit.

### Task 6: documents

- [ ] `docs/roadmap.md` (stage 2 built, not merged; fat displacement as a later refinement), `README.md`, `CLAUDE.md`
  layout line. Commit. Then the final whole-branch review and one fix pass.
