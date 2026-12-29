# K-space explorer: feature list and what checks each feature

Stage 1 of `docs/superpowers/specs/2026-12-25-regression-testing-design.md`. Made 2026-12-25 from the page
(`kspace/index.html`), its controls and drawing code (`kspace/ui.js`), its settings (`kspace/settings.js`), the k-space
specs in `docs/superpowers/specs/`, the 16 + 27 + 8 unit tests beside the k-space code, the unit tests of
`shared/sequence.js`, `shared/ktraj.js` and `shared/seqdiagram.js`, and the 95 k-space steps in `tools/smoke.mjs`
(92 page checks and 3 speed measurements).

**For the owner to review:** (1) is any feature missing from this list? (2) is any "what right means" wrong?
(3) which of the gaps should get a check? Put a mark in the last column, or tell me the numbers.

How to read the "Checked?" column:

- **Yes**: a check would go red if this feature broke.
- **Partly**: something is checked, and the cell says what is not.
- **No**: nothing looks at it. The page is only known to load without an error.

"Unit" means a unit test (numbers only, no browser). "Page" means a page check in `tools/smoke.mjs` (real browser).
Every address listed in the page checks is also loaded with a watch for page errors, so "no error on loading" is
checked for all five sequences, for one and several slices, and for one and two inversions.

