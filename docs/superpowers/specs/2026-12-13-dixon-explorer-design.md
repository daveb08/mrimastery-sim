# Two-point Dixon in the k-space explorer (Dixon stage 2): design

Date: 2026-12-13. Status: built on branch `dixon-explorer`, merged and published 2026-12-24 (live at mriphysicsbench.com).

Stage 1 (contrast simulator) was merged and published on 2026-12-13:
`docs/superpowers/specs/2026-12-13-dixon-two-point-design.md`. After this stage: the digital liver phantom, then
IDEAL / six-point Dixon, then the ask-the-simulator assistant. DIR with several slices stays on hold.

## Intent

Show two-point Dixon as a pulse sequence that plays. A student should see that one excitation feeds two data sets, that
the second read-out runs backwards through k-space because its gradient is reversed, and that water and fat images
exist only after the two echoes are combined. The student should also see why the echo times are what they are on real
gradients, and what B0 non-uniformity does to the result as it forms.

## What the student sees

1. A fifth sequence in the explorer, "Dixon (2-point GRE)", beside SE, GRE, FSE and EPI.
2. The to-scale sequence diagram: a 1 ms excitation, the slice rephaser, phase encoding and read-out prephaser, a
   read-out lobe with its sampling window, a second read-out lobe of opposite sign with its own sampling window, then
   the phase rewinder and spoiler. Each echo is labelled with its time and its kind (in-phase or opposed-phase).
3. Two k-space pictures side by side, "Echo 1" and "Echo 2", both filling during playback. In each TR, echo 1's line
   fills left to right and echo 2's line then fills right to left. Each picture is smaller than today's single one.
