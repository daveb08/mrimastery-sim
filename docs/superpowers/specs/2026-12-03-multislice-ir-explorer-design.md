# Multi-slice inversion recovery in the k-space explorer (stage 2): design

Date: 2026-12-03. Status: waiting for the owner's approval. Nothing is built yet.

Stage 1 (`2026-12-03-multislice-ir-design.md`, live since 2026-12-03) added the scheduler (`shared/sequence.js`
`irSchedule`, `irSliceTiming`, `multiSlice` with `inversion: "IR"`), the engine's signed `level`
(`shared/crosstalk.js`) and the contrast page. This stage brings the same physics to the k-space explorer.

## Intent

Today the explorer switches the inversion off as soon as there is more than one slice. A student who opens a FLAIR
stack from the contrast page lands on a single slice, and cannot see what the TR strip on the contrast page only
sketches: the real, to-scale sequence in which inversions and read-outs of different slices interleave, and what that
does to each slice's image.

## What the student sees (the owner approved this list on 2026-12-03)

1. "One inversion (FLAIR, STIR)" stays available with several slices. A new setting "Inversion thickness (× slice)",
   1 to 3 in steps of 0.25, shows when it applies.
2. The to-scale diagram shows the real interleave: each slice's inversion, then its read-out exactly one TI later.
   Playback steps through the events in that order. Inversion pulses carry their slice label (S1, S2, ...) like the
   excitations do.
3. The main image and the slice thumbnails use the simulated inversion history: CSF (or fat) brightens in slices whose
   neighbours' inversions overlap them.
4. Under each thumbnail the figure is that slice's residual, for example `S6 · #3 · CSF 12 %`, in place of the
   "WM change" used for sequences without inversion. End slices have one neighbour and should show less. The info
   line shows the selected slice's residual and its lone-slice value.
5. The link from the contrast page carries the whole FLAIR or STIR stack: slices, gap, order, resolved concatenations,
   TI, inversion thickness, and the middle slice selected.
6. "Two inversions (DIR)" with several slices stays off, with a note saying so, until the DIR stage.

## Goals, non-goals

- Goal: the explorer and the contrast page give the same residual for the same protocol and slice (same engine, same
  formula).
- Goal: with one slice, or with no inversion, the explorer behaves exactly as today.
- Non-goals: DIR with several slices; CSF inflow; adiabatic pulses; a scanner-grade scheduler; changes to the contrast
  page beyond the link.

## Approach

One sensible way: reuse stage 1's shared code. A separate explorer model would let the two pages disagree. The work is
in the places where the explorer assumes slice blocks sit back to back.

## How it works (my calls unless marked)

**Settings (`kspace/settings.js`).**
- New setting `invThick` (address key `invt`), range 1–3, step 0.25. It applies when slices > 1 and inversion is "IR".
- `applies`: with several slices, `inversion` and `TI` stay; `TI1` and `TI2` are hidden.
- `explorerParams`: with several slices, inversion "IR" is passed through with `invThick`; "DIR" becomes "none" as today.
- Default thickness: 2 when the inversion is switched on in the explorer (its default TI 2500 ms and TR 9000 ms are a
  FLAIR); the link from the contrast page carries that page's value (2 for FLAIR, 1 for STIR, or what the student set).
- `fromContrast`: a timing of mode "ir" with more than one slice carries the stack like "packed" does, plus `invThick`.

**Scan (`kspace/scan.js`).**
- The number of concatenations comes from `irSliceTiming` when the inversion is on.
- The time from a single-slice shot to slice j's read-out block is `acq × block` today. With the inversion it is
  `acq × deltaMs + r0Ms` (from `first.info.ir`). `offset(j)` and the sample times in `full(i)` use one helper for both.
- `stackCrossTalk` already returns each slice's `level`; nothing changes there.

**Signals.**
- New pure helper `irShiftOf(slice)` in `shared/crosstalk.js`: per tissue `level.all − level.alone`. The contrast page's
  `middleSliceIrShift` uses it too, so there is one definition.
- New pure helper in `kspace/scan.js`, `sliceLabelSignals(model p, slice, inversionOn)`: the label signals of one slice.
  Without inversion: today's signals × cross-talk factors. With inversion: `labelSignals(computeModel(p, { irShift }), p)`.
  The main image, the thumbnails and their cache keys use it.
- Residual: `irResidual` from `contrast/protocol.js`. The explorer does not know whether the student means FLAIR or
  STIR, so it reports the tissue the TI nulls better: of CSF and fat, the one with the smaller lone-slice residual.

**Diagram (`shared/seqdiagram.js`).** Slice labels on inversion pulses are drawn only for RF events that carry a slice,
so the contrast page's single-slice diagram does not change.

**Page (`kspace/ui.js`).** The thumbnail captions, the info line, the note for DIR, the hint text for the new setting
(the explorer already has hints), and the inversion-pulse description during playback naming the slice.

## Tests (written first)

- Settings: `invThick` round-trips through the address; `applies`; `explorerParams` for IR and DIR with several slices;
  `fromContrast` carries a FLAIR stack and its thickness.
- Scan: with the inversion and several slices, every sample time in `full(i)` equals the time of the matching ADC sample
  of the built sequence; `offset(j)` matches each slice's excitation; concatenations equal `irSliceTiming`'s.
- Signals: `sliceLabelSignals` without inversion equals today's values; with inversion the middle slice's CSF signal
  equals the contrast page's for the same protocol; the explorer's residual equals the contrast page's.
- Page checks: FLAIR with 12 slices opened from the contrast page shows 12 thumbnails with "CSF n %" captions, inversion
  pulses in the diagram, playback through a whole TR without errors; the middle slice's residual is higher than the
  first slice's at 1 concatenation; 2 concatenations lower it; DIR with several slices shows the note; all existing
  explorer checks pass unchanged.

## Left to the builder

Element ids, exact hint wording, caching details. If the explorer's residual for the default FLAIR stack differs from the
contrast page's by more than rounding, stop and find out why before going on.

## Also in this branch

`docs/roadmap.md`: the assistant entry's order is corrected (explorer stage, DIR, Dixon / IDEAL, then the assistant), and
stage 2 is recorded when built.
