// Event-list pulse sequences in real units (ms, mT/m, mm), built from imaging parameters within scanner limits.
// A sequence is { events, te, tr, errors, info } where events are
//   { kind: "rf",   role: "excite" | "refocus" | "invert", center, duration, flip, phase, shape }
//   { kind: "grad", axis: "x" | "y" | "z", start, rise, flat, fall, amp, label }   (trapezoid; amp in mT/m)
//   { kind: "adc",  tc, n, dwell, dir, row }  (k crosses kx = 0 at tc; sample i maps to grid column i, or n - 1 - i if dir < 0)
// x is the frequency-encode (readout) axis, y phase encode, z slice select. k(t) is computed in shared/ktraj.js.

// A time in ms as the pages show it: whole numbers as they are, others to 0.1 ms, rounded up so that the value shown
// is one the sequence can play (a minimum TR of 23.04 ms reads "23.1").
export const msShown = (ms) => { const up = Math.ceil(ms * 10 - 1e-6) / 10; return Number.isInteger(up) ? String(up) : up.toFixed(1); };
// What a page says after one of the builders' errors: a gradient above the limit is still drawn as asked (so the
// diagram shows what was requested); every other error moves a time to the nearest value that can be played.
export const errorNote = (error) => (error.includes(" exceeds ") ? "The sequence is drawn with the gradient asked for, which this scanner could not play."
  : "The sequence is drawn at the nearest possible value.");
export const GAMMA_BAR = 0.042577478461; // proton gamma / 2 pi in 1 / (mm * mT/m * ms), i.e. 42.577 MHz/T
export const DEFAULT_LIMITS = { gMax: 40, slew: 150 }; // mT/m and mT/m/ms (= T/m/s)
const RF_TBW = 4; // time-bandwidth product of the sinc pulses
export const RF_SHAPE = "hannSinc"; // every RF pulse: the TBW-4 sinc under a Hann window (bloch/bloch.js envelope)
const CRUSH_CYCLES = 2; // crusher area: cycles of phase across the slice

export const DEFAULTS = {
  fovRead: 240, fovPhase: 240, nx: 128, ny: 128, bw: 260, sliceMm: 5, TE: 20, TR: 500, ETL: 8, flip: 90,
  rfExcite: 2.0, rfRefocus: 2.0, rfInvert: 4.0, invThick: 1, inversion: "none", TI: 2500, TI1: 3400, TI2: 800, limits: DEFAULT_LIMITS,
  slices: 1, gapPct: 20, sliceOrder: "interleaved", stackCenterMm: 14,
  concatenations: "auto", overflow: "passes", pass: 0, // overflow "passes": too many slices make more passes; "tr": one pass, longer TR
};

// ---- trapezoids ----
export const gradArea = (g) => g.amp * (g.flat + (g.rise + g.fall) / 2);
export const gradEnd = (g) => g.start + g.rise + g.flat + g.fall;
const riseFor = (amp, lim) => Math.max(1e-3, Math.abs(amp) / lim.slew);

export function trap(axis, start, amp, flat, lim, label = "") {
  const rise = riseFor(amp, lim);
  return { kind: "grad", axis, start, rise, flat, fall: rise, amp, label };
}

// Shortest trapezoid (or triangle) with a given area: full gradient strength if it can, otherwise a triangle.
export function shortestTrap(axis, start, area, lim, label = "") {
  const a = Math.abs(area), s = Math.sign(area) || 1;
  if (a <= (lim.gMax * lim.gMax) / lim.slew) {
    const amp = Math.sqrt(a * lim.slew);
    const rise = Math.max(1e-3, amp / lim.slew);
    return { kind: "grad", axis, start, rise, flat: 0, fall: rise, amp: s * (a / rise), label };
  }
  const rise = lim.gMax / lim.slew;
  return { kind: "grad", axis, start, rise, flat: a / lim.gMax - rise, fall: rise, amp: s * lim.gMax, label };
}

// A trapezoid with the timing of `shape` but scaled to a different area (phase encodes all share one timing).
export const scaledTrap = (shape, start, area, label = shape.label) =>
  ({ ...shape, start, amp: area / (shape.flat + (shape.rise + shape.fall) / 2), label });

