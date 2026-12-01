# B1(t) line on the Bloch signal plot: design

Approved by the owner 2026-11-30. A small change.

## Why

A student asked why B1 points along −x and then +x early in a sinc pulse. The answer (the sinc's negative side lobes)
is only in a hint. The signal plot shows what the magnetization does but not the field that drives it; RF pulses are
shaded bands with no shape.

## What

One new line on the Bloch page's signal plot, named "B1 (µT)":

- the pulse envelope in µT, signed, along the pulse's own axis (the RF phase direction), so a sinc's side lobes are
  below zero;
- zero between pulses;
- on a second y-axis on the right-hand side, titled "B1 (µT)", symmetric about zero so its zero lines up with the
  magnetization axis's zero;
- shown by default; a click on its legend entry hides it, like every other line;
- the same in the rotating and the lab frame (in the lab frame the true B1 oscillates at the Larmor frequency, far too
  fast to draw);
- sampled at every simulation frame inside a pulse, whatever decimation the other lines use, so a 0.5 ms pulse in a
  long TR keeps its shape when the student zooms in.

## Not included

The RF phase (it stays in the 3D view, where the B1 arrow shows it), separate B1x and B1y lines, and any change to
the simulation itself.

## Approaches considered

1. **Second axis in µT (chosen).** Keeps the real value; costs a right-hand axis.
2. Scale B1 to fit the −1 to +1 magnetization axis. No second axis, but the µT value is lost.
3. A separate small plot under the signal plot. Clearest, but takes height the page does not have.

## How

- A pure function in a DOM-free module (`bloch/bloch.js` or `bloch/program.js`) returns B1(t) in µT for a list of
  events and their frame indices, with a unit test first: a rectangular pulse is flat at its B1; a sinc is negative in
  its first and last eighth and its area gives the flip angle; delays are zero; a 180° pulse of the same duration has
  twice the amplitude of a 90°.
- `bloch/ui.js` adds the trace and the `yaxis2` layout.
- A page check in `tools/smoke.mjs`: with the sinc shape, the plot has a "B1 (µT)" trace whose minimum is below zero.

## Left to the builder

Colour (the 3D B1 arrow's orange, `COLORS.b1`), line width, margins for the new axis, and the exact µT range.
