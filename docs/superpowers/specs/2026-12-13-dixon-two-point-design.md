# Two-point Dixon in the contrast simulator (Dixon stage 1): design

Date: 2026-12-13. Status: waiting for the owner's approval. Nothing is built yet.

Order agreed with the owner on 2026-12-13: this stage (contrast simulator), then the k-space explorer (stage 2), then
the digital liver phantom, then IDEAL / six-point Dixon. DIR with several slices is on hold. The ask-the-simulator
assistant follows Dixon.

## Intent

Teach water–fat separation as a pulse sequence. A student should come away able to say why the two echo times are what
they are at a given field strength, what the four images show, and why the simple method fails where B0 is not uniform.
That failure is the reason IDEAL exists, so this stage has to show it.

## What the student sees

1. A new sequence choice on the contrast simulator, "Dixon (2-point GRE)": a 2D gradient echo that reads two echoes
   after each excitation.
2. Two echo times, "TE opposed-phase" and "TE in-phase", set automatically from the field strength and the bandwidth,
   and shown as numbers. With "Set automatically" unticked the student sets them by hand and sees what a wrong pair does.
3. Four images of the current slice: in-phase, opposed-phase, water and fat. One is shown large; the other three are
   small beside it, and a click swaps which is large. In the head phantom: the opposed-phase image has a thin dark
   outline wherever fat meets other tissue; the water image shows brain, CSF and muscle; the fat image shows scalp fat,
   marrow and the fat round the eyes.
4. A "one voxel" plot: signal against TE for a voxel that holds both water and fat, with a "Fat fraction" slider
   (0 to 100 %). The curve dips at each opposed-phase time and recovers at each in-phase time; dots mark the two echoes.
   This is where the mixed-voxel lesson is taught, since every head-phantom voxel is one tissue.
5. A switch "B0 non-uniformity" with a strength slider in Hz. When on, a fifth small image shows the B0 map: smooth,
   strongest above the nasal sinuses and near the ear canals. As the strength rises, water leaks into the fat image and
   fat into the water image in those regions; at a large enough offset the two swap.
6. A note under the images that says what the simple method assumes, and that scanners add a B0 phase correction (which
   fails in its own way) or use more echoes (IDEAL).

## Goals, non-goals

- Goal: the echo times follow from one number, the fat–water frequency difference at the chosen field.
- Goal: with any other sequence chosen, the contrast simulator behaves exactly as today.
- Non-goals for this stage: the k-space explorer (stage 2; the "Open in k-space explorer" link is hidden for Dixon with
  a note); a liver or any mixed-tissue phantom; IDEAL, fat-fraction maps, R2* correction; a multi-peak fat spectrum;
  B0 phase correction; the chemical-shift displacement of fat along the read-out direction (not modelled anywhere on
  the page today); two echoes acquired in separate TRs; 3D Dixon (VIBE).

## Approaches

1. **Complex signal per echo (chosen).** For each echo, each pixel's signal is the sum over the tissues in it of
   magnitude × a phase factor from fat's frequency and from the B0 map. The two complex images are then combined. The
   leak and the swap come out of the arithmetic; nothing is drawn by rule. It reuses the page's slice sampling, which
   already gives each pixel its tissue fractions.
2. **Separate water and fat images, added and subtracted.** Less code, but the B0 failure and the dark outline would
   have to be painted on, so the page would not be showing why they happen.
3. **Bloch simulation per voxel.** Exact, far slower, and it adds nothing a gradient echo's closed-form signal lacks.

## How it works (my calls unless marked)

**Fat frequency.** One peak, 3.5 ppm below water: Δf = 3.5e-6 × 42.577 MHz/T × B0 (about 224 Hz at 1.5 T, 447 Hz at
3 T). Fat and water are in phase at TE = n / Δf and opposed at TE = (n + ½) / Δf.

**Timing.** Today's GRE has a fixed minimum TE of 7 ms and a bandwidth range of 50–500 Hz/px, and neither allows a
Dixon pair at 3 T (opposed-phase 1.12 ms, in-phase 2.24 ms). For Dixon:
- minimum first TE = a fixed overhead (short RF pulse and gradient ramps, about 0.7 ms) + half the read-out
  (500 / bandwidth, in ms);
