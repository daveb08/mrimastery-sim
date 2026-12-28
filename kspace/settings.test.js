import test from "node:test";
import assert from "node:assert/strict";
import { fromQuery, toQuery, fromContrast, contrastNote, nearestMatrix, explorerUrl, clampSel, initialState, explorerParams, selAfterCount, emptySliceNote } from "./settings.js";
import { defaultParams } from "../contrast/physics.js";
import { protocolTiming, PROTOCOL_DEFAULTS } from "../contrast/protocol.js";

test("settings round-trip through the page address", () => {
  const s = { seq: "GRE", TE: 6, TR: 40, flip: 25, ny: 128, fov: 260, bw: 400, sliceMm: 3, gMax: 80, slew: 200 };
  assert.deepEqual(fromQuery(toQuery(s)), { seq: "GRE", TE: 6, TR: 40, flip: 25, nx: 128, ny: 128, fov: 260, bw: 400, sliceMm: 3, gMax: 80, slew: 200 });
});

test("bad or out-of-range values in the address are ignored or clamped", () => {
  const s = fromQuery("seq=MRA&te=-5&tr=99999&matrix=100&gmax=999&bw=abc&inv=TRIPLE");
  assert.equal(s.seq, undefined);
  assert.equal(s.TE, 1);
  assert.equal(s.TR, 12000);
  assert.equal(s.inversion, undefined);
  assert.equal(s.ny, 128); // nearest available matrix
  assert.equal(s.gMax, undefined);
  assert.equal(s.bw, undefined);
});

test("only the settings that apply to the sequence go in the address", () => {
  const q = toQuery({ seq: "SE", TE: 20, flip: 30, ETL: 8 });
  assert.ok(!q.includes("flip") && !q.includes("etl"));
  assert.ok(toQuery({ seq: "FSE", ETL: 8 }).includes("etl=8"));
});

test("nearest matrix uses ratios, not differences", () => {
  assert.equal(nearestMatrix(192), 256); // 192/128 = 1.5 is closer in ratio to 256/192 = 1.33
  assert.equal(nearestMatrix(160), 128);
  assert.equal(nearestMatrix(512), 256);
});

test("contrast-simulator sequences map to explorer sequences, with notes for the approximations", () => {
  assert.equal(fromContrast(defaultParams("FSE", "3.0T")).seq, "FSE");
  assert.equal(fromContrast({ ...defaultParams("FSE", "3.0T"), ETL: 1 }).seq, "SE");
  assert.equal(fromContrast(defaultParams("GRE", "3.0T")).seq, "GRE");
  assert.equal(fromContrast(defaultParams("EPI (single-shot)", "3.0T")).seq, "EPI");
  for (const seq of ["bSSFP", "MPRAGE", "DWI"]) {
    const s = fromContrast(defaultParams(seq, "3.0T"));
    assert.ok(["SE", "GRE", "FSE", "EPI"].includes(s.seq), seq);
    assert.ok(contrastNote(s.from).length > 10, seq);
  }
  assert.equal(contrastNote("GRE"), "");
});

test("FLAIR, STIR and DIR carry their inversion times over, with a TR range wide enough for them", () => {
  const flair = fromContrast(defaultParams("FLAIR", "3.0T"));
  assert.deepEqual([flair.seq, flair.inversion, flair.TI, flair.TR], ["FSE", "IR", 2500, 9000]);
  assert.equal(fromContrast(defaultParams("STIR", "3.0T")).TI, 250); // the fat null at 3 T
  const dir = fromContrast(defaultParams("DIR", "3.0T"));
  assert.deepEqual([dir.inversion, dir.TI1, dir.TI2, dir.TR], ["DIR", 3400, 800, defaultParams("DIR", "3.0T").TR]);
  for (const seq of ["FLAIR", "STIR", "DIR"]) assert.equal(contrastNote(seq), "");
  // through the address and back
  const back = fromQuery(toQuery(dir));
  assert.deepEqual([back.inversion, back.TI1, back.TI2, back.TI], ["DIR", 3400, 800, undefined]);
  assert.equal(fromQuery("tr=11000").TR, 11000);
  // inversion settings are dropped where they do not apply
  assert.ok(!toQuery({ seq: "GRE", inversion: "IR", TI: 500 }).includes("ti"));
  assert.ok(!toQuery({ seq: "FSE", inversion: "none", TI: 500 }).includes("ti"));
});