// ---- shared building blocks ----
function readoutGeometry(P, errors) {
  const lim = P.limits;
  const dwell = 1000 / (P.bw * P.nx); // ms per sample
  const dkx = 1 / P.fovRead, dky = 1 / P.fovPhase;
  const gRead = dkx / (GAMMA_BAR * dwell);
  if (gRead > lim.gMax) {
    errors.push(`Readout gradient ${gRead.toFixed(1)} mT/m exceeds the ${lim.gMax} mT/m limit: lower the bandwidth or the matrix, or widen the FOV`);
  }
  const flat = (P.nx + 1) * dwell; // the ADC window (n samples, offset half a dwell either way) fits inside
  const rise = riseFor(gRead, lim);
  return { nx: P.nx, ny: P.ny, dwell, dkx, dky, gRead, flat, rise, half: rise + flat / 2, halfArea: gRead * (rise / 2 + flat / 2) };
}

function sliceSelect(P, duration, errors) {
  const g = RF_TBW / duration / (GAMMA_BAR * P.sliceMm); // RF bandwidth / (gamma-bar * thickness)
  if (g > P.limits.gMax) errors.push(`Slice-select gradient ${g.toFixed(1)} mT/m exceeds the limit: use a thicker slice`);
  return g;
}

// Excitation: slice-select lobe centred on the RF pulse, then its rephaser. Returns events and timing.
function excitation(P, t0, flip, errors) {
  const lim = P.limits, d = P.rfExcite, gss = sliceSelect(P, d, errors);
  const lobe = trap("z", t0, gss, d, lim, "slice select");
  const center = t0 + lobe.rise + d / 2;
  const reph = shortestTrap("z", gradEnd(lobe), -gss * (d / 2 + lobe.fall / 2), lim, "slice rephaser");
  return { center, end: gradEnd(lobe), rephEnd: gradEnd(reph), events: [lobe, { kind: "rf", role: "excite", center, duration: d, flip, phase: 0, shape: RF_SHAPE }, reph] };
}

// Refocusing: crusher, slice-select lobe centred on the 180, crusher. `half` is centre-to-edge of the block.
function refocusBlock(P, center) {
  const lim = P.limits, d = P.rfRefocus, gss = sliceSelect(P, d, []);
  const lobe = trap("z", 0, gss, d, lim, "slice select");
  const crush = shortestTrap("z", 0, CRUSH_CYCLES / (GAMMA_BAR * P.sliceMm), lim, "crusher");
  const cDur = gradEnd(crush);
  const half = cDur + lobe.rise + d / 2;
  const start = center - half;
  const events = [
    { ...crush, start },
    { ...lobe, start: start + cDur },
    { kind: "rf", role: "refocus", center, duration: d, flip: 180, phase: 90, shape: RF_SHAPE },
    { ...crush, start: start + cDur + gradEnd(lobe) },
  ];
  return { half, events };
}

function finish(events, te, tr, errors, info) {
  events.sort((a, b) => (a.start ?? a.center ?? a.tc) - (b.start ?? b.center ?? b.tc));
  return { events, te, tr, errors, info };
}

// ---- spin echo (one line per TR) ----
export function spinEcho(P0, row) {
  const P = { ...DEFAULTS, ...P0 }, lim = P.limits, errors = [];
  const ro = readoutGeometry(P, errors);
  const ex = excitation(P, 0, 90, errors);
  const ky = (row - P.ny / 2) * ro.dky;
  const peShape = shortestTrap("y", 0, (P.ny / 2) * ro.dky / GAMMA_BAR, lim, "phase encode");
  // before the 180 the readout prephaser is positive: the 180 turns +k into -k
  const pre = shortestTrap("x", ex.end, ro.halfArea, lim, "readout prephaser");
  const pe = scaledTrap(peShape, ex.end, -ky / GAMMA_BAR); // also before the 180, so it is applied with the opposite sign
  const ref = refocusBlock(P, 0);
  const firstHalf = Math.max(gradEnd(pre), gradEnd(pe), ex.rephEnd) - ex.center + ref.half;
  const secondHalf = ref.half + ro.half;
  const minTE = 2 * Math.max(firstHalf, secondHalf);
  let TE = P.TE;
  if (TE < minTE - 1e-9) { errors.push(`TE too short: the minimum TE is ${minTE.toFixed(2)} ms`); TE = minTE; }
  const t180 = ex.center + TE / 2, tEcho = ex.center + TE;
  const read = trap("x", tEcho - ro.half, ro.gRead, ro.flat, lim, "readout");
  const end = gradEnd(read);
  let TR = P.TR;
  if (TR < end) { errors.push(`TR too short: the minimum TR is ${msShown(end)} ms`); TR = end; }
  const events = [...ex.events, pre, pe, ...refocusBlock(P, t180).events, read,
    { kind: "adc", tc: tEcho, n: P.nx, dwell: ro.dwell, dir: 1, row }];
  return finish(events, TE, TR, errors, { ...ro, minTE, rows: [row] });
}

