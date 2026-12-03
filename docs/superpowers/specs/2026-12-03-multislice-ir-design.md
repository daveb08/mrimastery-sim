# Multi-slice inversion recovery (FLAIR and STIR): design

Date: 2026-12-03. Status: waiting for the owner's approval. Nothing is built yet.

Background reading: `docs/2d-flair-concatenations-reference.md` (the physics), `2026-11-04-multislice-design.md` (the
cross-talk engine) and `2026-11-05-multislice-protocol-design.md` (the contrast page's slice controls).

## Intent

Today the contrast page locks FLAIR, STIR and DIR to one slice and says multi-slice inversion recovery "is coming next".
This project unlocks several slices for FLAIR and STIR and shows students the thing that makes multi-slice FLAIR different
from multi-slice FSE: every slice has its own inversion pulse, the inversions of neighbouring slices overlap in space, and
that overlap spoils the CSF null unless the slices are split into concatenations or spaced apart.

The owner's standing decision (2026-11-05): the "at least 2 concatenations for head FLAIR" rule must come out of the
simulated physics. It is not hard-coded.

## Goals

1. Slices, gap, order and concatenations work for FLAIR and STIR on the contrast page.
2. The inversion history of every slice is simulated (each inversion pulse, with its own wider profile, acts on its
   neighbours), and the result changes the image, the signal bars, SNR and CNR.
3. A read-out says how much CSF (FLAIR) or fat (STIR) signal is left, and a note explains what to change.
4. The TR timeline strip shows which inversion belongs to which read-out.
5. With one slice, every number on the page is exactly what it is today.

## Non-goals (this project)

- DIR with several slices. It comes afterwards and keeps the "coming next" note until then.
- The k-space explorer. It is stage 2 of this project and gets its own short design once the contrast page works. Stage 1
  must leave the explorer's behaviour unchanged.
- CSF flow and inflow. The phantom is static, so the page shows the cost of wide inversions (overlap) but not their
  benefit (inverting CSF before it flows into the slice). A caption says so.
- SAR and RF heating as a reason for concatenations.
- Adiabatic inversion pulses. The inversion is the existing 4 ms Hann-windowed sinc 180°.
- A scanner-grade scheduler. See "Scheduler".

## Anti-goals

- A fixed "FLAIR loses x % per neighbour" factor. The reference document rules it out.
- Forcing 2 concatenations for FLAIR without the student seeing why.
- Presenting the 2× inversion thickness as universal. It is labelled a Siemens-like default.

## Approaches considered

**Scheduler.** (A) Regular interleave: inversions at a fixed spacing, each read-out exactly one TI after its own
inversion, read-outs of earlier slices sitting in the gaps between later inversions. (B) Blocked: all inversions of a
pass first, then all read-outs, which gives each slice a different TI unless the block is short. (C) An optimising
scheduler like a scanner's, which fits the most slices. The owner chose **A** on 2026-12-03: every slice has the same
TI and the same history, the diagram is easy to read, and the cost is a few fewer slices per TR than C.

**Inversion history.** (1) Extend the existing cross-talk engine: it already tracks Mz(z) through every RF pulse and
finds the steady state, so inversion pulses only need to be in the event list with their own gradient. (2) A separate
analytic model of overlapping ideal slabs. Chosen: **1** (my call), because it reuses tested code and real pulse profiles.

## What the student sees (approved by the owner 2026-12-03)

- **Slice controls unlock** for FLAIR and STIR: Slices 1–32, gap, order, concatenations, and the "Include cross-talk"
  box. DIR stays at one slice with the note.
- **New control "Inversion thickness (× slice)"**, 1 to 3 in steps of 0.25, shown for FLAIR and STIR when Slices > 1.
  Default 2 for FLAIR (its label or hint says "Siemens-like default"), 1 for STIR. Switching sequence sets the default.
- **TR timeline strip**: per concatenation row, each slice has a narrow inversion mark and a wider read-out block in the
  same colour, one TI apart, with one bracket labelled "TI" on the first slice.

  ```
  |i1 i3 i5 i7 i9 i11 i2 i4 ...            |R1 R3 R5 R7 R9 R11 R2 R4 ...        idle |
   <------------- TI ------------->
  12 of max NN slices per TR · 1 concatenation · TA 4:48
  ```

  (NN comes from the scheduler; a rough hand estimate for the default FLAIR protocol is about 30.)

- **Read-out "Residual CSF"** (STIR: "Residual fat") beside the slice meter, for the middle slice:

  ```
  Residual CSF: 21 % of its signal without the inversion (one slice alone: 0 %)
  Neighbouring inversions overlap this slice. Try 2 concatenations or a wider gap.
  ```

  The second line appears when the residual is at least 5 percentage points above the single-slice value (threshold is my
  call). For FLAIR, when Concatenations is Auto and gave 1, it adds: "Siemens recommends at least 2 concatenations for
  head FLAIR for this reason."
- **Concatenations "Auto"** means what timing needs, as for FSE. It can be 1.
- **Caption** under the strip: "Static phantom: the overlap of wide inversions is shown, the protection against inflowing
  CSF is not. The slices are interleaved at a regular spacing; a scanner's scheduler may fit a few more per TR."

## How it works

### Scheduler (`shared/sequence.js`)

Per pass, with `inv` = duration of the inversion block (slice-select lobe and spoiler), `slot` = duration of one slice's
read-out block (as today), and `R0` = time from the start of a slice's inversion block to the start of its read-out block
(set by TI):

- `n = floor((R0 − inv) / (inv + slot))`.
- If `n ≥ 1`: spacing `Δ = (R0 − inv) / n`. Slice at acquisition position `a` starts its inversion at `a·Δ` and its
  read-out at `a·Δ + R0`. Each period then holds one inversion followed directly by one read-out of the slice inverted
  `n` periods earlier, with no overlap.
- If `n = 0` (short TI, typical for STIR): `Δ = R0 + slot`: invert, wait TI, read out, next slice.
- Everything of a TR ends inside it: slices per TR `max = floor((TR − R0 − slot) / Δ) + 1`. More slices than `max` make
  more concatenations, exactly as `packSlices` does today (pass k holds slices k, k + C, ...).
- The slice order (interleaved or sequential) sets the order of the inversions; read-outs follow in the same order.

New pure function `irSliceTiming(P, rows, build)` returns what `sliceTiming` returns plus
`ir: { invMs, slotMs, r0Ms, deltaMs, n }`. `sliceTiming` keeps throwing for inversion. `multiSlice` gains the inversion
case: with `P.inversion === "IR"` and several slices it lays the events out on this schedule; every RF event carries
`slice`, `zMm`, `gss` and `freqHz` as now. With `inversion: "none"` its output is unchanged, byte for byte.

The inversion's slice-select gradient is the ordinary one divided by `P.invThick` (new parameter, default 1), so the
pulse is the same and the inverted slab is that many times thicker. The spoiler stays sized for the imaging slice.

### Engine (`shared/crosstalk.js`)

`crossTalk` already applies every RF pulse, including role "invert", as Mz ← zz(z)·Mz with the profile computed from that
pulse's own gradient, and its "slice alone" case already keeps a slice's own inversion. One addition: per slice and
tissue it also returns **`level: { all, alone }`**, the signed, profile-weighted Mz just before the excitation (the
slice's complex signal projected on the phase of its signal for Mz = 1 everywhere, divided by that signal's size).
`factor` stays for the non-inversion sequences; it is meaningless near a null (it divides by about zero), which is why
the level is needed.

### Contrast page (`contrast/protocol.js`, `physics.js`, `trstrip.js`, `ui.js`)

- `MODES`: FLAIR and STIR become `"ir"`. `protocolTiming` uses `irSliceTiming` and passes `ir` through.
  `builderParams` sends `inversion: "IR"`, `TI`, `invThick`. The cache key gains `TI` and `invThick`.
- New `middleSliceIrShift(p)`: per tissue, `level.all − level.alone` of the middle slice; null with one slice or with
  cross-talk unticked.
- `flairSignal` gains an optional shift: `PD · |1 − 2e^(−TI/T1) + e^(−TR/T1) + shift| · e^(−TE/T2)`. `computeModel`
  takes `irShift` beside `crossTalk` and applies it for FLAIR and STIR.

  Why a shift and not the engine's own level (my call): with one slice the page keeps today's textbook equation and
  today's "CSF null TI" hint stays exactly right; the engine only adds what the neighbours do. The simulated pulse's own
  imperfect inversion of its own slice is therefore not shown. That could be a later option.
- Residual = `|L + shift| / (1 − e^(−TR/T1))` for CSF (FLAIR) or fat (STIR), where L is the bracket above; "one slice
  alone" is the same with shift = 0. Pure function `irResidual` in `protocol.js`.
- `trStripLayout`: in `"ir"` mode each slice gives two blocks, `{ kind: "inv" }` and `{ kind: "read" }`, positioned from
  `ir.deltaMs`, `ir.r0Ms`, `ir.invMs`, `ir.slotMs`; plus the TI bracket. Other modes are unchanged.
- `ui.js`: the new control, show/hide rules, the read-out and notes, the caption; the "coming next" note only for DIR.
  `invThick` joins the page's URL state. Keep changing text off slider rows (CLAUDE.md gotcha).

## Tests (written first)

- Scheduler: every excitation is exactly TI after its own inversion; no two blocks overlap; all ends within TR; `max`
  matches a brute-force count; the short-TI case; order and concatenation membership; `inversion: "none"` output equal to
  today's for SE, GRE, FSE and EPI.
- Engine: slices far apart give `all ≈ alone`; with FLAIR defaults, 2× inversion, 20 % gap, 1 concatenation the CSF level
  moves clearly away from the lone-slice value, and 2 concatenations bring it back near it; 1× inversion with a large gap
  is near zero shift; the level of a non-inversion slice agrees with `factor`.
- Page logic: one slice reproduces today's values (`golden.json` untouched); `irResidual`; strip layout; cache key.
- Page checks (`tools/smoke.mjs`): FLAIR with 12 slices shows the strip with inversion marks, the residual read-out and
  the note; 2 concatenations lowers the residual; STIR shows "Residual fat"; DIR still shows the "coming next" note; the
  k-space explorer checks pass unchanged.

## Left to the builder

Names of DOM ids and CSS classes, the exact look of the inversion marks and TI bracket, hint texts, and memoisation
details. If the measured numbers for the default FLAIR protocol do not show a clear residual at 1 concatenation and a
clear improvement at 2, stop and tell the owner before tuning anything.

## Order of work after approval

Stage 1 (this design): scheduler, engine level, contrast page. Preview for the owner. Stage 2: k-space explorer (own
design). Then DIR.