test("the contrast settings carry over: TE, TR, flip, ETL, matrix, FOV, bandwidth, slice", () => {
  const p = { ...defaultParams("GRE", "3.0T"), TE: 12, TR: 300, FA: 20, phaseMatrix: 256, fovRead: 280, BW: 300, sliceMm: 4 };
  const s = fromContrast(p);
  assert.deepEqual([s.TE, s.TR, s.flip, s.ny, s.fov, s.bw, s.sliceMm], [12, 300, 20, 256, 280, 300, 4]);
  assert.equal(fromContrast(defaultParams("EPI (single-shot)", "3.0T")).bw, 1500); // EPI needs a fast readout
  const url = explorerUrl("../kspace/", p);
  assert.ok(url.startsWith("../kspace/?seq=GRE&te=12&tr=300&flip=20"));
  assert.deepEqual(fromQuery(url.split("?")[1]).from, "GRE");
});

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

test("multi-slice settings round-trip and vanish when there is one slice", () => {
  const s = { seq: "SE", slices: 7, gapPct: 30, sliceOrder: "sequential", sel: 2, selPicked: true };
  assert.deepEqual(pick(fromQuery(`?${toQuery(s)}`), ["slices", "gapPct", "sliceOrder", "sel"]), pick(s, ["slices", "gapPct", "sliceOrder", "sel"]));
  assert.equal(toQuery({ seq: "SE", slices: 1, gapPct: 30, sliceOrder: "sequential", sel: 0 }), "seq=SE");
  assert.equal(fromQuery("?slices=99").slices, 32);
});

test("clampSel", () => {
  assert.equal(clampSel(7, 5), 2);
  assert.equal(clampSel(undefined, 4), 1);
  assert.equal(clampSel(3, 5), 3);
});

test("conc round-trips, is absent at N = 1, and takes any integer from the address", () => {
  for (const conc of ["auto", 1, 3]) assert.equal(fromQuery(`?${toQuery({ seq: "GRE", slices: 6, conc })}`).conc, conc);
  assert.ok(!toQuery({ seq: "GRE", slices: 1, conc: 2 }).includes("conc"));
  assert.equal(fromQuery("?conc=7").conc, 7);
  assert.equal(fromQuery("?conc=0").conc, undefined);
  assert.equal(fromQuery("?conc=two").conc, undefined);
});

test("fromContrast carries the slice settings and the resolved concatenations of a packed protocol", () => {
  const p = { ...defaultParams("GRE", "3.0T"), ...PROTOCOL_DEFAULTS, freqMatrix: 128, phaseMatrix: 128, fovRead: 240, fovPhase: 240,
    BW: 260, TR: 500, TE: 100, slices: 20, gapPct: 30, sliceOrder: "sequential" };
  const timing = protocolTiming(p);
  assert.ok(timing.concatenations > 1);
  const s = fromContrast(p, timing);
  assert.deepEqual([s.slices, s.gapPct, s.sliceOrder, s.conc, s.sel], [20, 30, "sequential", timing.concatenations, 9]);
  const back = fromQuery(explorerUrl("../kspace/", p, timing).split("?")[1]);
  // the link names no slice (nobody picked one): the explorer shows the middle one
  assert.deepEqual([back.slices, back.conc, back.sel, clampSel(back.sel, 20)], [20, timing.concatenations, undefined, 9]);
  // one slice, or no timing, or double inversion: one slice as before
  assert.equal(fromContrast(p).slices, undefined);
  assert.equal(fromContrast({ ...p, slices: 1 }, protocolTiming({ ...p, slices: 1 })).slices, undefined);
  const dir = { ...defaultParams("DIR", "3.0T"), ...PROTOCOL_DEFAULTS, slices: 20 };
  assert.equal(fromContrast(dir, protocolTiming(dir)).slices, undefined);
});