## A. Sequences and their physics

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| A1 | Spin echo | Echo of the centre line exactly at TE; the 180° sends k to −k; phase encode before the 180° has the opposite sign | **Yes** (unit: sequence) | |
| A2 | Gradient echo | Echo at TE; read-out prephaser has half the read-out area | **Yes** (unit: sequence) | |
| A3 | Fast spin echo | Echoes evenly spaced, 180°s midway, effective TE is the echo that crosses ky = 0 | **Yes** (unit: sequence) | |
| A4 | EPI | Each blip moves ky by exactly one line; read-outs alternate; reversed lines still land on the grid | **Yes** (unit: sequence) | |
| A5 | Two-point Dixon | Every TR reads its row twice; each echo fills every cell once; automatic echo times are the 3 T ones | **Yes** (unit: scan, settings; page: "echo times 2.24 then 3.36 ms") | |
| A6 | One inversion (FLAIR, STIR), one slice | Inversion exactly TI before the excitation; samples unchanged by it | **Yes** (unit: sequence) | |
| A7 | Two inversions (DIR), one slice | Inversions TI1 and TI2 before the excitation | **Partly** (unit: timing. Not checked: anything on the page beyond loading) | |
| A8 | Every sample lies on a k-space grid point | For every sequence, matrix and slice count | **Yes** (unit, `kspace/sweep.test.js` "rule 1": 414 combinations of sequence, matrix, gradient limits, FOV, bandwidth, slice thickness, echo train, inversion, Dixon options, slices, order and concatenations; worst 1.5e-11 of a grid step against a limit of 1e-6) | |
| A9 | A full scan samples every row of every slice exactly once | No row missed or read twice | **Yes** (unit, `kspace/sweep.test.js` "rule 2": the same 414 combinations, every pass built; every cell once, Dixon once per echo, every slice in exactly one pass) | |
| A10 | Timing that cannot be played is reported | TE too short, TI too short, TR too short, read-out gradient too strong: a red message, and the sequence drawn at the nearest possible value | **Yes** (unit: the error is produced; page: six impossible settings each show a red box with the message, and TE is drawn at the minimum TE. Not triggered: "TI too short", which the page's TI range cannot reach with one slice) | filled 2026-12-26 |
| A11 | Gradient limits (max gradient 20/40/80, slew 70/150/200) | Shortest trapezoids respect the limits; minimum TE changes with them | **Partly** (unit: trapezoids respect limits. Not checked: the two controls on the page are never touched) | |

## B. Settings panel (right-hand side)

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| B1 | Sequence menu | Changing it rebuilds the page for that sequence with its defaults | **Partly** (page: gradient echo → Dixon once. Not checked: the other changes by menu; the checks open sequences by address) | |
| B2 | Only the settings that apply are shown | Flip only for GRE and Dixon; ETL only for FSE; TI only with one inversion; gap, order, concatenations only with several slices; and so on | **Partly** (unit: `applies` for the address; page: slices 1 ↔ 5 shows and hides gap, order, inversion. Not checked on the page: flip, ETL, TI, TI1/TI2 showing and hiding) | |
| B3 | TE, TR, flip, ETL sliders | Moving one changes the sequence, the diagram and the image | **Yes** (page: "the TE / TR / flip angle / echo train length slider ...": read-out, address, panel, diagram, and for TE, TR and flip the finished image) | |
| B4 | Matrix menu (32, 64, 128, 256) | k-space grid, number of TRs and image size follow | **Partly** (page: opened by address at 32, 64, 128, 256. Not checked: the menu itself, and that the number of TRs equals the matrix) | |
| B5 | FOV, bandwidth, slice thickness sliders | Read-out gradient, sample spacing, minimum TE and slice gradient follow | **Yes** (page: "the FOV, bandwidth and slice sliders ...", every number worked out in the check) | |
| B6 | Inversion menu, TI, TI1, TI2, inversion thickness | As A6, A7; thickness divides the inversion's slice gradient | **Partly** (unit: yes; page: thickness shown as 2 for a FLAIR stack, DIR note. Not checked: moving TI on the page) | |
| B7 | Slices, gap, slice order, concatenations | Slice positions, order within a pass, passes | **Yes** (unit: sequence, scan; page: many) | |
| B8 | Dixon: "Set echo times automatically", the two TE sliders | Unticked: sliders are enabled and start at the automatic times on the 0.01 ms grid; ticked: disabled and showing the automatic times | **Yes** (unit: hand times on the grid; page: ticked, unticked, a slider moved, ticked again, with the panel and the address each time) | filled 2026-12-26 |
| B9 | Dixon: "B0 non-uniformity" and peak off-resonance | Off: uniform field, no B0 map button. On: water lands in the fat image above the sinus; the B0 map button appears | **Yes** (page: peak 300 Hz and 0 Hz) | |
| B10 | Slider read-outs | The number beside each slider follows the slider; Dixon times with 2 decimals | **Yes** (page: "every slider shown (...)" for five sequences, 44 slider moves) | |

## C. Pulse-sequence diagram

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| C1 | To-scale diagram of this TR | Every gradient, RF pulse and ADC window drawn, rows labelled | **Yes** (unit: seqdiagram) | |
| C2 | Long waits compressed to a short break | Nothing that happens is compressed; busy stretches share one scale | **Yes** (unit: seqdiagram) | |
| C3 | "Whole TR" / "Zoom to the centre echo" | Zoom fills the axis with the centre echo's window; labels outside it are not drawn | **Yes** (unit: the zoom maths; page: "'Zoom to the centre echo' ...") | |
| C4 | Gradient heights: per axis / true relative strength | Per axis: Gpe's peak is labelled; Gfe shows the readout gradient the information panel gives and Gss the excitation's slice-select gradient (changed 2026-12-26: the peaks there were the prephaser's and the rephaser's, which read as a disagreement with the panel). Shared: one scale | **Yes** (unit; page: "shared scale: ladder and live value kept", and "the value under Gfe in the diagram is the panel's readout gradient, and under Gss the slice-select gradient" for five sequences) | |
| C5 | Phase-encode ladder and live Gpe value | 9 outlines behind every phase encode; the value under the label is this TR's | **Yes** (unit; page: 3 checks) | |
| C6 | Time cursor | A line at the current time, moving with playback and the time slider | **Partly** (unit: the cursor is drawn. Not checked: that it sits at the right time on the page) | |
| C7 | Slice labels on RF pulses (several slices) | Each pulse carries its slice number and offset; inversions too | **Yes** (unit; page: FLAIR stack) | |
| C8 | Echo drawn in each ADC box, per slice | The echo's height is that slice's signal; flat for an empty slice | **Yes** (page: "empty slice 1 selected…") | |
| C9 | Row labels not cut off | At every text size, on Windows and Linux fonts | **Yes** (unit; page: normal and largest size, wide font) | |
| C10 | Diagram on a phone | Keeps a readable width and scrolls sideways on its own; the page does not | **Partly** (page: a warning, not a failure, if the page scrolls sideways) | |

## D. K-space panel (large)

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| D1 | Path of this TR (blue line) | Follows k(t) exactly, straight where the gradient is flat, smooth on ramps | **Yes** (unit, `kspace/sweep.test.js` "rule 3a and 3b" and two "rule 3c" tests: 91 one-slice combinations, and since the review of 2026-12-27 each slice's part of the TR in stacks of up to 5 slices; the drawn path against k(t) at 7 places on every straight piece. One combination is over the limit: see "Stage 2 sweep" below) | |
| D2 | Dot at the current position | On the path's end, at k(t) | **Partly** (page: spin echo mid read-out; Dixon dot in the right panel. Not checked: that the dot's position equals k(t) for other sequences; the stage 2 sweep checks the path, not the dot) | |
| D3 | Samples fill in during the ADC | A sample appears only once the ADC has passed it; rows match the TRs played | **Yes** (page: "holds the same one row as the large one", "all the rows of the TRs already played") | |
| D4 | Axis labels (kx, "ky ↓") and orientation | ky increases downward; the first EPI line is at the top | **Partly** (page: the grey kx label is present. Not checked: orientation) | |
| D5 | Dixon: second panel for echo 2 | Each echo's samples and its own part of the path in its own panel | **Yes** (page: 3 checks) | |
| D6 | Several slices: the large panel shows only the selected slice's part | Path and dot only during the selected slice's part of the TR | **Yes** (page) | |
| D7 | Headings name the slice shown | "· slice 3 of 5"; nothing with one slice | **Yes** (page) | |

## E. Image panel

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| E1 | Image from the samples so far | The inverse FFT of the filled part of k-space | **Partly** (unit, `kspace/sweep.test.js` "rule 5": 78 combinations at matrix 32 and 64, the image rebuilt from the scan's samples equals the generated phantom's slice to 1e-15 of the brightest pixel, and from half the TRs it does not; page, `kspace-sweep`: the image is not blank in 40 combinations. Not checked: that the page's own picture has the right contrast, which is stage 3) | |
| E2 | Image contrast follows the sequence and its settings | Same contrast model as the contrast simulator | **Partly** (unit: FLAIR middle slice equals the contrast page's. Not checked: SE, GRE, FSE, EPI against the contrast page) | |
| E3 | "Keep brightness fixed" tick box | Unticked: re-fitted each frame. Ticked: the finished image's scale. Finished image identical either way | **Yes** (page: 2 checks) | |
| E4 | Dixon image buttons: in-phase, opposed-phase, water, fat, B0 map | The chosen image is shown; each button carries a small picture | **Yes** (page: each of the five buttons pressed: its own picture in the large panel, its mark, its heading; neither water nor fat brighter than both echoes) | filled 2026-12-26 |
| E5 | Slice in air | Black image, no "NaN" anywhere | **Yes** (page) | |

## F. Playback controls

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| F1 | Play / Pause | Time advances; button text changes; stops at the end of the scan | **Partly** (page: plays through TRs and passes. Not checked: the button text, pausing mid-TR and resuming) | |
| F2 | ◀ TR and TR ▶ | Previous / next TR at time 0; disabled at the ends | **Yes** (page: "◀ TR and TR ▶ ..." and "single-shot EPI has one TR ...") | |
| F3 | Fill all | Jumps to the end of the last TR: k-space full | **Yes** (page) | |
| F4 | Reset / Reset pass, Restart scan | Back to TR 1; with several passes the names and behaviour change | **Yes** (page) | |
| F5 | Speed menu: 0.5, 2, 10 ms per second; 1 and 10 TRs per second; real time | Playback runs at the chosen rate | **Yes** (page: all six speeds measured against the clock; the lower limits are loose because a busy computer drops frames) | filled 2026-12-26 |
| F6 | Idle time skipped in playback, except in real time | The shaded breaks are jumped over | **Yes** (page: at three speeds the clock is never seen in idle time; in real time it is) | filled 2026-12-26 |
| F7 | TR slider | Jumps to any TR; hidden with a one-TR scan; maximum is the number of TRs; read out to screen readers | **Yes** (page: 5 checks) | |
| F8 | Time slider | Moves within the TR; never changes width while dragged | **Yes** (page) | |
| F9 | Clock line: TR and line, t, k in Δk | Matches the current TR, time and position | **Yes** (page: t follows the slider; kx moves one Δk per sample, is zero one TE after the excitation and is reversed by the 180° pulse; ky is the line's) | filled 2026-12-26 |
| F10 | "What is happening now" line under the panels | Names the RF pulse, gradients on (with values) and the ADC line at this moment | **Yes** (page, at every step of the time slider: spin echo, gradient echo, EPI, inversion with an echo train, three slices, Dixon) | filled 2026-12-26 |
| F11 | "At the end of a pass": stop / continue | As the play-through-passes spec | **Yes** (page: 9 checks) | |
| F12 | Hint pill "The pulse sequence is playing above" | Shows while playing with the diagram out of view; "Show it" scrolls up; "Got it" hides it for good | **Yes** (page: "the hint 'The pulse sequence is playing above' ..." and "after 'Got it' the hint stays hidden on the next visit") | |

## G. Information panel and messages

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| G1 | TE, TR, read-out gradient, sample spacing, read-out duration | Equal the sequence's own numbers | **Yes** (page: worked out in the check from bandwidth, matrix and FOV, for two settings) | filled 2026-12-26 |
| G2 | Minimum TE, echo spacing, effective echo, TRs to fill k-space | As above | **Yes** (page: TE = effective echo × echo spacing; TRs = lines / echo train; the centre line is read in the effective echo; a TE that is too short is drawn at the minimum TE. The minimum TE's own value is not worked out separately) | filled 2026-12-26 |
| G3 | Scan time | TR × TRs × concatenations, as minutes:seconds | **Yes** (unit: agrees with the contrast page; page: with 2 concatenations, and one pass for four sequences) | filled 2026-12-26 |
| G4 | Inversion: TI, CSF and fat null TI, WM null TI2, minimum TI | Null times from the 3 T tissue values at this TR | **Partly** (page: TI, TI1, TI2, the CSF and fat null TIs at two TRs and the WM null TI2, from the formulas. Not checked: the minimum TI's value) | filled 2026-12-26 |
| G5 | Several slices: slices and max per TR, concatenations, spacing, coverage, RF offset, cross-talk change per tissue | As the multi-slice spec | **Partly** (page: cross-talk shown, max slices per TR. Not checked: spacing, coverage, RF offset values) | |
| G6 | Dixon: both echo times, minimum echo spacing, fat–water shift, the Dixon note | As played | **Partly** (page: the two echo times; note absent for GRE. Not checked: the note's content) | |
| G7 | Notes: opened from the contrast simulator, other field strength, approximations (bSSFP, MPRAGE, DWI), DIR off with several slices | The right note for the case | **Partly** (unit: the note text is chosen; page: DIR note. Not checked: the "opened from" note on the page) | |

## H. Several slices: strip, small k-spaces, profiles

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| H1 | Strip of thumbnails in spatial order | One per slice, built from the same TRs as the main image | **Yes** (page) | |
| H2 | Captions: slice, place in the order, pass, signal change or residual | One or two lines, never broken inside a value | **Yes** (page: 4 checks) | |
| H3 | Click a thumbnail to select the slice | Headings, panels and the pass shown follow | **Yes** (page) | |
| H4 | Small k-space under each slice (two for Dixon), at most 12 slices | Own samples, own path and dot; window around the selected slice or the pass shown | **Yes** (unit: strip; page: about 15 checks) | |
| H5 | Slice being played is outlined | Follows the excitations, not the inversions | **Yes** (unit; page) | |
| H6 | Passes: dimmed slices, "done" / "not started", pass note with the order played | As the specs | **Yes** (page) | |
| H7 | Cross-talk: signal change per slice | From the Bloch slice profiles; brute-force reference agrees | **Yes** (unit: crosstalk) | |
| H8 | Slice-profile plot | Gold profiles, blue Mz, dashed refocusing profiles, room for negative Mz, four legend entries | **Yes** (page: 3 checks) | |
| H9 | Tissue menu on the profile plot | Mz curve for white matter, grey matter, CSF or fat | **Yes** (page: "tissue menu on the profile plot ...", against 1 − exp(−TR/T1)) | |
| H10 | Click a profile curve to select that slice | As H3 | **Yes** (page: "a click on a slice's gold curve ...", with mouse events made by the check, not a real mouse) | |
| H11 | One window and level across thumbnails | A dimmer slice has lost signal | **Yes** (page: "thumbnails share one window and level ...") | |
| H12 | The middle slice is shown until the visitor picks one (added 2026-12-28) | Changing the number of slices selects the middle slice; after a click on a slice, or with `sel=` in the address, that slice is kept while it exists. Only a picked slice is named in the address | **Yes** (unit: `selAfterCount`, address rule; page: "slices raised to 32, nothing picked…", "slices lowered to 16 after the pick…") | |
| H13 | "No tissue in slice n" (added 2026-12-28) | When the selected slice holds no tissue (the ends of a tall stack), a line under the settings says so and points to the row of slices | **Yes** (unit: `emptySliceNote`; page: "selected slice in air: the page says so", "a click on slice 1 of 32…") | |
| H14 | Middle slice of a pass (added 2026-12-29) | When the page itself moves to a pass (Restart scan, or Play carrying on into the next pass) and no slice has been picked, it shows the pass's middle slice, not its first one, which is in air in a tall stack | **Yes** (unit: `passSlice`; page: "Restart scan, nothing picked…", "continue to the next pass, nothing picked…", "Restart scan after a pick…") | |

## I. Phantom

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| I1 | Colin27 by default, with its credit and citations | Shown when its data loads | **Yes** (page) | |
| I2 | Generated phantom | Drawn until Colin27 loads, and on choosing it; credit hidden | **Partly** (page: only when BrainWeb data is present, so skipped on GitHub) | |
| I3 | BrainWeb, only when its data file is present | Offered, drawn, credited; silently the default without the file | **Yes** (page; the with-data half runs only on this computer) | |

## J. Address and links

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| J1 | Every setting is kept in the page address | A copied address reopens the same scan; bad values are ignored or clamped | **Yes** (unit: round trip of the settings; page: sliders, menus, tick boxes and the selected slice are written to the address, the address opened again gives the same page, and out-of-range values are brought into range) | |
| J2 | "Open in k-space explorer" from the contrast simulator | Sequence, timing, slices, concatenations, phantom, Dixon times carried over | **Yes** (unit: 12 tests) | |
| J3 | Links in the header, "Background" and "Related" | Each link opens an existing page | **Partly** (page: "links in the header ...": links on this site are opened; links to other sites are only checked to be full https addresses) | |

## K. Whole page

| # | Feature | What "right" means | Checked? | Fill gap? |
|---|---|---|---|---|
| K1 | Text size control | Diagram, captions and panels redraw at the new size | **Partly** (page: diagram labels, two sizes. Not checked: strip captions at the largest size) | |
| K2 | Phone width | One column, nothing overlapping, no sideways scroll | **Partly** (page: screenshot taken, warning only) | |
| K3 | Window resize | Diagram and cursor redraw to fit | **Yes** (page: three checks at 1440, 1100 and 1440 px wide) | |
| K4 | Speed of redraws | Sliders and playback stay responsive with 12 to 32 slices | Measured, information only (stage 0) | |

## Count

83 features. **Yes: 61. Partly: 21. No: 0.** (K4 is measured only.) Before the gaps below were filled on 2026-12-26 and 2026-12-27: Yes 37, Partly 31, No 14.

## The gaps I would fill first, most serious first

These are the ones where a fault would be wrong physics or a wrong picture on the live site, not a cosmetic slip.

1. **E1, A8, A9, D1, D2**: the finished image equals the phantom; samples on grid points; every row once; path and dot at
   k(t), for every sequence and a spread of settings. This is exactly stage 2 (the sweep), so they are best filled there.
   **Filled 2026-12-27 by the stage 2 sweep** (A8, A9, D1 now Yes; E1 and D2 still Partly, see below).
2. **G1, G2, G4**: the numbers in the information panel. **Filled 2026-12-26** (the owner's choice, with 3 and 4).
3. **F10, F9**: the "what is happening now" line and the k read-out. **Filled 2026-12-26.**
4. **A10**: the red message appears on the page when timing is impossible. **Filled 2026-12-26.**
5. **F5, F6**: playback speed is the speed named, and idle time is skipped except in real time. **Filled 2026-12-26.**
6. **E4, B8**: the Dixon buttons not yet pressed, and the automatic-times tick box. **Filled 2026-12-26.**
7. **B3, B5, B10, J1**: each slider moves its read-out, the scan and the address. **Filled 2026-12-27.**
8. **H9, H10, H11, F2, F12, C3, J3, K3**: smaller items. **Filled 2026-12-27.**

## Gaps filled on 2026-12-26 (G1, G2, G3, G4, F9, F10, A10)

21 page checks, in `KSPACE_NUMBERS` in `tools/smoke.mjs`, run at the end of the k-space page's steps. The expected numbers
are worked out in the check from the settings (bandwidth, matrix, FOV, TR, TE, TI, the 3 T T1 values), not read from
the page's own code. Each check was shown to fail by breaking the page on purpose (four rounds: displayed numbers,
labels, sequence timing, the message box), then the page was restored.

Parts of these checks that were not shown to fail on their own: the read-out direction alternating in EPI, the size and
sign of the Dixon read-out gradient, the refocusing pulse having the same RF offset as its slice's excitation, and the
spacing of the refocusing pulses in the echo train.

Faults and questions these checks turned up. Faults 1 to 3 were fixed on 2026-12-26 at the owner's request (commit
"timing messages agree with the information panel"); the checks now require the message and the panel to agree:

1. Spin echo and EPI: the red message rounds the minimum TE to one decimal ("the minimum TE is 7.0 ms") while the
   information panel shows two (7.05 ms). Typing the 7.0 from the message gives the same message again.
2. Spin echo with a TR that is too short: the panel shows "TR 23 ms" while the message says "the minimum TR is 24 ms"
   (the TR drawn is between the two; one is rounded down, the other up).
3. Read-out gradient above the limit: the message ends "The sequence is drawn at the nearest possible value", but the
   sequence is drawn with the gradient asked for (150.31 mT/m against a 20 mT/m limit), not a nearer possible one.
4. Question: with three slices the RF offsets are 3200, 5600 and 8000 Hz, so the stack is centred about 14 mm from the
   magnet's centre, not on it. Answer: this is the page's own choice (`stackCenterMm`, 14 mm above the atlas origin, the
   slice the one-slice view shows), not a property of the phantom images. Left as it is.

## Gaps filled on 2026-12-26 (F5, F6, E4, B8)

11 page checks, in `KSPACE_PLAY` and `KSPACE_DIXON` in `tools/smoke.mjs`. Each was shown to fail by breaking the page on
purpose (three rounds). Not shown to fail on its own: the rule "water is never brighter than both echoes" (the same
rule for fat was). The playback checks compare the page with the clock on the wall: a busy computer can only make
playback look slower, so each takes the best of three tries and the lower limits are loose (for example 15 to 21 TRs
for "10 TRs per second" over 2 s).

## Gaps filled on 2026-12-27 (B3, B5, B10, J1, H9, H10, H11, F2, F12, C3, J3, K3)

26 page checks in `tools/smoke.mjs` (`KSPACE_SLIDERS`, `KSPACE_ADDRESS`, `KSPACE_SMALL`), and a new step, `viewport`, that changes the
window width. All pass on the unbroken page. In four rounds the page was broken on purpose (27 changes) and every one of the 26
failed at least once.

What the checks do not prove:

- Sliders are moved by setting a value and sending the page the event a drag sends; nothing drags with a mouse.
- Echo train length: the finished image is not required to change (the panel, the address and the diagram are).
- H10: the click on a curve is a mouse event made by the check inside the page, not a real mouse click.
- J3: links to other sites are not opened.
- K3: one narrower width (1100 px) and back; the phone layout is covered only by the screenshot.
- H11: one case (gradient echo 90°, TR 300 ms, five slices, no gap against a 100 % gap, middle slice).

No faults were found by these checks.

## Stage 2 sweep (built 2026-12-27)

The plan is `docs/superpowers/plans/2026-12-27-kspace-sweep.md`. Every combination is a page address in `tools/sweepcases.js`, so a failing one can be opened as it is.

**Numbers part** (`node --test kspace/sweep.test.js`, between 1 and 2 minutes on this computer, depending on whether it is on battery, part of every unit-test run): 414 combinations, 828 passes built. The section "Review of stages 2 and 3" below says what each rule does and does not cover.

| Rule | Limit | Worst measured | Result |
|---|---|---|---|
| 1. Every sample on a grid point | 1e-6 grid step | 1.5e-11 | holds in all 414 |
| 2. Every cell once, every slice in one pass | exact | exact | holds in all 414 |
| 3a. Drawn path in a read-out (91 one-slice combinations) | the larger of 0.05 grid step and 0.1 % of the box | 0.152 grid step at EPI matrix 256 (limit 0.256) | holds in 90; **one over: `?seq=EPI&matrix=64&fov=120&bw=3000`, 0.069 against 0.064** |
| 3b. Drawn path elsewhere | 0.25 % of the path's extent | 0.301 grid step = 0.116 % (SE, matrix 256) | holds in all 91 |
| 3c. Repeated shapes | same number of points; EPI turns the same shape to 1e-9 grid step | 1064 turns compared | holds |
| 4. No collisions, nothing outside its TR (2205 TRs, every slice block) | 1e-9 ms | none | holds in all 414 |
| 5. Image from the full scan is the phantom slice (78 combinations, matrix 32 and 64) | 1e-4 of the brightest pixel; half a scan differs by over 1e-2 | 9.6e-16; half a scan differs by at least 0.27 | holds in all 78 |

69 of the scans built carry a timing message (TE or TR too short, a gradient over the limit); the rules hold for what the page draws in those too.

**The one finding (the owner decided on 2026-12-27 to leave it as a known case; the page is not changed):** in the EPI turns of `?seq=EPI&matrix=64&fov=120&bw=3000` the drawn path is 0.069 grid step from the exact one; the limit agreed for read-outs is 0.064 (0.1 % of 64 steps). On the 560-pixel picture that is about 0.60 pixel against a limit of about 0.56 pixel, so nothing can be seen. The case is named in the test (`OVER_3A`) so the suite stays green without the limit being loosened: the test fails if any other case goes over, and also if this one stops going over.

**Browser part** (`node tools/smoke.mjs kspace-sweep`, about 2 minutes 20 seconds, left out of a plain run; `--full` runs every page and this): 40 combinations opened and filled. For each: no page error, the k-space picture and the image are not blank, the time slider reaches the end of the last TR, the strip has every slice with one selected, every red message says what is drawn. All 40 pass.

Every rule and every browser check was made to fail by breaking the page on purpose (15 changes, one of which is a harmless overlap that must still pass), then the file was restored.

What the sweep does not prove:

- Rule 5 uses the generated phantom, the stack's centre slice and one fixed set of tissue signals; it shows where the samples land, not the contrast.
- Rule 5 is checked with one slice. (This line used to say the same of rule 3, and that with several slices the page draws the same one-slice path. That was wrong: the page draws each slice's own part of the whole TR. Rule 3 now covers it, see the review below.)
- The browser part checks that pictures are not blank, not that they are right (stage 3).
- The table varies one group of settings at a time from the defaults; it does not cross every setting with every other.
- D2, the dot's position, is not part of the sweep.

## Stage 3 pictures (built 2026-12-27)

`node tools/smoke.mjs kspace --sheet` photographs 22 states of the page (23 pictures: one state is also taken at a width of 1100 px), listed in `tools/pictures.js`, and compares each with the approved picture in `tools/reference/kspace/`. It writes one sheet, `qc-out/<stamp>/sheet-kspace.html`, with any changed picture first, shown as reference, new picture and difference. `node tools/smoke.mjs --full` includes it. The run takes about one minute.

- A picture counts as changed if any pixel differs at all, or its size differs. (As first built, a pixel had to differ by more than 24 levels of 255 in a channel, so a faint change over a whole picture could pass; corrected after the review.) Five runs in a row gave identical files for all 23 pictures, so no tolerance is needed.
- The owner approved all 23 pictures on 2026-12-27, after looking at the sheet. Only the owner approves a reference.
- The comparison is skipped when `CI` is set (GitHub), because fonts differ there. A page showing BrainWeb is not photographed.
- The set is 6.6 MB (144 to 661 KB a picture).

Found during the owner's review: in the first sheet "EPI, mid-scan" showed the same state as "EPI, filled", and "Spin echo, mid-scan" had its cursor after the read-out. The fault was in the picture list (the time step is a fraction of TR, not milliseconds), not in the page; both were retaken inside the read-out before approval.

The comparison was made to fail by breaking the page on purpose, against a temporary reference, then the files were restored: text under Gss moved 3 px (all 23 changed), a larger dot on the path (18), water and fat swapped (5), curves drawn with 2 pieces instead of 8 (16, `epi-turns` the most). A missing reference is reported "new, not approved" and a stray one "left over".

What the pictures do not prove:

- They show that the page looks as it did when the owner approved it, in these 22 states only. A fault in a state that is not photographed is not seen.
- A fault that was already in a picture when it was approved stays approved.
- Motion (playback), hover text and anything below one pixel are not covered.
- `zoom-echo` is taken with the cursor outside the zoomed window; it shows the zoomed diagram and its labels, not the cursor in the echo.

## Review of stages 2 and 3 (2026-12-27)

A second reviewer (a fresh agent, given the code and the design, not the author's conclusions) read the stage 2 and 3 code. It found no fault in the page. It found checks that were narrower than their names and this document said. The owner asked for all of them to be fixed. No page file was changed.

What was wrong, and what the check does now:

| Finding | Before | Now |
|---|---|---|
| Rules 1 and 2 with several slices | Looked only at the one-slice sequence the page builds first, so 323 of the 414 cases re-checked about ten sequences | New tests measure the samples from the TR as played, with every slice's block: on the grid, on the labelled row, in a slice of this pass, and equal to the samples the scan lists (first and last TR of every pass, 1357 TRs). Every cell of every slice counted once from the TRs as played, every TR, for stacks of up to 5 slices (165 cases) |
| Rule 5 | Described as showing "where the samples land" | It cannot fail while rule 2 holds: it shows that the page's two reconstruction functions return the slice from a full k-space and not from half of one. Where the samples lie is rules 1 and 2. E1 stays **Partly** |
| Rule 3, several slices | Not checked; the stated reason was wrong | Each slice's part of the TR is drawn within the limits, starts and ends where its part does, holds its own read-outs, and the parts cover the TR without a gap (stacks of up to 5 slices, first pass, first and last TR: 697 parts) |
| Rule 3, end of the path | A path cut short passed | The path must run from the start of the TR to the end of the last gradient |
| Rule 3, the known EPI case | Excused at any size | Excused only up to 0.075 grid step (it measures 0.069) |
| Rule 3c | Skipped the first and last EPI turns | Every turn (1092 compared) |
| Dixon | The number of echoes was read from the samples, so a lost second echo passed | Two echoes are required whenever the sequence is Dixon |
| Two cases | `inv=DIR` with 3 slices: the page plays two inversions with one slice only, so these repeated other cases | Replaced by one inversion, 5 slices, 100 % gap; a new test requires every case to be built with the inversions and slices its address asks for |
| Browser sweep, red messages | Passed if a message was missing | The 7 cases that must show messages are listed with how each starts; the other 33 must show none |
| Browser sweep, length of the scan | Compared the page with itself | The number of TRs and the number of samples in the filled k-space are worked out from the address |
| Browser sweep and pictures, late anatomy | If Colin27 arrived after the steps, the page restarted the scan (not seen to happen) | Both wait for Colin27 before the steps |
| Picture comparison | A pixel had to differ by more than 24 of 255 | Any difference at all |
| Approving | Took a fresh set and saved it unseen | `--approve=<run>` saves the pictures of the run the owner looked at, and refuses unless a fresh set is the same, byte for byte |
| Pictures | `zoom-echo` showed line 0; `text-large` set the size without pressing A++; the sentence for `dixon-b0` named a scale that is not there | `zoom-echo` shows the centre line with the cursor in the echo; `text-large` presses A++; the sentence is corrected. The saved text size is cleared before every picture |
| Smaller | `--sheet --baseline` emptied the old baseline; `CI=false` skipped the comparison; an empty reference folder passed; a picture that could not be compared stopped the whole run | Refused; only `CI=true` or `1` skips; every picture is then "new, not approved"; reported for that picture |

Made to fail on purpose, then restored: a gradient 5 % too strong in the second slice block (the old rules 1 and 2 passed, the new ones failed); listed sample times moved by 0.01 ms; the path's end cut to 90 %; in the browser, one row dropped from the scan and the first red message removed (29 of 40 cases failed, each naming what was wrong); approving against a sheet with two different pictures (refused).

Still not covered, by the reviewer's findings:

- Rule 3 tests a copy of the page's two drawing calls, because `kspace/ui.js` draws and cannot be loaded in a unit test. If the page stopped calling them this way, only the picture `epi-turns` would show it. Closing this needs the path function moved out of `ui.js`, which is a page change.
- Rule 5 does not run the page's own image drawing; the pictures cover that.
- The larger stacks (8, 16, 32 slices) get the first and last TR in rule 1 and no check from the TRs as played in rules 2 and 3 (every TR of every stack takes over 2 minutes).
- `epi-turns`: each turn is about 10 pixels across, small for judging smoothness by eye.
- The links on the sheet point at `localhost:8000`, which works only if a server is running there.
- Page errors that arrive after a picture's last capture, and failed file loads, are not recorded by the picture run.