// ---- spoiled gradient echo (one line per TR) ----
export function gradientEcho(P0, row) {
  const P = { ...DEFAULTS, ...P0 }, lim = P.limits, errors = [];
  const ro = readoutGeometry(P, errors);
  const ex = excitation(P, 0, P.flip, errors);
  const ky = (row - P.ny / 2) * ro.dky;
  const peShape = shortestTrap("y", 0, (P.ny / 2) * ro.dky / GAMMA_BAR, lim, "phase encode");
  const pre = shortestTrap("x", ex.end, -ro.halfArea, lim, "readout prephaser");
  const pe = scaledTrap(peShape, ex.end, ky / GAMMA_BAR);
  const minTE = Math.max(gradEnd(pre), gradEnd(pe), ex.rephEnd) - ex.center + ro.half;
  let TE = P.TE;
  if (TE < minTE - 1e-9) { errors.push(`TE too short: the minimum TE is ${minTE.toFixed(2)} ms`); TE = minTE; }
  const tEcho = ex.center + TE;
  const read = trap("x", tEcho - ro.half, ro.gRead, ro.flat, lim, "readout");
  const rew = scaledTrap(peShape, gradEnd(read), -ky / GAMMA_BAR, "phase rewinder");
  const spoil = shortestTrap("z", gradEnd(read), 4 / (GAMMA_BAR * P.sliceMm), lim, "spoiler");
  const end = Math.max(gradEnd(rew), gradEnd(spoil));
  let TR = P.TR;
  if (TR < end) { errors.push(`TR too short: the minimum TR is ${msShown(end)} ms`); TR = end; }
  const events = [...ex.events, pre, pe, read, rew, spoil, { kind: "adc", tc: tEcho, n: P.nx, dwell: ro.dwell, dir: 1, row }];
  return finish(events, TE, TR, errors, { ...ro, minTE, rows: [row] });
}

// ---- two-point Dixon: a gradient echo that reads two echoes after one excitation ----
// The second read-out lobe has the opposite sign, so its echo is read backwards through k-space on the same row.
// P.TE is the first echo and P.TE2 the second (without one, as soon after the first as the gradients allow). A fast
// gradient echo uses a short excitation pulse: DIXON_RF_MS, whatever P.rfExcite says.
export const DIXON_RF_MS = 1;
export function dixonEcho(P0, row) {
  const P = { ...DEFAULTS, ...P0, rfExcite: DIXON_RF_MS }, lim = P.limits, errors = [];
  const ro = readoutGeometry(P, errors);
  const ex = excitation(P, 0, P.flip, errors);
  const ky = (row - P.ny / 2) * ro.dky;
  const peShape = shortestTrap("y", 0, (P.ny / 2) * ro.dky / GAMMA_BAR, lim, "phase encode");
  const pre = shortestTrap("x", ex.end, -ro.halfArea, lim, "readout prephaser");
  const pe = scaledTrap(peShape, ex.end, ky / GAMMA_BAR);
  const minTE = Math.max(gradEnd(pre), gradEnd(pe), ex.rephEnd) - ex.center + ro.half;
  const minSpacing = ro.flat + 2 * ro.rise; // one lobe ramps down as the next ramps up, through zero
  let TE = P.TE;
  if (TE < minTE - 1e-9) { errors.push(`TE too short: the minimum TE is ${minTE.toFixed(2)} ms`); TE = minTE; }
  let TE2 = P0.TE2 ?? TE + minSpacing;
  if (TE2 - TE < minSpacing - 1e-9) { errors.push(`Echoes too close: the minimum echo spacing is ${minSpacing.toFixed(2)} ms`); TE2 = TE + minSpacing; }
  const t1 = ex.center + TE, t2 = ex.center + TE2;
  const read1 = trap("x", t1 - ro.half, ro.gRead, ro.flat, lim, "readout");
  const read2 = trap("x", t2 - ro.half, -ro.gRead, ro.flat, lim, "readout");
  const rew = scaledTrap(peShape, gradEnd(read2), -ky / GAMMA_BAR, "phase rewinder");
  const spoil = shortestTrap("z", gradEnd(read2), 4 / (GAMMA_BAR * P.sliceMm), lim, "spoiler");
  const end = Math.max(gradEnd(rew), gradEnd(spoil));
  let TR = P.TR;
  if (TR < end) { errors.push(`TR too short: the minimum TR is ${msShown(end)} ms`); TR = end; }
  const events = [...ex.events, pre, pe, read1, read2, rew, spoil,
    { kind: "adc", tc: t1, n: P.nx, dwell: ro.dwell, dir: 1, row, echo: 0 }, { kind: "adc", tc: t2, n: P.nx, dwell: ro.dwell, dir: -1, row, echo: 1 }];
  return finish(events, TE, TR, errors, { ...ro, minTE, minSpacing, echoes: [TE, TE2], rows: [row] });
}