test("explorerParams: concatenation 1 raises TR, anything else makes passes", () => {
  const st = initialState("?seq=GRE&slices=6&conc=1");
  assert.deepEqual([explorerParams(st).concatenations, explorerParams(st).overflow], [1, "tr"]);
  const auto = explorerParams(initialState("?seq=GRE&slices=6"));
  assert.deepEqual([auto.concatenations, auto.overflow], ["auto", "passes"]);
  assert.deepEqual([explorerParams(initialState("?seq=GRE&slices=6&conc=2")).overflow], ["passes"]);
});

test("fromQuery reads phantom=brainweb and ignores other values", () => {
  assert.equal(fromQuery("phantom=brainweb").phantom, "brainweb");
  assert.equal(fromQuery("phantom=generated").phantom, "generated");
  assert.ok(!("phantom" in fromQuery("phantom=xyz")));
  assert.equal(toQuery({ seq: "GRE", phantom: "brainweb" }).includes("phantom=brainweb"), true);
  assert.equal(fromQuery("phantom=colin27").phantom, "colin27");
});

test("fromContrast carries phantom brainweb into the explorer URL", () => {
  const p = defaultParams("GRE", "3.0T"), timing = protocolTiming(p, PROTOCOL_DEFAULTS);
  assert.ok(explorerUrl("../kspace/", { ...p, phantom: "brainweb" }, timing).includes("phantom=brainweb"));
  assert.ok(!explorerUrl("../kspace/", p, timing).includes("phantom="));
  assert.ok(explorerUrl("../kspace/", { ...p, phantom: "generated" }, timing).includes("phantom=generated"));
  assert.ok(!explorerUrl("../kspace/", { ...p, phantom: "colin27" }, timing).includes("phantom="), "Colin27 is the default");
});

// ---- one inversion with several slices (docs/superpowers/specs/2026-12-03-multislice-ir-explorer-design.md) ----
test("the inversion thickness goes in the address only with one inversion and several slices", () => {
  const s = { seq: "FSE", inversion: "IR", TI: 2500, slices: 12, invThick: 2.5 };
  assert.ok(toQuery(s).includes("invt=2.5") && toQuery(s).includes("ti=2500") && toQuery(s).includes("inv=IR"));
  assert.equal(fromQuery(toQuery(s)).invThick, 2.5);
  assert.ok(!toQuery({ ...s, slices: 1 }).includes("invt"));
  assert.ok(!toQuery({ ...s, inversion: "DIR" }).includes("invt"));
  assert.ok(!toQuery({ ...s, seq: "GRE" }).includes("invt") && !toQuery({ ...s, seq: "GRE" }).includes("inv="));
  assert.equal(fromQuery("invt=9").invThick, 3);
  assert.equal(fromQuery("invt=1.6").invThick, 1.5); // steps of 0.25
  assert.equal(fromQuery("invt=abc").invThick, undefined);
});
test("with several slices the double-inversion times do not apply, the single TI does", () => {
  const q = toQuery({ seq: "FSE", inversion: "DIR", TI1: 3400, TI2: 800, slices: 3 });
  assert.ok(!q.includes("ti1") && !q.includes("ti2") && q.includes("inv=DIR"));
});
test("explorerParams: one inversion is kept with several slices, with its thickness; double inversion is still dropped", () => {
  const ir = explorerParams(initialState("?seq=FSE&inv=IR&slices=5&invt=2.5"));
  assert.deepEqual([ir.inversion, ir.invThick, ir.slices], ["IR", 2.5, 5]);
  assert.equal(explorerParams(initialState("?seq=FSE&inv=DIR&slices=5")).inversion, "none");
  const one = explorerParams(initialState("?seq=FSE&inv=IR&invt=2.5"));
  assert.deepEqual([one.inversion, one.invThick], ["IR", 1]); // one slice: the plain single-slice inversion
  assert.equal(explorerParams(initialState("?seq=FSE&inv=DIR")).inversion, "DIR");
});
test("an address from before the thickness existed opens with the inversion on at 2x; other sequences never invert", () => {
  const old = explorerParams(initialState("?seq=FSE&inv=IR&slices=5"));
  assert.deepEqual([old.inversion, old.invThick], ["IR", 2]);
  const gre = initialState("?seq=GRE&inv=IR&slices=5");
  assert.equal(explorerParams(gre).inversion, "none");
  assert.ok(!toQuery(gre).includes("invt"));
});
test("fromContrast carries a FLAIR or STIR stack with its inversion thickness", () => {
  const flair = { ...defaultParams("FLAIR", "3.0T"), ...PROTOCOL_DEFAULTS, slices: 12, invThick: 2 };
  const t = protocolTiming(flair), s = fromContrast(flair, t);
  assert.deepEqual([s.seq, s.inversion, s.TI, s.slices, s.gapPct, s.conc, s.sel, s.invThick], ["FSE", "IR", 2500, 12, 20, t.concatenations, 5, 2]);
  const back = fromQuery(explorerUrl("../kspace/", flair, t).split("?")[1]);
  assert.deepEqual([back.inversion, back.slices, back.invThick, back.sel, clampSel(back.sel, 12)], ["IR", 12, 2, undefined, 5]);
  const stir = { ...defaultParams("STIR", "3.0T"), ...PROTOCOL_DEFAULTS, slices: 6 };
  assert.equal(fromContrast(stir, protocolTiming(stir)).invThick, 1);
  assert.equal(fromContrast({ ...flair, invThick: undefined }, t).invThick, 2);
  assert.equal(fromContrast({ ...flair, slices: 1 }, protocolTiming({ ...flair, slices: 1 })).invThick, undefined);
});
test("a one-echo FLAIR or STIR opens as a spin echo with its inversion, as the contrast page times it", () => {
  const s = fromContrast({ ...defaultParams("FLAIR", "3.0T"), ETL: 1 });
  assert.deepEqual([s.seq, s.inversion, s.ETL], ["SE", "IR", undefined]);
  assert.equal(fromContrast({ ...defaultParams("STIR", "3.0T"), ETL: 1 }).seq, "SE");
  assert.equal(fromContrast({ ...defaultParams("FLAIR", "3.0T"), ETL: 4 }).seq, "FSE");
});
test("a contrast protocol at another field strength says so in the link (the explorer's tissue values are for 3 T)", () => {
  const s = fromContrast(defaultParams("STIR", "1.5T"));
  assert.equal(s.field, "1.5T");
  assert.equal(fromQuery(toQuery(s)).field, "1.5T");
  assert.equal(fromContrast(defaultParams("STIR", "3.0T")).field, undefined);
  assert.equal(fromQuery("field=<b>").field, undefined);
});

