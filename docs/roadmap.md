# Roadmap

Recorded 2026-11-01; order agreed 2026-11-04 (basic ideas first). Nothing here starts without the user's go-ahead.

**Done:** the k-space explorer (`docs/kspace-module-plan.md`, phases 1–7, including inversion recovery, TR up to
12 s and 2D multi-slice imaging).

0. **Head phantom realism (procedural, option A, chosen 2026-11-03)** — **done (commit b5216e2).** The phantom stayed generated in code, so it still works at any slice and resolution and
   keeps its seeds and lesions; it now looks anatomical:
   - a brain outline with frontal and occipital poles and temporal lobes;
   - a cortical ribbon of even thickness that follows the gyri;
   - curved lateral ventricles and a third ventricle;
   - the corpus callosum, caudate, putamen and thalamus;
   - a folded cerebellum and a brainstem;
   - a better skull, scalp, face and neck;
   - partial-volume edges.
   It came first because multi-slice and 3D show much more of the phantom.
1. **Multi-slice imaging** — project 1 **done** (2026-11-05; design `docs/superpowers/specs/2026-11-05-multislice-protocol-design.md`,
   building on the explorer's 2D part in `docs/superpowers/specs/2026-11-04-multislice-design.md`). The contrast simulator is
   now the multi-slice protocol page: 1–32 slices, slice gap, order (interleaved or sequential), concatenations (Auto or a
   number, included in the scan time), cross-talk from Bloch-simulated slice profiles (toggle "Include cross-talk"), a TR
   timeline strip and slice-stack planning lines. bSSFP is acquired slice by slice; DWI and single-shot EPI are timed at an
   EPI readout bandwidth of at least 1500 Hz/px; MPRAGE (3D) has no slice controls; DIR stays single-slice.
   - Project 2, multi-slice inversion recovery. Stage 1 built 2026-12-03 (contrast page, FLAIR and STIR): one inversion
     per slice on a regular interleave, an inversion-thickness control (2× for FLAIR, 1× for STIR), the neighbours'
     inversions simulated with their own slice profiles, a residual CSF / fat read-out, and a TR strip with inversion
     marks and read-outs. The need for 2 concatenations in FLAIR comes out of the simulation. Design:
     `docs/superpowers/specs/2026-12-03-multislice-ir-design.md`; physics reference:
     `docs/2d-flair-concatenations-reference.md`. Stage 2 built 2026-12-03 (k-space explorer): "One inversion" works
     with several slices, the to-scale diagram and playback show the interleaved inversions and read-outs, every slice
     thumbnail shows its residual CSF or fat, and the link from the contrast page carries the stack (design:
     `docs/superpowers/specs/2026-12-03-multislice-ir-explorer-design.md`). DIR with several slices: on hold (owner, 2026-12-13).
     Not modelled: CSF inflow, adiabatic inversion pulses, SAR.
2. **3D imaging** — a second phase-encode axis (partition encoding along z): a 3D k-space volume, the scan-time and SNR
   trade-off against 2D, slab-selective excitation, and slab-edge wrap. Links to MPRAGE in the contrast simulator,
   which is 3D in practice.
3. **Non-Cartesian trajectories in the k-space explorer** — radial first, then spiral and PROPELLER, as new sequence
   builders on the event model. Needs a gridding / non-uniform FFT reconstruction (`shared/gridding.js`). Teaching points:
   radial motion robustness, spiral speed and off-resonance blurring, PROPELLER blade rotation and motion correction.
4. **Parallel imaging page (SENSE, then GRAPPA)** —
   - receive-coil sensitivity maps from the coil module's Biot–Savart fields (a ring of loops around the phantom);
   - undersampling from the acquisition plans (every Rth line, plus fully sampled centre lines for GRAPPA), in 2D or
     across both phase-encode axes of 3D;
   - folded images at acceleration R, SENSE pixel-wise unfolding with the coil maps, GRAPPA k-space line synthesis from
     the centre lines, and g-factor maps showing where the SNR penalty falls.
   - Vendor names: SENSE (Philips; Siemens mSENSE, GE ASSET), GRAPPA (Siemens; GE ARC).
5. **Compressed sensing** — random variable-density undersampling (best across the two phase-encode axes of 3D) and an
   iterative sparsity-enforcing reconstruction (e.g. wavelet soft-thresholding / FISTA) at 128 × 128 in the browser;
   show iterations removing noise-like aliasing. Vendor names: Siemens Compressed Sensing, GE HyperSense, Philips
   Compressed SENSE.
6. **Pulse-sequence designer** — see `docs/sequence-designer-idea.md`; draws on everything above.

Alongside 4–5: an acceleration-factor control in the contrast simulator (scan time ÷ R, SNR ∝ 1 / (g √R), matching
artifacts).

## Backlog (not ordered, not started)

- **Ask-the-simulator assistant (every page)** — added 2026-12-03. Order changed by the owner on 2026-12-13: DIR with several
  slices is on hold; Dixon comes next (contrast simulator, k-space explorer, liver phantom, IDEAL), then this assistant.
  - Aim: a student should never have to struggle to work out why a diagram or number looks the way it does for the
    current settings. On any simulator page they can ask a built-in assistant, and the answer refers to the exact
    settings and results on that page at that moment.
  - Requirements from the owner: reasonably smart, but frugal with context and tokens (a Claude model such as Sonnet
    is the first idea).
  - Known constraints: the site is static, so the API key cannot be in the page; a small server-side proxy with rate
    limits is needed. Each page would hand the assistant a compact summary of its settings and computed values, not
    the whole page. The earlier "Explain contrast" feature of the retired Streamlit app is the starting point.
  - Not designed yet: cost limits and who pays, abuse protection, what each page sends, how answers are kept accurate.

- **Other languages (every page)** — added 2026-12-05. No place in the order yet.
  - Aim: the site should not assume that every visitor reads English fluently. A visitor can switch the text to
    another language: the whole site, one page, or one area of a page.
  - First thoughts, not agreed: the text sits in several places (HTML, strings built in JavaScript, plot axes, the
    sequence diagrams, hints, the explainers), so the first step is moving it into one string table per language.
    Translations of physics terms need checking by a physicist who speaks the language. Text length changes the
    layout, so each language needs page checks. The language choice should be kept in the address and remembered.
  - Not designed yet: which languages first, who checks the translations, how translations are kept up to date when
    the English text changes, whether the assistant answers in the chosen language.

- **Real-subject phantom option (OpenNeuro)** — added 2026-11-03.
  - A "Phantom: generated / real subject" switch, with the procedural phantom kept as the default.
  - Source: a healthy adult's 1 mm 3D T1 (plus T2 if available) from a CC0 OpenNeuro dataset, segmented offline
    (SynthSeg, FSL FAST or FreeSurfer, or segmentations shipped with the dataset) into the phantom's labels. The
    labels are stored as a compact file of a few MB.
  - Risks:
    - each dataset's licence must be checked, and the DOI cited;
    - scans are defaced and often neck-cropped, so the subject is for brain views only;
    - the anatomy is fixed (no seeds, no sub-voxel slices, lesions would need painting);
    - segmentation errors are inherited;
    - load size if several subjects are added.
  - Start with a one-subject pilot. First step: research two or three candidate datasets for licence, size and
    segmentations.
- **BrainWeb phantom option** — built 2026-11-07, local data only.
  - A "Phantom: Generated / BrainWeb" choice on the phantom viewer, contrast simulator and k-space explorer, shown
    only when `data/brainweb/` is present (made by `tools/prepare-brainweb.mjs`).
  - Pending: BrainWeb's permission to redistribute. Until it is granted `data/brainweb/` stays uncommitted, so the
    hosted site offers only the generated phantom.
  - Related to the OpenNeuro item above: BrainWeb is the simpler first source of a real-anatomy phantom (the labels
    are provided, no segmentation needed).
- **B1(t) on the Bloch signal plot** — added 2026-11-17, **built 2026-11-30** (an orange "B1 (µT)" line on a
  right-hand axis; `b1Trace` in `bloch/labframe.js`). The idea was: draw the RF envelope B1(t), with its sign, as a line on the
  Bloch page's signal plot (beside Mx, My, Mz), so a sinc's negative side lobes are visible: B1 points along −x during
  them, and the flip angle "so far" goes negative before the main lobe. Prompted by the owner asking why B1 flips from
  −x to +x early in a sinc pulse. The Pulse shape hint now explains the side lobes in words.
- **SAR (specific absorption rate) estimate** — added 2026-11-20; planning started, not designed. The owner's idea:
  while a sequence plays, students see an estimate of SAR for the tissue in view, and can also look up SAR for other
  tissues, including ones the phantom does not image.
  - Found so far: nothing computes SAR yet. The Bloch page has each pulse's exact B1(t), TR and repetitions; the contrast
    page has scanner-like protocols (field, flip angles, echo-train length, slices, TR), which are what drive SAR on a
    scanner; the coil and tuning pages use one tissue conductivity (0.5 S/m, `tuning/tuning.js`).
  - "Other tissues" needs no images: local SAR depends on a tissue's electrical conductivity and density (and the local
    E field), not on T1/T2, so it can come from a table of published conductivities at each field's Larmor frequency.
  - Two kinds of SAR to choose between: the single whole-body or head average a scanner displays (from RF power and
    patient weight) and per-tissue local SAR (real physics, not shown on scanners).
  - Open question to resume with: what should a student understand or be able to do after using it? That decides the
    page (Bloch, contrast, or both) and which kind of SAR to show. Related: the paused B1 + E field panel for the Bloch
    page.
