# A live k-space for each slice in the explorer's strip (short design)

Status: built, merged and published 2026-12-24 (live at mriphysicsbench.com). Changed after this design: the limit is
12 slices (so 24 diagrams for Dixon), and with several passes the small k-spaces go to the slices of the pass shown.

## Why

With several slices, the k-space explorer shows one large k-space (two for Dixon) for the selected slice, but the blue
path and dot follow the gradients of every slice in the TR. While another slice plays, the dot moves over the selected
slice's data, so it looks as if the wrong slice is being filled. Colouring the other slices' path grey was tried and
rejected by the owner (2026-12-20). The owner wants each slice to have its own k-space, so the dot and the filling rows
always appear in the k-space of the slice that is playing.

## Decisions (the owner's)

- The large panels stay as they are, for the selected slice. Each slice's figure in the strip ("Slices in spatial order")
  gains a small live k-space; Dixon gets two per slice (echo 1, echo 2).
- At most about 12 small k-space diagrams: 12 slices for most sequences, 6 slices for Dixon.
- Above the cap, the slices nearest in position to the selected slice get the k-spaces (a window around it); the other
  slices keep their image thumbnail only. Selecting another slice moves the window.

## Behaviour

- Strip figure, top to bottom: image thumbnail (as today), small k-space, for Dixon a second small k-space, caption (as
  today). Clicking any part selects the slice, as today.
- A small k-space shows that slice's own samples taken so far (same colour map as the large panel) and, only while that
  slice is playing, its path and dot. "Playing" runs from the slice's excitation to the next excitation in the TR (or
  the end of the TR). For Dixon the path and dot are in the echo-1 k-space until midway between the two read-outs, then in
  the echo-2 k-space, the same rule as the large panels.
- The large panels draw the path and dot only while the selected slice is playing. At other times they show the
  samples and no dot. (One slice: no change.)
- Every strip figure of the slice that is playing gets a "playing now" marker (an outline in a colour different from
  the selection outline), including slices outside the window, so it is always clear which slice the scanner is on.
- Window: with N slices and a cap of c slices (12, or 6 for Dixon), if N ≤ c every slice has a k-space. Otherwise the
  window is c consecutive slices in position, centred on the selected slice and shifted to stay inside 1..N.
- Several concatenations: a TR plays one pass, so the k-spaces of the other passes' slices stand still (filled if their
  pass is done, empty if not started), as their thumbnails already do.
- One slice: the strip stays hidden, as today.
- The caption under the strip gains one sentence saying what the small k-spaces are and, when the window applies, that
  only the slices nearest the selected one have them.

## My calls (not the owner's; say if any is wrong)

- The small k-spaces show the slice's k-space at the full matrix, not the 64 x 64 centre the image thumbnails use, so
  the rows fill at the same moments as in the large panel. They are computed only for the slices in the window, once
  each, and kept. This is the main cost, and the reason the cap helps.
- Small k-spaces are the width of the thumbnails (112 px).
- No per-slice path detail beyond a thin line and a dot; the ramps and the curved prephase are read in the large panel.

## Approaches considered

1. Small k-spaces in the strip, large panels kept (chosen by the owner).
2. A grid of equal k-spaces replacing the large panels: equal treatment, but the path detail is lost beyond about four
   slices and the large image has to shrink. Rejected by the owner.
3. Grey path and dot with a slice label in the large panel: built, seen live, rejected by the owner.

## Not included

- Resizable panes; any change to the large image, the Dixon buttons, or the thumbnails' window and level.

## Left to the builder

- How the per-slice k-spaces are cached and drawn fast enough that playback stays smooth at 12 slices and matrix 256
  (for example, an off-screen picture of each finished k-space, revealed by the mask).
- Pure helpers with tests first: the window (which slices get a k-space) and which slice is playing at time t.
- Page checks: tile counts at and above the cap for GRE and Dixon; the dot appears only in the playing slice's
  k-space; the large panel has no dot while another slice plays; the window follows the selection.