// ---- fast spin echo: one echo train per TR; rows[m] is the k-space row of echo m ----
// The echo spacing is the shortest the hardware allows; echoes sit at ESP, 2 ESP, ... after the 90.
export function fastSpinEcho(P0, rows) {
  const P = { ...DEFAULTS, ...P0 }, lim = P.limits, errors = [];
  const ro = readoutGeometry(P, errors);
  const ex = excitation(P, 0, 90, errors);
  const peShape = shortestTrap("y", 0, (P.ny / 2) * ro.dky / GAMMA_BAR, lim, "phase encode");
  const peDur = gradEnd(peShape);
  const ref = refocusBlock(P, 0);
  const pre = shortestTrap("x", ex.end, ro.halfArea, lim, "readout prephaser");
  const halfEsp = Math.max(ref.half + peDur + ro.half, Math.max(gradEnd(pre), ex.rephEnd) - ex.center + ref.half);
  const esp = 2 * halfEsp;
  const events = [...ex.events, pre];
  rows.forEach((row, m) => {
    const t180 = ex.center + esp * (m + 0.5), tEcho = ex.center + esp * (m + 1);
    const ky = (row - P.ny / 2) * ro.dky;
    events.push(...refocusBlock(P, t180).events);
    events.push(scaledTrap(peShape, t180 + ref.half, ky / GAMMA_BAR));
    const read = trap("x", tEcho - ro.half, ro.gRead, ro.flat, lim, "readout");
    events.push(read, { kind: "adc", tc: tEcho, n: P.nx, dwell: ro.dwell, dir: 1, row });
    events.push(scaledTrap(peShape, gradEnd(read), -ky / GAMMA_BAR, "phase rewinder"));
  });
  const centre = rows.indexOf(P.ny / 2);
  const te = centre >= 0 ? esp * (centre + 1) : null; // effective TE: the echo that crosses ky = 0
  const end = Math.max(...events.filter((e) => e.kind === "grad").map(gradEnd));
  let TR = P.TR;
  if (TR < end) { errors.push(`TR too short: the minimum TR for this echo train is ${msShown(end)} ms`); TR = end; }
  return finish(events, te, TR, errors, { ...ro, esp, rows: [...rows] });
}

// ---- single-shot EPI: every row in one train, alternating readout polarity, one blip per line ----
export function epi(P0, rows) {
  const P = { ...DEFAULTS, ...P0 }, lim = P.limits, errors = [];
  const ro = readoutGeometry(P, errors);
  const ex = excitation(P, 0, 90, errors);
  const blip = shortestTrap("y", 0, ro.dky / GAMMA_BAR, lim, "blip");
  const gap = Math.max(0, gradEnd(blip) - 2 * ro.rise); // ramps are where the blips go; widen only if a blip will not fit
  const period = ro.flat + 2 * ro.rise + gap; // echo spacing
  const preX = shortestTrap("x", ex.end, -ro.halfArea, lim, "readout prephaser");
  const preY = shortestTrap("y", ex.end, (rows[0] - P.ny / 2) * ro.dky / GAMMA_BAR, lim, "phase prephaser");
  const trainStart = Math.max(gradEnd(preX), gradEnd(preY), ex.rephEnd);
  const centre = rows.indexOf(P.ny / 2);
  const minTE = trainStart + ro.half + Math.max(0, centre) * period - ex.center;
  let TE = P.TE;
  if (TE < minTE - 1e-9) { errors.push(`TE too short: the minimum TE for this train is ${minTE.toFixed(2)} ms`); TE = minTE; }
  const t0 = trainStart + (TE - minTE); // a longer TE delays the whole train
  const events = [...ex.events, preX, preY];
  rows.forEach((row, m) => {
    const dir = m % 2 === 0 ? 1 : -1, tc = t0 + ro.half + m * period;
    events.push({ ...trap("x", tc - ro.half, dir * ro.gRead, ro.flat, lim, "readout") });
    events.push({ kind: "adc", tc, n: P.nx, dwell: ro.dwell, dir, row });
    if (m < rows.length - 1) {
      const zero = tc + ro.half + gap / 2; // between lobes, where the readout passes through zero
      events.push({ ...blip, start: zero - gradEnd(blip) / 2, amp: blip.amp * Math.sign(rows[m + 1] - row) });
    }
  });
  const end = Math.max(...events.filter((e) => e.kind === "grad").map(gradEnd));
  let TR = P.TR;
  if (TR < end) { errors.push(`TR too short: the minimum TR is ${msShown(end)} ms`); TR = end; }
  return finish(events, TE, TR, errors, { ...ro, esp: period, minTE, rows: [...rows] });
}