- **Bloch 3D view: keep the camera when switching from Orbital rotation to Pan** — reported 2026-11-25, **fixed
  2026-11-29.** Cause: Plotly saves a rotated camera into the layout object the 3D scene was created with, but the shared
  `draw()` gives Plotly a new layout object on each redraw, so a tool change redrew from the old camera. `shared/plot.js`
  now saves the camera into the current layout after each 3D interaction; the Bloch page check covers it.
- **Dixon water–fat imaging, then IDEAL (multi-echo)** — added 2026-11-29. Next in the order (owner, 2026-12-13). Stage 1
  (two-point Dixon on the contrast simulator, head phantom, a one-voxel fat-fraction plot, a simple B0 map) is built on
  branch `dixon` and merged 2026-12-13: `docs/superpowers/specs/2026-12-13-dixon-two-point-design.md`.
  Stage 2 (the k-space explorer plays the two echoes: two k-spaces, one image with In-phase / Opposed-phase / Water / Fat
  buttons, B0 non-uniformity, 3 T only) was built on branch `dixon-explorer`, **merged and published 2026-12-24**
  (live at mriphysicsbench.com): `docs/superpowers/specs/2026-12-13-dixon-explorer-design.md`. Published with it:
  with several slices the explorer's strip shows a small live k-space for each slice (two for Dixon; for at most 12
  slices: the ones nearest the selected slice, or with several passes the slices of the pass shown), and the large
  k-space shows its path and dot only during its own slice's part of the TR:
  `docs/superpowers/specs/2026-12-21-per-slice-kspace-design.md`. With several concatenations, Play can carry on
  through every pass (`docs/superpowers/specs/2026-12-22-play-through-passes-design.md`), Reset is labelled
  "Reset pass" and a "Restart scan" button goes back to the first TR of pass 1. Each ADC box in the diagram shows its
  own slice's echo on one scale for the TR, and the k-space path is drawn from the gradients' exact corner times, so
  every turn of the EPI zigzag has the same shape. With stage 2, both pages take the echo times from the to-scale
  two-echo builder (`dixonEcho` in `shared/sequence.js`, 1 ms excitation pulse): at 3 T the default pair is in-phase
  2.24 ms then opposed-phase 3.36 ms at about 1400 Hz/px, and the contrast page shows the builder's gradient-limit errors.
  Later refinement: the chemical-shift displacement of fat along the read-out direction (opposite in the two echoes,
  because the read-out gradient is reversed) is left out. Then the liver phantom, and IDEAL.
  The owner wants these as pulse sequences, in this order:
  1. **Basic (two-point) Dixon:** an in-phase and an opposed-phase echo. Water and fat precess at slightly different
     frequencies (about 3.5 ppm apart: roughly 220 Hz at 1.5 T, 440 Hz at 3 T), so at some TEs they add and at others they
     cancel. Water ≈ (in-phase + opposed-phase) / 2 and fat ≈ (in-phase − opposed-phase) / 2, giving water-only and
     fat-only images. Teaching points: why the TEs depend on field strength, and what goes wrong when B0 is not uniform.
  2. **IDEAL and the general multi-echo (six-point) Dixon chemical-shift sequence:** the modern version. It acquires
     several echoes at unequal spacings and fits water, fat and the B0 field map together by least squares, so
     off-resonance no longer breaks the separation. The owner's wording: "IDEAL, or a general 6-pt Dixon chemical shift
     sequence". Six echoes also allow a fat-fraction map and R2* correction. Vendor names to confirm before writing any
     page text: GE IDEAL / IDEAL-IQ, Philips mDIXON, Siemens Dixon (VIBE and quantitative variants).
  - What the simulators already have: a fat tissue and fat suppression in the contrast simulator (`contrast/physics.js`),
    event-list sequences and echo-train timing in `shared/sequence.js`, and the Fourier and sampling pages.
  - Open questions for when planning starts: which page it belongs on (contrast simulator or k-space explorer); where
    fat comes from in the head phantom (the Colin27 labels may not include fat); whether fat needs a multi-peak spectrum or
    one peak is enough for teaching; and whether a B0 field map is simulated so students see the failure of two-point
    Dixon.
