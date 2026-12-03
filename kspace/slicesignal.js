// DOM-free: one slice's label signals and inversion residual for the k-space explorer, from the stack's cross-talk
// result (kspace/scan.js stackCrossTalk). The same engine output and the same formulas as the contrast simulator's
// middle slice (contrast/protocol.js), so the two pages agree; tested in scan.test.js.
import { computeModel } from "../contrast/physics.js";
import { labelSignals } from "../contrast/image.js";
import { irResidual } from "../contrast/protocol.js";
import { labelFactors, irShiftOf } from "../shared/crosstalk.js";

// Signal per phantom label (index = LABELS value) of one slice. p: the contrast model's parameters; slice: an entry of
// stackCrossTalk(...).slices, or null for a single slice. Without an inversion the neighbours scale each tissue's signal
// (cross-talk factor); with one inversion per slice they shift its longitudinal term (see physics.js flairSignal).
export function sliceLabelSignals(p, slice, inverted) {
  if (!slice) return labelSignals(computeModel(p), p);
  if (inverted) return labelSignals(computeModel(p, { irShift: irShiftOf(slice) }), p);
  const lut = labelSignals(computeModel(p), p), f = labelFactors(slice.factor);
  for (let i = 0; i < lut.length; i++) lut[i] *= f[i];
  return lut;
}

// How much of the nulled tissue this slice still shows: { tissue: "CSF" | "Fat", value, alone, added } as irResidual.
// The explorer has one "inversion" setting for FLAIR and STIR, so the tissue is the one this TI nulls better alone.
export function sliceResidual(p, slice) {
  const shift = slice ? irShiftOf(slice) : {};
  const csf = irResidual({ ...p, seq: "FLAIR" }, shift.CSF ?? 0), fat = irResidual({ ...p, seq: "STIR" }, shift.Fat ?? 0);
  return fat.alone < csf.alone ? fat : csf;
}