// ---- two-point Dixon ----
test("Dixon settings round-trip through the address; automatic echo times and B0 off are left out of it", async () => {
  const s = initialState("?seq=DIXON");
  assert.equal(s.seq, "DIXON"); assert.equal(s.dixAuto, true); assert.equal(s.b0On, false); assert.equal(s.flip, 40); assert.equal(s.TR, 200);
  const q = new URLSearchParams(toQuery(s));
  assert.equal(q.get("seq"), "DIXON"); assert.equal(q.get("flip"), "40");
  for (const k of ["te", "teop", "teip", "auto", "b0", "etl", "inv"]) assert.equal(q.has(k), false, k);
  const hand = { ...s, dixAuto: false, TEop: 3.4, TEip: 2.3, b0On: true, b0Hz: 250 };
  const back = initialState(`?${toQuery(hand)}`);
  assert.equal(back.dixAuto, false); assert.equal(back.TEop, 3.4); assert.equal(back.TEip, 2.3); assert.equal(back.b0On, true); assert.equal(back.b0Hz, 250);
  assert.equal(initialState("?seq=DIXON&b0=9999").b0Hz, 600);
  assert.equal(initialState("?seq=DIXON&b0=0").b0On, false);
  // another sequence never carries Dixon's keys
  assert.equal(new URLSearchParams(toQuery({ ...hand, seq: "GRE" })).has("teop"), false);
  assert.equal(new URLSearchParams(toQuery({ ...hand, seq: "GRE" })).has("b0"), false);
});