- **HASTE / SSFSE (single-shot fast spin echo)** — added 2026-11-30; not designed. The owner wants this as a pulse
  sequence. One excitation followed by a long train of refocusing pulses fills all of k-space (about half of it, plus
  a few lines past the centre) in a single TR, so a slice takes a fraction of a second and motion freezes. Names by
  vendor, to confirm before writing any page text: HASTE (Siemens, half-Fourier acquisition single-shot turbo spin
  echo), SSFSE (GE, single-shot fast spin echo), SSH-TSE / single-shot TSE (Philips).
  - Teaching points: why the effective TE is so long and T2 weighting heavy (CSF bright, the classic MRCP and fetal
    look); T2 decay across the train blurs the image (the same filter the echo-train blur already shows for FSE); why
    half-Fourier is needed (a full train would be too long) and what it costs in SNR (√ of the fraction acquired) and in
    artefact; SAR from the many refocusing pulses (links to the SAR entry above); sensitivity to flow and B0 compared
    with EPI.
  - What the simulators already have: FSE with echo-train length and an effective TE in the contrast simulator
    (`contrast/physics.js`), partial-Fourier fraction in the model, echo-train blur (`contrast/echotrain.js`), k-space
    row order and event-list sequences in the k-space explorer (`kspace/scan.js`, `shared/sequence.js`), and a
    single-shot EPI for comparison.
  - Open questions for when planning starts: whether it is a new sequence choice or FSE with ETL equal to the number of
    phase lines; how a very long ETL is limited (echo spacing, SAR, T2 decay); whether the refocusing flip angle is
    reduced (variable flip angle) as real scanners do; and which page shows it first (contrast simulator or k-space
    explorer).