- minimum spacing between the two echoes = one read-out (1000 / bandwidth) + about 0.3 ms to reverse the gradient;
- the bandwidth slider runs to 2000 Hz/px for this sequence, and the Dixon default bandwidth is the lowest that allows
  the first opposed/in-phase pair at the chosen field;
- "Set automatically" picks the earliest opposed-phase and in-phase times that satisfy both limits, in whichever order
  comes first. If the student lowers the bandwidth, the pair moves later and further apart, and the page says so.
- A hand-set pair that breaks a limit shows the page's usual error message. TR must cover the second echo.

**Signal.** Per tissue, today's spoiled-GRE magnitude at that echo's TE (T1, T2*, proton density, flip angle). Fat's
signal is multiplied by exp(−i 2π Δf TE). Every pixel is multiplied by exp(−i 2π ΔB0(r) TE).

**B0 map.** A procedural function of position in the head's coordinates: a few smooth blobs (above the frontal and
sphenoid sinuses, at each ear canal) plus a gentle ramp for an imperfect shim. The slider sets the peak in Hz at the
current field; changing the field keeps the map's shape. Default: off; when switched on, a peak that gives a visible
leak but not a swap.

**Noise.** Independent complex noise on each echo at the page's noise level, before combining. Water and fat then gain
√2 in SNR from the averaging, as on a scanner.

**Reconstruction (the original two-point method).** Remove the in-phase image's phase from both echoes, then
water = |IP + OP| / 2 and fat = |IP − OP| / 2. With a B0 offset δ the opposed-phase echo carries an extra phase
2π δ ΔTE, so a water pixel of signal W appears as W |cos(π δ ΔTE)| in the water image and W |sin(π δ ΔTE)| in the fat image:
equal in both at δ = 1 / (4 ΔTE), a full swap at δ = 1 / (2 ΔTE). For the
adjacent pair that is 224 Hz and 447 Hz at 3 T. (Correction to what I told the owner in conversation: the full swap for
the adjacent pair is at the whole fat–water frequency, about 447 Hz at 3 T; at half of that the pixel shows equally in both images.)
A pair further apart swaps at a smaller offset, which is the reason to prefer high bandwidth.

**Rest of the page.** The signal and SNR bars and the contrast curves use the in-phase echo, and say so. The schematic
sequence diagram shows the two read-out lobes and both TEs. Slices, gap, concatenations and cross-talk follow GRE, with
the slice block long enough for the second echo. Fat saturation is hidden for Dixon. The address carries the new
settings.

## Tests (written first)

- Fat frequency and in-phase / opposed-phase times at 1.5 T and 3 T against hand-calculated values.
- Automatic echo times: both limits respected; the adjacent pair at the default bandwidth; a later pair at low
  bandwidth; sensible values at 0.064 T and 11.7 T (no NaN, TE within TR or a clear error).
- One voxel: at fat fraction 0 and 100 % no oscillation; at 50 % a null at the opposed-phase time apart from T2*
  differences; the plot's values equal the image pipeline's for a pixel of the same mix.
- Reconstruction with a uniform B0: pure water and pure fat pixels separate exactly; a 30 % fat pixel returns 70 / 30
  within the T2* difference; offsets of 1 / (4 ΔTE) and 1 / (2 ΔTE) give the equal split and the swap.
- B0 map: zero when off; peak equals the slider; smooth (bounded gradient); same shape at two field strengths.
- Every existing unit test and page check passes unchanged with another sequence selected.
- Page checks: choosing Dixon shows four images and the one-voxel plot; the echo-time numbers change with the field;
  the opposed-phase image is darker than the in-phase image at a fat boundary; switching B0 on shows the map and
  raises the fat image's signal in the frontal brain; the explorer link is hidden; no console errors.

## Left to the builder

Element ids, layout details at narrow widths, exact wording of notes, the blob positions and widths of the B0 map,
caching. Check before building: that the generated phantom and Colin27 share one coordinate frame (so one B0 map fits
both); where fat's T2* values in `contrast/tables.js` come from (they set the one-voxel curve's decay; the owner's
recheck of provisional tissue values is still open).

## Also in this branch

`docs/roadmap.md`: the order is corrected (DIR on hold; Dixon stage 1, stage 2, liver phantom, IDEAL; then the
assistant), and this stage is recorded when built.
