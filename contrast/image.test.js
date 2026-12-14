import test from "node:test";
import assert from "node:assert/strict";
import { createPhantom, LABELS } from "../phantom/phantom.js";
import {
  sampleSlice, composeSignal, labelSignals, addGhost, addRicianNoise, toRgba, wrapShifts, patientToScreen, screenToPatient,
  clampPos, autoWindowLevel,
} from "./image.js";
import { computeModel, defaultParams } from "./physics.js";

const phantom = createPhantom({ seed: 1 });
const spec = { nx: 64, ny: 64, fovRead: 250, fovPhase: 250, thicknessMm: 1 };

test("thin, fine sampling returns only valid labels and a brain in the middle of an axial slice", () => {
  const s = sampleSlice(phantom, "axial", 14, spec);
  assert.equal(s.groups.length, 1);
  const layer = s.groups[0][0];
  assert.ok(layer.every((l) => l <= 7));
  assert.ok(layer.includes(LABELS.WM) && layer.includes(LABELS.AIR));
});

test("signal of a noise-free image is the label signal; air and bone are zero", () => {
  const p = defaultParams("FSE", "3.0T"), m = computeModel(p);
  const lut = labelSignals(m, p);
  assert.equal(lut[LABELS.AIR], 0);
  assert.equal(lut[LABELS.BONE], 0);
  assert.ok(lut[LABELS.CSF] > lut[LABELS.GM] && lut[LABELS.GM] > 0);
  const img = composeSignal(sampleSlice(phantom, "axial", 14, { nx: 200, ny: 200, fovRead: 200, fovPhase: 200, thicknessMm: 1 }), lut);
  const allowed = Array.from(lut);
  assert.ok(img.every((v) => allowed.some((a) => Math.abs(a - v) < 1e-6))); // 1 mm pixels: no partial volume
});

test("a thick slab averages labels, creating intermediate values (partial volume)", () => {
  const p = defaultParams("FSE", "3.0T"), m = computeModel(p), lut = labelSignals(m, p);
  const thin = composeSignal(sampleSlice(phantom, "coronal", 0, { ...spec, thicknessMm: 1 }), lut);
  const thick = composeSignal(sampleSlice(phantom, "coronal", 0, { ...spec, thicknessMm: 10 }), lut);
  const distinct = (a) => new Set(Array.from(a, (v) => v.toFixed(4))).size;
  assert.ok(distinct(thick) > distinct(thin));
});

test("wrap-around only when the FOV is smaller than the object", () => {
  assert.deepEqual(wrapShifts("axial", 300), [0]);
  assert.deepEqual(wrapShifts("axial", 150), [-1, 0, 1]);
  assert.equal(wrapShifts("axial", 60).length, 5);
});

test("a small phase FOV folds signal: image gets brighter at the edges than an unfolded one", () => {
  const p = defaultParams("FSE", "3.0T"), m = computeModel(p), lut = labelSignals(m, p);
  const wide = composeSignal(sampleSlice(phantom, "axial", 14, { ...spec, fovPhase: 250 }), lut);
  const narrow = composeSignal(sampleSlice(phantom, "axial", 14, { ...spec, fovPhase: 120 }), lut);
  const row = (img, j) => img.slice(j * 64, j * 64 + 64).reduce((a, b) => a + b, 0);
  assert.ok(row(narrow, 0) > row(wide, 0)); // top edge of the narrow FOV contains folded-in anatomy
});

test("ghost adds a half-FOV-shifted copy", () => {
  const v = new Float32Array(4 * 4); v[0] = 10; // pixel (0,0)
  const g = addGhost(v, 4, 4, 0.5);
  assert.equal(g[0], 10);
  assert.equal(g[2 * 4], 5); // two rows down (ny/2)
  assert.equal(addGhost(v, 4, 4, 0), v);
});

test("Rician noise: sigma 0 leaves values, noise-only mean is sigma*sqrt(pi/2)", () => {
  const v = new Float32Array(20000);
  assert.equal(addRicianNoise(v, 0, 1), v);
  const n = addRicianNoise(v, 2, 1);
  const mean = n.reduce((a, b) => a + b, 0) / n.length;
  assert.ok(Math.abs(mean - 2 * Math.sqrt(Math.PI / 2)) < 0.05);
  assert.deepEqual(Array.from(addRicianNoise(v, 2, 1).slice(0, 5)), Array.from(n.slice(0, 5))); // deterministic
});

test("window/level maps to grey and clips", () => {
  const out = toRgba(new Float32Array([0, 0.5, 1, 2]), 1, 0.5);
  assert.deepEqual([out[0], out[4], out[8], out[12]], [0, 127.5 > 127 ? 128 : 127, 255, 255]);
});