test("Dixon in the explorer: the default bandwidth and automatic echo times are those of 3 T on its own gradients", async () => {
  const { dixonDefaultBW, dixonAutoTimes, dixonLimits } = await import("../contrast/dixon.js");
  const { dixonGeometry, dixonBw } = await import("./settings.js");
  const s = initialState("?seq=DIXON");
  const g = dixonGeometry(s);
  assert.deepEqual(g, { BW: s.bw, freqMatrix: 128, phaseMatrix: 128, fovRead: 240, fovPhase: 240, sliceMm: 5, limits: { gMax: 40, slew: 150 } });
  assert.equal(s.bw, dixonDefaultBW("3.0T", g)); assert.equal(dixonBw(s), s.bw);
  const P = explorerParams(s), t = dixonAutoTimes("3.0T", g);
  assert.deepEqual(P.dixon, t);
  assert.equal(P.TE, Math.min(t.TEop, t.TEip)); assert.equal(P.TE2, Math.max(t.TEop, t.TEip));
  assert.ok(Math.abs(P.TE - 2.2368) < 1e-3 && Math.abs(P.TE2 - 3.3553) < 1e-3, `${P.TE} ${P.TE2}`);
  assert.equal(initialState("?seq=DIXON&bw=600").bw, 600); // a bandwidth in the address is kept
  // weaker gradients: the pair moves later, and still respects the limits
  const weak = { ...s, gMax: 20, slew: 70 }, Pw = explorerParams(weak), lim = dixonLimits(dixonGeometry(weak));
  assert.ok(Pw.TE >= lim.minTE - 1e-9 && Pw.TE2 - Pw.TE >= lim.minSpacing - 1e-9 && Pw.TE2 > P.TE2);
  // set by hand, in-phase later than opposed-phase or the reverse: TE is always the earlier one
  const a = explorerParams({ ...s, dixAuto: false, TEop: 2.3, TEip: 4.5 }), b = explorerParams({ ...s, dixAuto: false, TEop: 4.5, TEip: 2.3 });
  assert.deepEqual([a.TE, a.TE2, b.TE, b.TE2], [2.3, 4.5, 2.3, 4.5]);
  assert.deepEqual(b.dixon, { TEop: 4.5, TEip: 2.3 });
  assert.equal(explorerParams({ ...s, seq: "GRE" }).TE2, undefined);
  assert.equal(explorerParams({ ...s, inversion: "IR" }).inversion, "none");
});

test("the contrast simulator's Dixon opens as Dixon, with hand-set echo times and B0 when they are in use", async () => {
  const { dixonDefaultBW } = await import("../contrast/dixon.js");
  const { applyDixon } = await import("../contrast/physics.js");
  // as the contrast page does it: the head-sized FOV, then the bandwidth and echo times that follow from it
  const dix = (field) => { const q = { ...PROTOCOL_DEFAULTS, ...defaultParams("Dixon", field), fovRead: 280, fovPhase: 280 }; q.BW = dixonDefaultBW(field, q); return applyDixon(q); };
  const p = dix("3.0T");
  const a = fromContrast(p, protocolTiming(p));
  assert.equal(a.seq, "DIXON"); assert.equal(a.from, "Dixon"); assert.equal(a.flip, 40); assert.equal(a.bw, p.BW); assert.equal(a.ny, 256);
  assert.equal(a.dixAuto, undefined); assert.equal(a.b0On, undefined); assert.equal(a.field, undefined);
  assert.equal(contrastNote("Dixon"), "");
  const s = initialState(new URL(explorerUrl("http://x/kspace/", p, protocolTiming(p))).search), P = explorerParams(s);
  assert.ok(Math.abs(P.dixon.TEop - p.TEop) < 1e-9 && Math.abs(P.dixon.TEip - p.TEip) < 1e-9, "the same echo times on both pages");
  const hand = { ...p, dixAuto: false, TEop: 4.47, TEip: 2.24, b0On: true, b0Hz: 300, slices: 6 };
  const b = fromContrast(hand, protocolTiming(hand));
  assert.equal(b.dixAuto, false); assert.equal(b.TEop, 4.47); assert.equal(b.TEip, 2.24); assert.equal(b.b0On, true); assert.equal(b.b0Hz, 300);
  assert.equal(b.slices, 6);
  // from another field: the explorer is 3 T, so automatic times and the bandwidth are its own
  const low = dix("1.5T");
  const c = fromContrast(low, protocolTiming(low));
  assert.equal(c.field, "1.5T"); assert.notEqual(c.bw, low.BW);
  const sc = initialState(`?${toQuery(c)}`);
  assert.ok(Math.abs(explorerParams(sc).TE - 2.2368) < 1e-3);
});