// ---- inversion recovery: one (IR: FLAIR, STIR) or two (DIR) 180° inversions before the excitation ----
// P.inversion is "none" | "IR" | "DIR". Inversion times run from each inversion's centre to the excitation's centre:
// IR uses P.TI; DIR uses P.TI1 (first inversion) and P.TI2 (second, so TI2 < TI1). An inversion only flips Mz, so it
// leaves k alone; the spoiler after it dephases any transverse magnetisation an imperfect inversion leaves behind.
// P.invThick (1 by default) makes the inverted slab that many slice thicknesses wide: same pulse, weaker gradient.
function inversionBlock(P, center) {
  const lim = P.limits, d = P.rfInvert, gss = sliceSelect(P, d, []) / (P.invThick > 0 ? P.invThick : 1);
  const lobe = trap("z", 0, gss, d, lim, "inversion slice select");
  const spoil = shortestTrap("z", 0, 4 / (GAMMA_BAR * P.sliceMm), lim, "spoiler");
  const start = center - lobe.rise - d / 2;
  const events = [
    { ...lobe, start },
    { kind: "rf", role: "invert", center, duration: d, flip: 180, phase: 0, shape: RF_SHAPE },
    { ...spoil, start: start + gradEnd(lobe) },
  ];
  return { events, lead: lobe.rise + d / 2, tail: gradEnd(lobe) - lobe.rise - d / 2 + gradEnd(spoil) };
}

export function withInversion(build) {
  return (P0, rows) => {
    const P = { ...DEFAULTS, ...P0 };
    if (!P.inversion || P.inversion === "none") return build(P0, rows);
    const img = build({ ...P0, TR: Infinity }, rows); // timed here, once the inversions are in front
    const errors = [...img.errors];
    const probe = inversionBlock(P, 0);
    const exCenter = img.events.find((e) => e.kind === "rf" && e.role === "excite").center;
    const minGap = probe.tail + probe.lead; // inversion centre to the next pulse's centre
    const minTI = probe.tail + exCenter;
    // centres of the inversions, measured back from the excitation
    let tis;
    if (P.inversion === "DIR") {
      let ti2 = P.TI2, ti1 = P.TI1;
      if (ti2 < minTI - 1e-9) { errors.push(`TI2 too short: the minimum TI2 is ${Math.ceil(minTI)} ms`); ti2 = minTI; }
      if (ti1 < ti2 + minGap - 1e-9) { errors.push(`TI1 must be at least ${Math.ceil(minGap)} ms longer than TI2`); ti1 = ti2 + minGap; }
      tis = [ti1, ti2];
    } else {
      let ti = P.TI;
      if (ti < minTI - 1e-9) { errors.push(`TI too short: the minimum TI is ${Math.ceil(minTI)} ms`); ti = minTI; }
      tis = [ti];
    }
    const first = probe.lead; // the first inversion block starts at t = 0
    const offset = first + tis[0] - exCenter; // shift of the imaging part
    const events = [];
    for (const ti of tis) events.push(...inversionBlock(P, first + tis[0] - ti).events);
    for (const e of img.events) events.push(e.kind === "adc" ? { ...e, tc: e.tc + offset } : e.kind === "rf" ? { ...e, center: e.center + offset } : { ...e, start: e.start + offset });
    const end = Math.max(...events.filter((e) => e.kind === "grad").map(gradEnd));
    let TR = P.TR;
    if (TR < end) { errors.push(`TR too short: the minimum TR with the inversion${tis.length > 1 ? "s" : ""} is ${msShown(end)} ms`); TR = end; }
    return finish(events, img.te, TR, errors, { ...img.info, minTI, ti: tis });
  };
}