4. One rebuilt image in its present place, with four buttons, In-phase, Opposed-phase, Water and Fat (the contrast
   page's buttons and thumbnails), and a fifth, B0 map, when B0 non-uniformity is on. All of them build up as k-space
   fills, so a half-filled scan shows half-resolved water and fat images.
5. Echo-time controls as on the contrast page: "Set automatically" (ticked), and two sliders, TE opposed-phase and TE
   in-phase, which are disabled while it is ticked. A note gives the reason for the pair chosen.
6. "B0 non-uniformity" tick box and a peak slider (0 to 600 Hz, step 10), as on the contrast page.
7. The contrast page's "open in the k-space explorer" link works for Dixon and carries the settings over.

## Goals, non-goals, anti-goals

- Goal: the echo times on both pages come from one rule, which respects the explorer's gradient limits.
- Goal: with the same settings at 3 T, the finished explorer images and the contrast page's axial images show the same
  thing (the explorer's are noise-free, as for its other sequences).
- Goal: the other four explorer sequences behave exactly as today, and so does the contrast page for every sequence
  other than Dixon.
- Non-goals: field strengths other than 3 T in the explorer (its tissue values are for 3 T; the field lesson stays on
  the contrast page); the chemical-shift displacement of fat along the read-out direction (about a third of a pixel
  here, opposite in the two echoes; goes on the roadmap as a later refinement); a fly-back read-out (both echoes read
  in the same direction); an inversion pulse with Dixon; IDEAL, more than two echoes, a B0 correction; the liver
  phantom.
- Anti-goals: echo times the drawn gradients could not play; the two pages showing different echo times for the same
  settings; a diagram whose labels do not match what is played.

## Approaches considered

1. **One real two-echo builder and one timing rule used by both pages (chosen).** The builder in `shared/sequence.js`
   draws the sequence to scale and reports the earliest first echo and the smallest echo spacing; one function picks the
   echo pair from those; the contrast page calls the same function. The pages cannot drift apart, at the cost of the
   contrast page's Dixon echo times now depending on matrix, FOV and slice thickness (as on a scanner).
2. A real builder in the explorer, and the contrast page keeps its formula with retuned constants. Less change to the
   contrast page, but the pages agree only near the defaults.
3. Reuse the EPI builder with two lines and no blip. Least new code, but phase encoding, labels and the timing rule
   would be bent to fit.

The owner chose that the explorer plays the earliest pair the gradients can reach and that the contrast page follows
(2026-12-13), then left the construction to Claude, who chose 1.

## Decisions (the owner's, 2026-12-13)

- The explorer plays the earliest echo pair the gradients can reach; the contrast page's rule changes to match.
- Two k-spaces side by side; one image with the four buttons.
- B0 non-uniformity carries over to the explorer, with its controls, and travels in the link.

## Claude's calls (for the owner to overrule)

- **Dixon uses a 1 ms excitation pulse** (the other sequences use 2 ms); gradient limits are unchanged. With 2 ms the
  earliest echo at the contrast page's defaults is 2.24 ms, a few microseconds too late for the 2.24 ms in-phase time,
  and the pair would jump to 3.35 / 6.71 ms. With 1 ms: 3 T gives in-phase 2.24 ms and opposed-phase 3.35 ms; 1.5 T
  gives 2.24 / 4.47 ms. The slice-select gradient doubles (18.8 mT/m at 5 mm); below about 2.4 mm it exceeds 40 mT/m
  and the existing "use a thicker slice" message appears.
- 3 T only in the explorer. A link from another field opens with the existing note that the explorer's tissue values
  are for 3 T, and the echo times are those of 3 T.
- Several slices work as for GRE (blocks interleaved within the TR, cross-talk from the neighbours' excitations).
- The fat displacement along the read-out is left out (see non-goals).
- The slice strip's thumbnails show the image kind chosen with the buttons.

## The timing rule

Numbers from the present builder with a 1 ms pulse, 5 mm slice, default limits (40 mT/m, slew 150 mT/m/ms):

| matrix, FOV, bandwidth | earliest first echo | smallest spacing |
| --- | --- | --- |
| 256, 280 mm, 1230 Hz/px | 1.80 ms | 1.17 ms |
| 256, 280 mm, 1400 Hz/px | 1.80 ms | 1.12 ms |
| 256, 280 mm, 520 Hz/px | 2.21 ms | 2.08 ms |
| 128, 240 mm, 1230 Hz/px | 1.67 ms | 1.03 ms |
| 256, 280 mm, 2000 Hz/px | read-out gradient 42.9 mT/m: over the limit |

- The fat–water half-period is 500 / (3.5 ppm × 42.577 MHz/T × B0) ms: 1.118 ms at 3 T, 2.237 ms at 1.5 T.
- The rule is stage 1's, with the limits now taken from the builder: echoes sit at whole numbers of half-periods
  (odd = opposed-phase, even = in-phase); the first is the earliest at or after the earliest first echo; the second is
  the next one of the other kind at least the smallest spacing later.
- The earliest first echo is: half the pulse, then the longest of slice rephaser, phase encoding and read-out
  prephaser, then the ramp and half the flat top of the read-out. The smallest spacing is one flat top plus two ramps
  (the gradient goes straight from +G to −G through zero).
- Default bandwidth on the contrast page: the lowest (10 Hz/px grid, 50 to 2000) at which the first echo is the
  earliest one any bandwidth allows and the second is its neighbour, at the present matrix, FOV and slice thickness.
  About 1400 Hz/px at 3 T (was 1230) and about 520 at 1.5 T at the page's defaults. As in stage 1, a field change moves
  the bandwidth only if it was at the old default.
- Echo times set by hand are checked against the same two limits, with stage 1's messages ("TE too short", "Echoes too
  close"). The explorer plays what the builder can play (it moves an impossible echo later, as its other sequences do)
  and shows the message.
- The contrast page shows the builder's gradient-limit errors for Dixon (read-out gradient at a high bandwidth with a
  large matrix; slice-select gradient for a thin slice), which it does not show for any sequence today.

## Parts

- **`shared/sequence.js`**: `dixonEcho(P, row)`, registered as `BUILDERS.DIXON` with multi-slice support like GRE.
  `P.TE` is the first echo and `P.TE2` the second (time order); `P.rfExcite` defaults to 1 for this builder. Two ADC
  events on the same row, the first `dir: 1`, the second `dir: -1`, each tagged `echo: 0 | 1`. `info` adds
  `minTE`, `minSpacing` and `echoes: [TE, TE2]`. Errors as for GRE, plus "Echoes too close".
- **`contrast/dixon.js`**: `dixonLimits` takes the builder parameters (matrix, FOVs, bandwidth, slice thickness,
  limits) and returns the builder's `minTE`, `minSpacing` and errors; `dixonAutoTimes`, `dixonDefaultBW`,
  `dixonTeRange` and `dixonTiming` take those limits instead of the bandwidth alone. The constants
  `DIXON_TE_OVERHEAD_MS` and `DIXON_GAP_MS` go.
- **`contrast/image.js`**: the two complex echo images are exposed (today `renderDixon` keeps them inside), so the
  explorer can transform each to k-space; `renderDixon` uses the same function.
- **`shared/ktraj.js`, `kspace/scan.js`**: samples carry their echo; a scan has one fill mask per echo. Dixon's rows
  per TR are GRE's (one line per TR).
- **`kspace/settings.js`**: `DIXON` in `SEQS`; state and address keys for the second echo time, automatic echo times,
  and the B0 peak (absent = off); `fromContrast` maps the contrast page's Dixon to it (field other than 3 T: note, and
  echo times recomputed for 3 T when automatic).
- **`kspace/ui.js`, `kspace/index.html`**: second k-space canvas (shown only for Dixon), the image buttons, the Dixon
  controls, the note. Rebuilt images: each echo's filled part is inverse-transformed, then `combineTwoPoint`.
- **`contrast/ui.js`, `contrast/index.html`, `contrast/protocol.js`**: the explorer link shown for Dixon, the "does not
  play Dixon yet" note removed; timing through the new builder; the builder's errors shown.
- `shared/seqdiagram.js` changes, if any are needed for two sampling windows, are opt-in (project rule).

## Edge cases the build must handle

- Automatic echo times when the bandwidth, matrix, FOV or slice thickness changes in the explorer: the pair is
  recomputed; the diagram, labels and note follow.
- A hand-set pair in the wrong order (in-phase before opposed-phase or the reverse): either order plays; the buttons
  and labels name each echo by its kind, not by its position.
- A hand-set pair that is not opposed/in-phase at all: plays; water and fat come out wrong, as on the contrast page.
- Gradient limits changed in the explorer (it has sliders for them): limits feed the timing rule.
- Several slices with several concatenations, and stepping TR by TR: both k-spaces stay in step.
- The fixed-window tick box and window/level: one window for the four images, as on the contrast page.
- Switching from Dixon to another sequence and back: the second k-space and the buttons hide and return; settings of
  the other sequences are untouched.

## Testing

- Unit tests first for: the builder (events, both ADC directions, echo times, the two limits, errors, multi-slice
  timing); the timing rule against the table above and at every field strength; the complex echoes (their combination
  equals `renderDixon`'s output); the scan's two masks; settings to and from the address and from the contrast page.
- Page checks: the explorer plays Dixon to the end with two filled k-spaces and four images; the fat image is nearly
  empty in the brain with uniform B0 and gains signal above the sinus with B0 on; the link from the contrast page opens
  the same echo times; the contrast page's stage-1 checks updated to the new times and default bandwidth; the other
  explorer sequences show one k-space as before.
- One independent reviewer at the end of the build, as for the earlier stages.

## Left to the builder

Names of the new state keys and element ids; the exact layout and sizes of the two k-space pictures (also at phone
width); the wording of notes and hints; whether the explorer's echo-time controls reuse the contrast page's code or
repeat it.
