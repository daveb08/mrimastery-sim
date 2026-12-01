# Fixed brightness scale for the k-space explorer's image: design

Approved by the owner 2026-11-30. A small change.

## Why

The "Image from the samples taken so far" panel re-stretches its grey scale on every frame
(`autoWindowLevelObject(rec)` in `drawRecon`, `kspace/ui.js`). The weak image made from the outer lines alone is
stretched to full brightness, so the jump when the centre line (ky = 0) arrives looks larger than it is. The jump is
real physics (the centre row holds about half of the k-space energy); the stretching exaggerates it.

## What

- A checkbox beside the image panel: "Keep brightness fixed (scale of the finished image)". **Unticked by default.**
  (First built ticked by default; the owner changed it after the preview on 2026-12-01: with the box ticked the image
  stays dark for most of the scan, and students think nothing is being reconstructed.)
- Ticked: every frame is drawn with the window and level of the complete image (every line acquired) of the slice
  shown. The first lines look nearly black until the centre of k-space is acquired; that is the honest picture.
- Unticked: today's behaviour (the scale is re-fitted on every frame).
- A hint on the checkbox (`shared/hint.js`) explains the two modes in one or two sentences.
- The fixed window is recomputed whenever the scan, the phantom or the selected slice changes, not on every frame.
- If the complete image is all zero (a slice in air), the panel is black, as now.

## Not included

Manual window and level controls, and any change to the slice thumbnails (they already share one window).

## Approaches considered

1. **Window and level of the complete image (chosen).** One reconstruction per scan; the last frame looks exactly as
   it does today.
2. A fixed window from the phantom's tissue signals. No extra reconstruction, but it would not match the final image
   when noise, partial Fourier or cross-talk change it.
3. Manual sliders. More to learn, and not what was asked.

## How

- The choice of window is a pure function with a unit test first (in `contrast/kspace.js` beside
  `autoWindowLevelObject`, or in a k-space module): given the partial and the complete reconstruction and the mode, it
  returns the window and level; fixed mode ignores the partial image.
- `kspace/ui.js` keeps the complete image's window per scan and slice, and `drawRecon` uses it when the box is ticked.
- The checkbox must not sit on a slider's row (the rule in CLAUDE.md).
- A page check in `tools/smoke.mjs`: with the box ticked and only the first few lines acquired, the image's mean grey
  level is well below the finished image's; unticked, it is not.
- The smoke baseline screenshot of the k-space page changes; the owner looks at the preview before the baseline is
  re-saved.

## Left to the builder

The checkbox's exact place and wording of the hint, and where the cached window lives.