- **Signal phase display (Bloch page first)** — added 2026-11-30; not designed. The owner wants students and sequence
  developers to see the phase of the MR signal as well as its magnitude. Why it matters: a CPMG echo train only works
  because the refocusing pulses are 90° out of phase with the excitation, which keeps the echoes' phase constant; a
  non-CPMG fast spin echo has to manage the phase itself or the echoes interfere. The owner's wording: "visualize the
  phase of the MR signal in addition to the magnitude, either in the Bloch simulator or in other aspects of the whole
  MRI simulator".
  - What the Bloch page shows now: Mx, My, Mz and the |Mxy| envelope as lines, and the 3D vectors (where phase is the
    direction of the transverse arrow). It has no phase line and no readout of the phase angle. The RF phase is a single
    control, and the spin echo program sets the refocusing pulse to that phase + 90° (`bloch/program.js`).
  - Ideas to choose from when planning starts: a phase line, arg(Mxy), beside the magnitude on the signal plot; a
    polar (phasor) view of the mean signal and of each isochromat; a per-pulse RF phase list so students can run CPMG
    (refocus at 90°) and non-CPMG (refocus at 0°, or phase cycled) trains and compare the echoes; the same
    comparison for a repeated-refocusing echo train (links to the HASTE / SSFSE entry).
  - Open questions: the Bloch page has a spin echo but no multi-echo train, so a train program may be needed first;
    the phase of a mean over spread isochromats is undefined when they cancel, so the display must say so; and
    whether "other pages" means a phase image on the contrast and k-space pages (phase of the reconstructed image,
    k-space phase) as well. Related: the B1(t) line entry above, which shares the signal plot.
