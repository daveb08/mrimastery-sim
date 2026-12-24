# k-space explorer: play through every pass (short design)

Status: built, merged and published 2026-12-24 (live at mriphysicsbench.com). Added afterwards: a "Restart scan"
button (back to the first TR of pass 1), and Reset is labelled "Reset pass" when there are several passes.

## Why

With several concatenations the page plays one pass, the one that holds the selected slice, and stops. A scanner
runs the passes one after another. The owner wants the visitor to choose: stop at the end of each pass (today), or
carry on through every pass.

## What the visitor sees

- A control beside the Speed menu, shown only when there is more than one concatenation:
  "At the end of a pass" with two choices, "stop" (default, today's behaviour) and "continue to the next pass".
- With "continue", when the last TR of a pass ends, the page selects the first slice played in the next pass, as if
  the visitor had clicked it, and keeps playing. The large panels, the diagram, the pass note and the strip all
  switch to that pass; the pass just finished shows as done. Playback stops at the end of the last pass.
- Pressing Play at the very end of the last pass (with "continue") starts again from pass 1, TR 1.
- Pressing Play in the middle of a scan continues from where it is, in whichever pass is shown.

## Decisions

- Owner, 2026-12-22: at a pass boundary the selection moves to the next pass's first slice (not: stay on the
  finished slice with frozen large panels).
- Mine: the option changes Play only. Fill all, Reset, the TR box and Previous/Next TR keep working within the pass
  shown, as now. The clock keeps counting TRs within the pass.
- Mine: the choice is kept in the page address (`passes=all`), like the other settings; absent means "stop".
- Mine: "first slice of the next pass" is the first one played in that pass (acquisition order), so the playing
  slice and the selected slice agree at the start of the pass.

## Approaches considered

1. Reuse slice selection at the boundary (chosen). Selecting a slice in another pass already rebuilds the page for
   that pass and marks earlier passes done; this is tested. The new code is the control, the boundary step and the
   restart rule.
2. Build one long scan holding every pass. Larger change to `scan.js`, the TR counter, Fill all and the strip, for
   the same picture on screen.
3. Keep the selection and freeze the large panels. Rejected by the owner.

## Not included

A TR counter across passes; Fill all across passes; any change with one concatenation.

## Checks to add (page checks)

- 6 slices, 2 concatenations, "continue", fastest speed: playback ends in pass 2 with every small k-space full and
  the selected slice in pass 2.
- Same with "stop": playback ends in pass 1, pass 2 slices "not started" (today's behaviour, unchanged).
- One concatenation: the control is hidden.
- Reload with `passes=all` in the address: the choice is kept.
- Play at the end of the last pass with "continue": restarts in pass 1.