test("the contrast simulator's Dixon at a matrix the explorer cannot hold still opens the same echo times", async () => {
  const { dixonDefaultBW } = await import("../contrast/dixon.js");
  const { applyDixon } = await import("../contrast/physics.js");
  for (const [f, ph] of [[192, 192], [64, 128]]) {
    const q = { ...PROTOCOL_DEFAULTS, ...defaultParams("Dixon", "3.0T"), fovRead: 280, fovPhase: 280, freqMatrix: f, phaseMatrix: ph };
    q.BW = dixonDefaultBW("3.0T", q);
    const p = applyDixon(q);
    const s = initialState(new URL(explorerUrl("http://x/kspace/", p, protocolTiming(p))).search), P = explorerParams(s);
    assert.ok(Math.abs(P.dixon.TEop - p.TEop) < 1e-9 && Math.abs(P.dixon.TEip - p.TEip) < 1e-9, `${f} x ${ph}: ${P.dixon.TEip} / ${P.dixon.TEop} against ${p.TEip} / ${p.TEop}`);
  }
});

test("echo times taken over by hand sit on the 0.01 ms grid without breaking the gradients' limits", async () => {
  const { dixonHandTimes, dixonGeometry } = await import("./settings.js");
  const { dixonLimits } = await import("../contrast/dixon.js");
  for (const q of ["?seq=DIXON", "?seq=DIXON&slice=2&slices=4", "?seq=DIXON&gmax=20&slew=70", "?seq=DIXON&matrix=256&fov=200"]) {
    const s = initialState(q), t = dixonHandTimes(s), lim = dixonLimits(dixonGeometry(s));
    const a = Math.min(t.TEop, t.TEip), b = Math.max(t.TEop, t.TEip);
    for (const v of [a, b]) assert.ok(Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, `${q}: ${v} on the grid`);
    assert.ok(a >= lim.minTE - 1e-9 && b - a >= lim.minSpacing - 1e-9, `${q}: ${a} / ${b} within ${lim.minTE} and ${lim.minSpacing}`);
  }
});

test("playing through every pass is kept in the address only when on and with several slices", () => {
  assert.ok(toQuery({ seq: "SE", slices: 6, allPasses: true }).includes("passes=all"));
  assert.ok(!toQuery({ seq: "SE", slices: 6 }).includes("passes"));
  assert.ok(!toQuery({ seq: "SE", slices: 1, allPasses: true }).includes("passes"));
  assert.equal(fromQuery("slices=6&passes=all").allPasses, true);
  assert.equal(fromQuery("slices=6&passes=yes").allPasses, undefined);
});

test("the selected slice is in the address only when the visitor picked it, and an address that names one counts as a pick", () => {
  assert.equal(toQuery({ seq: "SE", slices: 16, sel: 7 }), "seq=SE&slices=16");
  assert.equal(toQuery({ seq: "SE", slices: 16, sel: 3, selPicked: true }), "seq=SE&slices=16&sel=3");
  assert.equal(fromQuery("?seq=SE&slices=16&sel=3").selPicked, true);
  assert.equal(fromQuery("?seq=SE&slices=16").selPicked, undefined);
  assert.equal(initialState("?seq=SE&slices=16").selPicked, undefined);
});

test("a new number of slices: the middle slice until the visitor has picked one, then their slice while it exists", () => {
  assert.equal(selAfterCount({ sel: 0 }, 16), 7);            // one slice before: slice 1 was the only choice, not a pick
  assert.equal(selAfterCount({ sel: 7 }, 32), 15);           // still following the middle
  assert.equal(selAfterCount({ sel: 7 }, 1), 0);
  assert.equal(selAfterCount({ sel: 2, selPicked: true }, 16), 2);
  assert.equal(selAfterCount({ sel: 20, selPicked: true }, 16), 7); // their slice is gone: the middle one
});

test("a selected slice with no tissue is said to be empty, with a way out", () => {
  assert.equal(emptySliceNote(false, 0, 16), "");
  assert.equal(emptySliceNote(true, 0, 1), ""); // one slice: there is no other slice to point to
  const note = emptySliceNote(true, 0, 16);
  assert.match(note, /^No tissue in slice 1 of 16/);
  assert.match(note, /another slice/);
});