// ---- multi-slice: N back-to-back copies of one slice block per TR ----
// Slice positions in mm, ascending (index 0 most inferior), spaced by thickness x (1 + gap).
export function slicePositions(n, sliceMm, gapPct, centerMm) {
  const pitch = sliceMm * (1 + gapPct / 100);
  return Array.from({ length: n }, (_, i) => centerMm + (i - (n - 1) / 2) * pitch);
}

// The slice index played at each acquisition position.
export function acquisitionOrder(n, order) {
  const idx = Array.from({ length: n }, (_, i) => i);
  if (order !== "interleaved") return idx;
  return [...idx.filter((i) => i % 2 === 0), ...idx.filter((i) => i % 2 === 1)];
}

// Concatenation k holds the spatial slices k, k + c, k + 2c, ... (ascending).
export function concatenationSlices(n, c) {
  return Array.from({ length: c }, (_, k) => Array.from({ length: Math.ceil((n - k) / c) }, (_, i) => k + i * c).filter((i) => i < n));
}

// Packing from the slot (one slice's latest gradient end): how many slices fit in TR, and how many passes N slices need.
function packSlices(P, N, slotMs, maxSlices = Math.max(1, Math.floor(P.TR / slotMs))) {
  const need = Math.ceil(N / maxSlices), messages = [];
  let C;
  if (P.concatenations === "auto" || P.concatenations == null) C = need;
  else {
    // any whole number (the controls offer 1-4; a linked protocol can carry more), but never more passes than slices
    const c = Math.max(1, Math.floor(+P.concatenations) || 1);
    C = Math.min(N, Math.max(c, need));
    if (c === 1 && P.overflow === "tr") C = 1; // the caller raises TR instead
    else if (C > c) messages.push(`${c} concatenation${c > 1 ? "s" : ""} cannot hold ${N} slices at TR ${P.TR} ms: using ${C}`);
    else if (C < c && N > 1) messages.push(`${c} concatenations for ${N} slices: using ${C}`);
  }
  return { slotMs, maxSlices, concatenations: C, passes: concatenationSlices(N, C), scanFactor: C, messages };
}

const RAW_BUILDERS = { SE: spinEcho, GRE: gradientEcho, FSE: fastSpinEcho, EPI: epi, DIXON: dixonEcho };
// Slice timing for the sequence named by P.seq (SE, GRE, FSE or EPI) or for an explicit `build`. Never inversion recovery
// (that is irSliceTiming).
export function sliceTiming(P0, rows, build) {
  const P = { ...DEFAULTS, ...P0 };
  if (!build) {
    build = Object.hasOwn(RAW_BUILDERS, P0.seq) ? RAW_BUILDERS[P0.seq] : null;
    if (!build) throw new Error(P0.seq == null ? "sliceTiming: no sequence given" : `sliceTiming: unknown sequence "${P0.seq}"`);
  }
  if (P.inversion !== "none") throw new Error("sliceTiming: inversion recovery is not handled here");
  const img = build({ ...P0, slices: 1, TR: Infinity, inversion: "none" }, rows);
  const slotMs = Math.max(...img.events.filter((e) => e.kind === "grad").map(gradEnd));
  const timing = packSlices(P, Math.max(1, Math.floor(P.slices ?? 1)), slotMs);
  if (P.TR < slotMs - 1e-9) timing.messages.push(`TR ${P.TR} ms is shorter than one slice (${Math.ceil(slotMs)} ms)`);
  return timing;
}

// ---- multi-slice inversion recovery: a regular interleave ----
// Every slice has its own inversion, and its read-out block starts r0Ms after its inversion block starts (so the
// excitation is exactly TI after the inversion). Inversions are deltaMs apart. With a long TI, deltaMs = (r0Ms − invMs) / n
// for the largest n that leaves room for one inversion block and one read-out block per period: each period then holds an
// inversion followed directly by the read-out of the slice inverted n periods earlier. With a short TI (n = 0) each slice
// is inverted, waits and is read out before the next. Everything of a TR ends inside it, which sets maxSlices.
export function irSchedule({ TR, invMs, slotMs, r0Ms }) {
  const n = Math.max(0, Math.floor((r0Ms - invMs) / (invMs + slotMs) + 1e-9));
  const deltaMs = n >= 1 ? (r0Ms - invMs) / n : r0Ms + slotMs;
  return { n, deltaMs, maxSlices: Math.max(1, Math.floor((TR - r0Ms - slotMs) / deltaMs + 1e-9) + 1) };
}