- **Digital liver phantom** — added 2026-11-29; not designed. A body-section phantom for the Dixon and IDEAL sequences
  (see that entry), used like the head phantom: the anatomy is stored as tissue labels and the simulator generates the
  signal, so no contrast is baked in. Two ways to get the anatomy, to decide between when planning starts:
  - **Procedural** (labels as a function of position, like the generated head phantom): liver, spleen, kidneys, vessels,
    stomach and bowel, muscle, subcutaneous and visceral fat, with a fat-fraction map (so fatty liver can be switched
    on), a B0 field map and R2* per tissue. Always licence-free, works at any slice and resolution.
  - **Real anatomy** from a segmentation set under CC BY (TotalSegmentator MRI or AMOS), as Colin27 is used for the head.
    Both still need checking: whether liver is labelled, which sequences they hold, and the licence text itself.
  - **Data search, 2026-11-29:** the free liver MRI sets found so far either restrict modification or commercial use, or
    state no licence, so none is cleared for use. Nothing was downloaded. Never commit downloaded data without the owner
    confirming its licence (the BrainWeb rule).
- **Colin27 phantom: stray material above the head** — found 2026-12-23, paused by the owner; nothing changed. Above about
  100 mm (the scalp top) the label file `data/colin27/colin27_labels_0.5mm.u8.gz` holds a flat band of "muscle" and "fat"
  labels almost as wide as the volume, up to the top of the file (112 mm). It is not anatomy (probably padding or a head
  support that the atlas's classification labelled), and the simulator gives it signal: with 32 slices and 191 mm coverage,
  slice 32 of the k-space explorer shows a horizontal streak with every sequence. Not yet looked at on the head phantom and
  contrast pages, which use the same data. Options when it is picked up: (1) set everything outside the head above the
  scalp top to air (read `data/colin27/LICENSE` first: is a modified copy allowed, and how must it be marked);
  (2) keep slices from being placed above the head; (3) explain it in the anatomy note. Related: slices in air (the
  bottom of a tall stack) are acquired but stay empty. Built 2026-12-28 for the k-space explorer (branch `kspace-middle-slice`): the
  middle slice is shown until the visitor picks one, and a selected slice without tissue says "No tissue in slice n".