test("screen/patient mapping round-trips and clamps", () => {
  for (const plane of ["axial", "coronal", "sagittal"]) {
    const pos = { x: 12, y: -30, z: 40 };
    const [r, u] = patientToScreen(plane, pos);
    const back = screenToPatient(plane, r, u);
    for (const [k, v] of Object.entries(back)) assert.equal(v, pos[k]);
  }
  assert.deepEqual(clampPos({ x: 500, z: -500 }), { x: 70, z: -150 });
});

test("auto window scales with voxel volume", () => {
  const p = defaultParams("FSE", "3.0T");
  const a = autoWindowLevel(p, computeModel(p));
  const b = autoWindowLevel({ ...p, freqMatrix: 128 }, computeModel({ ...p, freqMatrix: 128 }));
  assert.ok(b.window > a.window);
});

test("cross-talk factors scale the muscle and lesion label signals", () => {
  const p = defaultParams("FSE", "3.0T");
  const a = labelSignals(computeModel(p), p);
  const b = labelSignals(computeModel(p, { crossTalk: { WM: 1, GM: 1, CSF: 1, Fat: 1, muscle: 0.25, lesion: 0.5 } }), p);
  assert.ok(Math.abs(b[LABELS.LESION] - a[LABELS.LESION] * 0.5) < 1e-6);
  assert.ok(Math.abs(b[LABELS.MUSCLE] - a[LABELS.MUSCLE] * 0.25) < 1e-6);
  assert.ok(Math.abs(b[LABELS.WM] - a[LABELS.WM]) < 1e-6);
});
test("the inversion shift of several FLAIR slices reaches the muscle and lesion label signals too", () => {
  const p = defaultParams("FLAIR", "3.0T");
  const a = labelSignals(computeModel(p), p);
  const b = labelSignals(computeModel(p, { irShift: { WM: 0, GM: 0, CSF: 0.2, Fat: 0, muscle: 0.1, lesion: 0.1 } }), p);
  assert.ok(b[LABELS.CSF] > a[LABELS.CSF] && b[LABELS.MUSCLE] !== a[LABELS.MUSCLE] && b[LABELS.LESION] !== a[LABELS.LESION]);
  assert.equal(b[LABELS.WM], a[LABELS.WM]);
});

// ---- Dixon: two complex echoes, B0 map, two-point water and fat ----
import { sampleB0, dixonLuts, renderDixon, CENTER, viewCenter } from "./image.js";
import { b0Shape, fatShiftHz, dixonAutoTimes } from "./dixon.js";