// The pieces of the schedule for imaging block `img` (built with TR: Infinity and no inversion).
function irPieces(P, img, errors) {
  const probe = inversionBlock(P, 0);
  const exCenter = img.events.find((e) => e.kind === "rf" && e.role === "excite").center;
  const slotMs = Math.max(...img.events.filter((e) => e.kind === "grad").map(gradEnd));
  const minTI = probe.tail + exCenter;
  let ti = P.TI;
  if (ti < minTI - 1e-9) { errors.push(`TI too short: the minimum TI is ${Math.ceil(minTI)} ms`); ti = minTI; }
  const invMs = probe.lead + probe.tail, r0Ms = probe.lead + ti - exCenter;
  return { probe, ti, minTI, ir: { invMs, slotMs, r0Ms, ...irSchedule({ TR: P.TR, invMs, slotMs, r0Ms }) } };
}

// Slice timing of an inversion-recovery sequence (P.inversion "IR") with one inversion per slice: what sliceTiming
// returns, plus ir: { invMs, slotMs, r0Ms, deltaMs, n, maxSlices }.
export function irSliceTiming(P0, rows, build) {
  const P = { ...DEFAULTS, ...P0 };
  if (!build) {
    build = Object.hasOwn(RAW_BUILDERS, P0.seq) ? RAW_BUILDERS[P0.seq] : null;
    if (!build) throw new Error(P0.seq == null ? "irSliceTiming: no sequence given" : `irSliceTiming: unknown sequence "${P0.seq}"`);
  }
  if (P.inversion !== "IR") throw new Error("irSliceTiming: needs a single inversion (inversion \"IR\")");
  const img = build({ ...P0, slices: 1, TR: Infinity, inversion: "none" }, rows);
  const messages = [], { ir } = irPieces(P, img, messages);
  const timing = packSlices(P, Math.max(1, Math.floor(P.slices ?? 1)), ir.slotMs, ir.maxSlices);
  timing.messages.unshift(...messages);
  if (P.TR < ir.r0Ms + ir.slotMs - 1e-9) timing.messages.push(`TR ${P.TR} ms is shorter than TI plus one slice (${Math.ceil(ir.r0Ms + ir.slotMs)} ms)`);
  return { ...timing, ir };
}

export function multiSlice(build) {
  return (P0, rows) => {
    const P = { ...DEFAULTS, ...P0 }, N = Math.floor(P.slices ?? 1);
    if (N <= 1) return build(P0, rows);
    if (P.inversion === "IR") return multiSliceIR(build, P0, P, N, rows);
    const img = build({ ...P0, TR: Infinity, inversion: "none" }, rows);
    const grads = img.events.filter((e) => e.kind === "grad");
    const block = Math.max(...grads.map(gradEnd));
    const timing = packSlices(P, N, block), max = timing.maxSlices;
    const errors = [...img.errors];
    const pass = Math.min(timing.concatenations - 1, Math.max(0, Math.floor(P.pass ?? 0)));
    const members = timing.passes[pass], m = members.length;
    let TR = P.TR;
    if (TR < m * block - 1e-9) { // overflow "tr", or a TR below one block (then every pass holds a single slice)
      errors.push(`TR too short for ${m} slice${m > 1 ? "s" : ""}: the minimum TR is ${Math.ceil(m * block)} ms (at most ${max} slice${max > 1 ? "s" : ""} fit in TR ${P.TR} ms)`);
      TR = m * block;
    }
    const zs = slicePositions(N, P.sliceMm, P.gapPct, P.stackCenterMm), order = acquisitionOrder(m, P.sliceOrder);
    const gssAt = (e) => {
      const g = grads.find((g) => g.axis === "z" && g.label === "slice select" && e.center >= g.start + g.rise - 1e-9 && e.center <= g.start + g.rise + g.flat + 1e-9);
      if (!g) throw new Error(`multiSlice: no slice-select lobe under the ${e.role} pulse at ${e.center} ms`);
      return g.amp;
    };
    const events = [];
    order.forEach((member, a) => {
      const dt = a * block, slice = members[member], zMm = zs[slice];
      for (const e of img.events) {
        if (e.kind === "adc") events.push({ ...e, tc: e.tc + dt, slice });
        else if (e.kind === "rf") {
          const gss = gssAt(e);
          events.push({ ...e, center: e.center + dt, slice, zMm, gss, freqHz: GAMMA_BAR * 1000 * gss * zMm });
        } else events.push({ ...e, start: e.start + dt });
      }
    });
    events.sort((x, y) => (x.start ?? x.center ?? x.tc) - (y.start ?? y.center ?? y.tc));
    const slices = members.map((index, i) => ({ index, zMm: zs[index], acq: order.indexOf(i) }));
    return { events, te: img.te, tr: TR, errors, info: { ...img.info, slices, block, maxSlices: max, requestedTR: P.TR, sliceMm: P.sliceMm, order: P.sliceOrder,
      passes: timing.passes, pass, concatenations: timing.concatenations, scanFactor: timing.scanFactor, slotMs: block, messages: timing.messages } };
  };
}

function multiSliceIR(build, P0, P, N, rows) {
  const img = build({ ...P0, TR: Infinity, inversion: "none" }, rows);
  const errors = [...img.errors], { probe, ti, minTI, ir } = irPieces(P, img, errors);
  const grads = img.events.filter((e) => e.kind === "grad");
  const timing = packSlices(P, N, ir.slotMs, ir.maxSlices), max = timing.maxSlices;
  const pass = Math.min(timing.concatenations - 1, Math.max(0, Math.floor(P.pass ?? 0)));
  const members = timing.passes[pass], m = members.length;
  const need = (m - 1) * ir.deltaMs + ir.r0Ms + ir.slotMs;
  let TR = P.TR;
  if (TR < need - 1e-6) {
    errors.push(`TR too short for ${m} slice${m > 1 ? "s" : ""} with the inversion: the minimum TR is ${Math.ceil(need)} ms (at most ${max} slice${max > 1 ? "s" : ""} fit in TR ${P.TR} ms)`);
    TR = need;
  }
  const zs = slicePositions(N, P.sliceMm, P.gapPct, P.stackCenterMm), order = acquisitionOrder(m, P.sliceOrder);
  const gssAt = (e) => grads.find((g) => g.axis === "z" && g.label === "slice select" && e.center >= g.start + g.rise - 1e-9 && e.center <= g.start + g.rise + g.flat + 1e-9).amp;
  const invGss = inversionBlock(P, probe.lead).events[0].amp;
  const events = [];
  order.forEach((member, a) => {
    const t0 = a * ir.deltaMs, dt = t0 + ir.r0Ms, slice = members[member], zMm = zs[slice];
    for (const e of inversionBlock(P, t0 + probe.lead).events) {
      events.push(e.kind === "rf" ? { ...e, slice, zMm, gss: invGss, freqHz: GAMMA_BAR * 1000 * invGss * zMm } : e);
    }
    for (const e of img.events) {
      if (e.kind === "adc") events.push({ ...e, tc: e.tc + dt, slice });
      else if (e.kind === "rf") {
        const gss = gssAt(e);
        events.push({ ...e, center: e.center + dt, slice, zMm, gss, freqHz: GAMMA_BAR * 1000 * gss * zMm });
      } else events.push({ ...e, start: e.start + dt });
    }
  });
  events.sort((x, y) => (x.start ?? x.center ?? x.tc) - (y.start ?? y.center ?? y.tc));
  const slices = members.map((index, i) => ({ index, zMm: zs[index], acq: order.indexOf(i) }));
  return { events, te: img.te, tr: TR, errors, info: { ...img.info, slices, block: ir.slotMs, maxSlices: max, requestedTR: P.TR, sliceMm: P.sliceMm,
    order: P.sliceOrder, passes: timing.passes, pass, concatenations: timing.concatenations, scanFactor: timing.scanFactor, slotMs: ir.slotMs,
    messages: timing.messages, minTI, ti: [ti], ir } };
}

const wrap = (b) => multiSlice(withInversion(b));
export const BUILDERS = { SE: wrap(spinEcho), GRE: wrap(gradientEcho), FSE: wrap(fastSpinEcho), EPI: wrap(epi), DIXON: multiSlice(dixonEcho) };