const dixNear = (a, b, tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b}`);
// A hand-made sampling: pixel 0 white matter, 1 fat, 2 a 70/30 mix (10 layers), 3 air.
function mixSampling() {
  const layers = [];
  for (let k = 0; k < 10; k++) layers.push(Uint8Array.from([LABELS.WM, LABELS.FAT, k < 3 ? LABELS.FAT : LABELS.WM, LABELS.AIR]));
  return { nx: 4, ny: 1, groups: [layers] };
}
const dixP = defaultParams("Dixon", "3.0T");
const flat = (v) => [Float32Array.from([v, v, v, v])];
const dixOpts = (over = {}) => ({ TEop: dixP.TEop, TEip: dixP.TEip, shiftHz: fatShiftHz("3.0T"), b0Hz: 0, sigma: 0, seed: 1, ...over });

test("Dixon label signals: one table per echo, each the gradient-echo signal at that echo's TE", () => {
  const luts = dixonLuts(dixP);
  const at = (te) => labelSignals(computeModel({ ...dixP, TE: te }), { ...dixP, TE: te });
  assert.deepEqual(Array.from(luts.op), Array.from(at(dixP.TEop)));
  assert.deepEqual(Array.from(luts.ip), Array.from(at(dixP.TEip)));
  const [first, second] = dixP.TEop < dixP.TEip ? [luts.op, luts.ip] : [luts.ip, luts.op];
  assert.ok(first[LABELS.FAT] > second[LABELS.FAT], "the earlier echo has decayed less");
});

test("without B0 error or noise the water and fat images are the tissues' own signals", () => {
  const luts = dixonLuts(dixP), r = renderDixon(mixSampling(), flat(0), luts, dixOpts());
  const w = (luts.ip[LABELS.WM] + luts.op[LABELS.WM]) / 2, f = (luts.ip[LABELS.FAT] + luts.op[LABELS.FAT]) / 2; // mean of the two echoes
  dixNear(r.water[0], w, 1e-6); dixNear(r.fat[0], Math.abs(luts.op[LABELS.WM] - luts.ip[LABELS.WM]) / 2, 1e-6, "T2* difference only");
  dixNear(r.fat[1], f, 1e-6); dixNear(r.water[1], Math.abs(luts.op[LABELS.FAT] - luts.ip[LABELS.FAT]) / 2, 1e-6);
  // a mixed pixel: each result is its own tissue's mean over the echoes, less half the other tissue's T2* decay between them
  const dW = (luts.op[LABELS.WM] - luts.ip[LABELS.WM]) / 2, dF = (luts.op[LABELS.FAT] - luts.ip[LABELS.FAT]) / 2;
  dixNear(r.water[2], 0.7 * w - 0.3 * dF, 1e-6); dixNear(r.fat[2], 0.3 * f - 0.7 * dW, 1e-6);
  assert.ok(Math.abs(r.water[2] / (0.7 * w) - 1) < 0.05 && Math.abs(r.fat[2] / (0.3 * f) - 1) < 0.1, "70 / 30 within the T2* difference");
  dixNear(r.ip[2], 0.7 * luts.ip[LABELS.WM] + 0.3 * luts.ip[LABELS.FAT], 1e-6);
  dixNear(r.op[2], Math.abs(0.7 * luts.op[LABELS.WM] - 0.3 * luts.op[LABELS.FAT]), 1e-6);
  for (const k of ["ip", "op", "water", "fat", "b0"]) assert.equal(r[k][3], 0, `${k} in air`);
  assert.ok(r.b0.every((v) => v === 0));
});

test("a B0 offset of 1/(4 dTE) shows water equally in both images; 1/(2 dTE) swaps water and fat", () => {
  const luts = dixonLuts(dixP), dTE = (dixP.TEip - dixP.TEop) / 1000;
  const q = renderDixon(mixSampling(), flat(1), luts, dixOpts({ b0Hz: 1 / (4 * dTE) }));
  dixNear(q.water[0] / q.fat[0], 1, 0.03, "equal split, apart from T2* decay between the echoes");
  const s = renderDixon(mixSampling(), flat(1), luts, dixOpts({ b0Hz: 1 / (2 * dTE) }));
  const clean = renderDixon(mixSampling(), flat(0), luts, dixOpts());
  dixNear(s.fat[0], clean.water[0], 1e-6, "water now in the fat image"); dixNear(s.water[1], clean.fat[1], 1e-6, "fat now in the water image");
  dixNear(s.b0[0], 1 / (2 * dTE), 1e-3);
  const half = renderDixon(mixSampling(), flat(0.5), luts, dixOpts({ b0Hz: 1 / (2 * dTE) }));
  dixNear(half.water[0], q.water[0], 1e-6, "the shape scales the offset");
});

test("B0 sampling: pixel centres, and a wrapped copy takes the field of where the tissue really is", () => {
  const spec2 = { nx: 8, ny: 8, fovRead: 240, fovPhase: 240 };
  const one = sampleB0("axial", 0, spec2);
  assert.equal(one.length, wrapShifts("axial", 240).length);
  const [cr, cu] = CENTER.axial, i = 3, j = 2;
  dixNear(one[0][j * 8 + i], b0Shape(cr - 120 + (i + 0.5) * 30, cu + 120 - (j + 0.5) * 30, 0), 1e-6);
  const small = { nx: 8, ny: 8, fovRead: 240, fovPhase: 120 }, shifts = wrapShifts("axial", 120), maps = sampleB0("axial", 0, small);
  assert.ok(shifts.length > 1 && maps.length === shifts.length);
  shifts.forEach((s, g) => dixNear(maps[g][j * 8 + i], b0Shape(cr - 120 + (i + 0.5) * 30, cu + 60 - (j + 0.5) * 15 + s * 120, 0), 1e-6, `shift ${s}`));
  const cor = sampleB0("coronal", 20, spec2), [ccr, ccu] = CENTER.coronal;
  dixNear(cor[Math.floor(cor.length / 2)][j * 8 + i], b0Shape(ccr - 120 + (i + 0.5) * 30, 20, ccu + 120 - (j + 0.5) * 30), 1e-6);
});

test("noise: water keeps its mean, and averaging two echoes makes it less noisy than the in-phase image", () => {
  const n = 4096, layer = new Uint8Array(n).fill(LABELS.WM), s = { nx: 64, ny: 64, groups: [[layer]] };
  const luts = dixonLuts(dixP), sigma = luts.ip[LABELS.WM] / 50;
  const r = renderDixon(s, [new Float32Array(n)], luts, dixOpts({ sigma, seed: 7 }));
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, sd = (a) => { const m = mean(a); return Math.sqrt(mean(Array.from(a, (v) => (v - m) ** 2))); };
  const clean = renderDixon(s, [new Float32Array(n)], luts, dixOpts());
  dixNear(mean(r.water) / clean.water[0], 1, 0.02);
  assert.ok(sd(r.water) < 0.85 * sd(r.ip), `${sd(r.water)} vs ${sd(r.ip)}`);
  assert.ok(sd(r.ip) > 0.8 * sigma && sd(r.ip) < 1.2 * sigma);
});

test("the head phantom: opposed-phase is darker than in-phase where fat meets other tissue, and nowhere brighter", () => {
  const sp = { nx: 128, ny: 128, fovRead: 256, fovPhase: 256, thicknessMm: 5 };
  const s = sampleSlice(phantom, "axial", 14, sp), r = renderDixon(s, sampleB0("axial", 14, sp), dixonLuts(dixP), dixOpts());
  const L2 = dixonLuts(dixP), maxRatio = Math.max(...Array.from(L2.ip, (v, k) => (v > 0 ? L2.op[k] / v : 0)));
  let darker = 0;
  for (let i = 0; i < r.ip.length; i++) {
    assert.ok(r.op[i] <= r.ip[i] * maxRatio + 1e-6); // at most the T2* gain of the earlier echo
    if (r.op[i] < 0.6 * r.ip[i]) darker++;
  }
  assert.ok(darker > 50, `${darker} boundary pixels`);
});

test("coronal and sagittal views centre on the height of the phantom's data when it reports one", () => {
  assert.deepEqual(viewCenter("coronal", phantom), CENTER.coronal);
  const high = { labelAt: (x, y, z) => (Math.abs(z - 22) < 60 && Math.abs(x) < 60 && Math.abs(y) < 60 ? LABELS.WM : LABELS.AIR), zCenterMm: 22.25 };
  assert.deepEqual(viewCenter("coronal", high), [CENTER.coronal[0], 22]);
  assert.deepEqual(viewCenter("sagittal", high), [CENTER.sagittal[0], 22]);
  assert.deepEqual(viewCenter("axial", high), CENTER.axial);
  // the block of tissue is then in the middle rows of the image
  const layer = sampleSlice(high, "coronal", 0, { nx: 50, ny: 50, fovRead: 250, fovPhase: 250, thicknessMm: 1 }).groups[1][0]; // the middle of the three wrap shifts
  const rows = [...Array(50).keys()].filter((j) => layer[j * 50 + 25] === LABELS.WM);
  assert.equal(rows[0] + rows.at(-1), 49);
  const b0 = sampleB0("coronal", 0, { nx: 8, ny: 8, fovRead: 240, fovPhase: 240, center: [0, 22] });
  dixNear(b0[Math.floor(b0.length / 2)][2 * 8 + 3], b0Shape(-120 + 3.5 * 30, 0, 22 + 120 - 2.5 * 30), 1e-6);
});

test("each Dixon echo survives k-space and back, and the round-tripped pair combines to renderDixon's images", async () => {
  const { dixonEchoImage } = await import("./image.js");
  const { kspaceOf, reconstructComplex, reconstruct } = await import("./kspace.js");
  const { combineTwoPoint } = await import("./dixon.js");
  const spec = { nx: 32, ny: 32, fovRead: 240, fovPhase: 240, thicknessMm: 5 };
  const sampled = sampleSlice(phantom, "axial", 14, spec), shape = sampleB0("axial", 14, spec);
  const luts = dixonLuts(dixP), t = dixOpts({ b0Hz: 200 });
  const full = new Uint8Array(32 * 32).fill(1);
  const back = {};
  for (const kind of ["ip", "op"]) {
    const e = dixonEchoImage(sampled, shape, luts[kind], kind === "ip" ? t.TEip : t.TEop, t);
    const K = kspaceOf(e.re, 32, 32, e.im), r = reconstructComplex(K, full, 32, 32);
    for (let i = 0; i < e.re.length; i++) { dixNear(r.re[i], e.re[i], 1e-9); dixNear(r.im[i], e.im[i], 1e-9); }
    const mag = reconstruct(K, full, 32, 32, 0);
    for (let i = 0; i < mag.length; i += 37) dixNear(mag[i], Math.hypot(r.re[i], r.im[i]), 1e-6);
    back[kind] = r;
  }
  const a = combineTwoPoint(back.ip, back.op), b = renderDixon(sampled, shape, luts, t);
  for (const k of ["ip", "op", "water", "fat"]) for (let i = 0; i < a[k].length; i++) dixNear(a[k][i], b[k][i], 1e-6, k);
  // nothing acquired: an all-zero image, not NaN
  const none = reconstructComplex(kspaceOf(back.ip.re, 32, 32, back.ip.im), new Uint8Array(32 * 32), 32, 32);
  assert.ok(none.re.every((v) => v === 0) && none.im.every((v) => v === 0));
});
