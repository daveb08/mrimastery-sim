import test from "node:test";
import assert from "node:assert/strict";
import { timeAxis, diagramSvg, diagramGeometry, phaseEncodeAt, gpeValueSvg } from "./seqdiagram.js";
import { DEFAULTS, spinEcho, gradientEcho, fastSpinEcho, epi, gradEnd, BUILDERS, GAMMA_BAR } from "./sequence.js";

const P = { ...DEFAULTS, nx: 64, ny: 64 };

test("the time axis is monotonic, spans 0..1, and keeps busy stretches at one common scale", () => {
  const seq = spinEcho({ ...P, TE: 30, TR: 2000 }, 32);
  const ax = timeAxis(seq, 0, seq.tr);
  assert.equal(ax.x(0), 0);
  assert.equal(ax.x(seq.tr), 1);
  let prev = -1;
  for (let t = 0; t <= seq.tr; t += 0.5) { const x = ax.x(t); assert.ok(x >= prev - 1e-12); prev = x; }
  const real = ax.segments.filter((s) => !s.compressed);
  const rates = real.filter((s) => s.t1 - s.t0 > 1e-6).map((s) => (s.x1 - s.x0) / (s.t1 - s.t0));
  for (const r of rates) assert.ok(Math.abs(r - rates[0]) < 1e-9 * rates[0]); // same ms-per-pixel everywhere
});

test("the long wait to the end of TR is compressed to a short break, and nothing that happens is compressed", () => {
  const seq = gradientEcho({ ...P, TE: 5, TR: 500 }, 10);
  const ax = timeAxis(seq, 0, seq.tr);
  const breaks = ax.segments.filter((s) => s.compressed);
  assert.equal(breaks.length, 1);
  const last = Math.max(...seq.events.filter((e) => e.kind === "grad").map(gradEnd));
  assert.ok(breaks[0].t0 >= last - 1e-9); // the break starts after the last gradient
  assert.ok(breaks[0].x1 - breaks[0].x0 < 0.1); // and takes little width, although it is most of the TR
  assert.ok(ax.x(last) > 0.8);
});

test("x and t are inverse maps on the uncompressed stretches", () => {
  const seq = fastSpinEcho({ ...P, ETL: 4 }, [32, 16, 48, 0]);
  const ax = timeAxis(seq, 0, seq.tr);
  for (const t of [1, 5, 12.3, 20]) assert.ok(Math.abs(ax.t(ax.x(t)) - t) < 1e-9);
});

test("a time window zooms in: the window fills the axis", () => {
  const seq = epi({ ...P, bw: 1500, TE: 30 }, Array.from({ length: 64 }, (_, i) => i));
  const ax = timeAxis(seq, 20, 30);
  assert.equal(ax.x(20), 0);
  assert.equal(ax.x(30), 1);
  assert.ok(ax.x(25) > 0.3 && ax.x(25) < 0.7);
});

test("the SVG draws every gradient, RF pulse and ADC window, labels the rows, and shows the cursor", () => {
  const seq = spinEcho({ ...P, TE: 30, TR: 1000 }, 0);
  const svg = diagramSvg(seq, { cursor: 15 });
  const n = (re) => (svg.match(re) || []).length;
  assert.equal(n(/<path d="M[^"]*Z"/g), seq.events.filter((e) => e.kind === "grad").length);
  assert.equal(n(/<polyline /g), 2); // 90 and 180
  assert.equal(n(/<title>ADC:/g), 1);
  for (const label of [">RF<", ">Gss<", ">Gpe<", ">Gfe<", ">ADC<"]) assert.ok(svg.includes(label));
  assert.ok(svg.includes('stroke="#7fd8ff"'));
  assert.ok(svg.includes("ms</text>")); // the break label
});

test("gradient heights: per axis by default (each row's peak labelled), or one shared scale", () => {
  const seq = gradientEcho({ ...P, TE: 5, TR: 50 }, 0);
  const perAxis = diagramSvg(seq);
  assert.equal((perAxis.match(/mT\/m<\/text>/g) || []).length, 3);
  const shared = diagramSvg(seq, { scale: "shared" });
  assert.ok(shared.includes("to one scale"));
});

test("pulse labels outside a zoom window are not drawn", () => {
  const seq = epi({ ...P, bw: 1500, TE: 30 }, Array.from({ length: 64 }, (_, i) => i));
  assert.ok(!diagramSvg(seq, { window: [20, 30] }).includes(">90°<"));
  assert.ok(diagramSvg(seq).includes(">90°<"));
});

test("with scan-wide peaks, a phase-encode lobe near the centre of k-space is drawn smaller than one at the edge", () => {
  const edge = spinEcho({ ...P, TE: 30, TR: 1000 }, 0), mid = spinEcho({ ...P, TE: 30, TR: 1000 }, 28);
  const peAmp = (seq) => Math.abs(seq.events.find((e) => e.label === "phase encode").amp);
  const peaks = { y: Math.max(peAmp(edge), peAmp(mid)) };
  const lobeHeight = (svg) => { // the Gpe path: second y value of the lobe polygon, relative to its baseline
    const m = svg.match(/<path d="M[\d.]+,([\d.]+)L[\d.]+,([\d.]+)L[^"]*Z" fill="#66DD66"/);
    return Math.abs(Number(m[1]) - Number(m[2]));
  };
  const hEdge = lobeHeight(diagramSvg(edge, { peaks })), hMid = lobeHeight(diagramSvg(mid, { peaks }));
  assert.ok(hMid < 0.2 * hEdge, `${hMid} vs ${hEdge}`); // line 28 of 64 is 4 lines from the centre: 1/8 of the edge amplitude
  // without scan-wide peaks each TR fills its own row, which hides the difference
  assert.ok(Math.abs(lobeHeight(diagramSvg(mid)) - hEdge) < 1e-6 * hEdge + 0.2);
});

test("an inversion pulse is labelled as one, and a label at the very start of the TR stays inside the plot", () => {
  const seq = BUILDERS.SE({ ...P, TE: 30, TR: 9000, inversion: "IR", TI: 2500 }, 0);
  const svg = diagramSvg(seq);
  const m = svg.match(/<text x="([\d.]+)"[^>]*>180° inv</);
  assert.ok(m, "inversion label missing");
  assert.ok(Number(m[1]) - "180° inv".length * 12 * 0.27 >= 67 - 1e-6);
  assert.ok(svg.includes("<title>inversion 180°"));
});

test("pulse labels sit above the RF row, clear of even a full-height 180", () => {
  const svg = diagramSvg(spinEcho({ ...P, TE: 30, TR: 1000 }, 0), { rowHeight: 42 });
  const labelY = Number(svg.match(/<text x="[\d.]+" y="([\d.]+)" fill="#FFD700"[^>]*>180°/)[1]);
  const pulseTop = Math.min(...svg.match(/<polyline points="([^"]+)"/g).flatMap((p) => p.match(/,[\d.]+/g).map((v) => Number(v.slice(1)))));
  assert.ok(labelY < pulseTop - 2, `label baseline ${labelY}, pulse top ${pulseTop}`);
});

test("multi-slice RF pulses carry a slice label and offset; single-slice diagrams do not", () => {
  const multi = diagramSvg(BUILDERS.SE({ ...P, TR: 3000, slices: 3 }, 32));
  assert.ok(multi.includes("S3"));
  assert.ok(multi.includes("offset"));
  const single = diagramSvg(BUILDERS.SE({ ...P, TR: 3000, slices: 1 }, 32));
  assert.ok(!single.includes("S3"));
  assert.ok(!single.includes("offset"));
});

test("the RF envelope is the windowed pulse: it starts and ends on the baseline and its side lobes are small", () => {
  const seq = gradientEcho({ ...P, TE: 5, TR: 500, flip: 90 }, 32);
  const svg = diagramSvg(seq);
  const m = svg.match(/<polyline points="([^"]+)"/);
  assert.ok(m);
  const ys = m[1].split(" ").map((p) => Number(p.split(",")[1]));
  const peak = Math.min(...ys); // SVG y grows downward
  // the baseline is the RF row's centre line
  const line = svg.match(/<line x1="[^"]+" y1="([^"]+)"/);
  const y0 = Number(line[1]);
  assert.ok(Math.abs(ys[0] - y0) <= 0.2 && Math.abs(ys[ys.length - 1] - y0) <= 0.2, `ends ${ys[0]}, ${ys[ys.length - 1]} vs ${y0}`);
  // an unwindowed TBW-4 sinc dips 22 % of its peak below the baseline; the Hann window brings that under 10 %
  const dip = Math.max(...ys) - y0, height = y0 - peak;
  assert.ok(height > 0 && dip < 0.1 * height, `dip ${dip}, height ${height}`);
});

test("ladder: 9 outlines behind every phase encode and rewinder, none without opts.ladder or for EPI", () => {
  const se = spinEcho({ ...P, TE: 30, TR: 1000 }, 3);
  assert.equal((diagramSvg(se, { ladder: true }).match(/class="pe-ladder"/g) ?? []).length, 9);
  assert.equal(diagramSvg(se), diagramSvg(se, {})); // contrast page untouched
  assert.ok(!diagramSvg(se).includes("pe-ladder"));
  const fse = fastSpinEcho({ ...P, ETL: 4 }, [0, 1, 2, 3]); // a phase encode and a rewinder per echo
  assert.equal((diagramSvg(fse, { ladder: true }).match(/class="pe-ladder"/g) ?? []).length, 9 * 8);
  const e = epi({ ...P }, Array.from({ length: P.ny }, (_, i) => i));
  assert.ok(!diagramSvg(e, { ladder: true }).includes("pe-ladder"));
});

test("ladder spans the scan-wide peak: symmetric about the baseline, with a zero step", () => {
  const mid = spinEcho({ ...P, TE: 30, TR: 1000 }, P.ny / 2 - 1), peaks = { y: 20 };
  const ys = [...diagramSvg(mid, { ladder: true, peaks }).matchAll(/class="pe-ladder" d="M[\d.]+,([\d.]+)L[\d.]+,([\d.]+)/g)]
    .map((m) => Number(m[2]) - Number(m[1]));
  assert.equal(ys.length, 9);
  assert.ok(Math.abs(Math.min(...ys) + Math.max(...ys)) < 0.5, "symmetric about the baseline");
  assert.ok(ys.some((y) => Math.abs(y) < 1e-6), "includes zero");
  assert.ok(Math.max(...ys.map(Math.abs)) > 0);
});

test("with the ladder the Gpe label shows the scale as 'of ±peak'; without it, the old peak line", () => {
  const se = spinEcho({ ...P, TE: 30, TR: 1000 }, 0), peaks = { y: 30.66 };
  assert.ok(diagramSvg(se, { ladder: true, peaks }).includes(">of ±30.7<"));
  assert.ok(diagramSvg(se, { peaks }).includes(">30.7 mT/m<"));
  assert.ok(!diagramSvg(se, { ladder: true, peaks, scale: "shared" }).includes("of ±"));
});

test("with opts.readout the value under Gfe is the readout gradient (two decimals), not the taller prephaser's peak", () => {
  const under = (svg) => [...svg.matchAll(/fill="#888"[^>]*>([\d.]+) mT\/m</g)].map((m) => m[1]);
  for (const seq of [spinEcho({ ...P, TE: 30, TR: 1000 }, 0), gradientEcho({ ...P, TE: 10, TR: 100 }, 0), epi({ ...P, TE: 60, TR: 1000 }, [...Array(64).keys()])]) {
    const x = seq.events.filter((e) => e.kind === "grad" && e.axis === "x");
    const read = Math.abs(x.find((g) => g.label === "readout").amp), peak = Math.max(...x.map((g) => Math.abs(g.amp)));
    assert.ok(peak > read + 0.1, "the prephaser is the taller lobe");
    const on = diagramSvg(seq, { readout: true }), off = diagramSvg(seq);
    assert.ok(under(on).includes(read.toFixed(2)), `readout ${read.toFixed(2)} in ${under(on)}`);
    assert.ok(!under(on).includes(peak.toFixed(1)));
    assert.ok(under(off).includes(peak.toFixed(1)) && !under(off).includes(read.toFixed(2))); // other callers unchanged
    assert.ok(on.includes("under Gfe: readout gradient") && !off.includes("under Gfe: readout gradient"));
    // the lobes keep their heights: only the text differs
    const paths = (svg) => svg.match(/<path d="[^"]+"/g).join();
    assert.equal(paths(on), paths(off));
  }
  const se = spinEcho({ ...P, TE: 30, TR: 1000 }, 0);
  assert.equal(diagramSvg(se, { readout: true, scale: "shared" }), diagramSvg(se, { scale: "shared" })); // one scale: no values under labels
});

test("with opts.sliceSelect the value under Gss is the excitation's slice-select gradient, not the taller rephaser's or an inversion's", () => {
  const under = (svg) => [...svg.matchAll(/fill="#888"[^>]*>([\d.]+) mT\/m</g)].map((m) => m[1]);
  const rows = [...Array(64).keys()];
  const seqs = [spinEcho({ ...P, TE: 30, TR: 1000 }, 0), gradientEcho({ ...P, TE: 10, TR: 100 }, 0), epi({ ...P, TE: 60, TR: 1000 }, rows),
    BUILDERS.FSE({ ...P, ETL: 8, TR: 9000, inversion: "IR", TI: 2500, invThick: 0.25 }, rows.slice(0, 8)), BUILDERS.SE({ ...P, TR: 3000, slices: 3 }, 32)];
  for (const seq of seqs) {
    const want = 4 / P.rfExcite / (GAMMA_BAR * P.sliceMm); // RF bandwidth (time-bandwidth product 4) / (gamma-bar * thickness)
    const peak = Math.max(...seq.events.filter((e) => e.kind === "grad" && e.axis === "z").map((g) => Math.abs(g.amp)));
    assert.ok(peak > want + 0.1, "another lobe on the slice axis is taller");
    const on = diagramSvg(seq, { sliceSelect: true }), off = diagramSvg(seq);
    assert.match(on, new RegExp(`class="gss-select"[^>]*>${want.toFixed(1)} mT/m<`));
    assert.ok(!under(on).includes(peak.toFixed(1)));
    assert.ok(under(off).includes(peak.toFixed(1)) && !off.includes("gss-select")); // other callers unchanged
    assert.ok(on.includes("under Gss: slice-select gradient; under Gpe: peak; under Gfe: peak)") && !off.includes("under Gss: slice-select gradient"));
    const paths = (svg) => svg.match(/<path d="[^"]+"/g).join();
    assert.equal(paths(on), paths(off));
  }
  const se = seqs[0];
  assert.equal(diagramSvg(se, { sliceSelect: true, scale: "shared" }), diagramSvg(se, { scale: "shared" }));
  const both = diagramSvg(se, { sliceSelect: true, readout: true });
  assert.ok(both.includes("gss-select") && both.includes("gfe-readout") && both.includes("(under Gss: slice-select gradient; under Gpe: peak; under Gfe: readout gradient)") && !both.includes("peak shown under each label"));
});

test("the 'of ±peak' line sits under this TR's Gpe value, not above the label where it read as part of the Gss value", () => {
  const se = spinEcho({ ...P, TE: 30, TR: 1000 }, 0), opts = { ladder: true, peaks: { y: 30.66 }, rowHeight: 42 };
  for (const fontScale of [1, 1.3]) {
    const geom = diagramGeometry(se, { ...opts, fontScale });
    const yOf = (svg, re) => Number(svg.match(re)[1]);
    const scaleY = yOf(diagramSvg(se, { ...opts, fontScale }), /<text x="[\d.]+" y="([\d.]+)"[^>]*>of ±30\.7</);
    const valueY = yOf(gpeValueSvg(se, geom, 0, fontScale), / y="([\d.]+)"/);
    const nextLabelTop = geom.top + 3.5 * geom.rowH + 12 * fontScale * 0.35 - 12 * fontScale * 0.75; // top of the "Gfe" capitals
    assert.ok(scaleY > valueY + 6, `below the value: ${scaleY} vs ${valueY}`);
    assert.ok(scaleY < nextLabelTop, `clear of the next label: ${scaleY} vs ${nextLabelTop}`);
  }
});

test("phaseEncodeAt follows the latest phase encode to start, and gpeValueSvg formats it with its sign", () => {
  const fse = fastSpinEcho({ ...P, ETL: 4 }, [0, 10, P.ny / 2, P.ny - 1]);
  const pes = fse.events.filter((e) => e.label === "phase encode");
  assert.equal(phaseEncodeAt(fse, 0), pes[0].amp); // before any has started: the first
  assert.equal(phaseEncodeAt(fse, pes[2].start + 1e-6), pes[2].amp);
  assert.equal(phaseEncodeAt(fse, fse.tr), pes[3].amp);
  assert.equal(phaseEncodeAt(epi({ ...P }, [0, 1]), 1), null);
  const geom = diagramGeometry(fse, {});
  assert.match(gpeValueSvg(fse, geom, pes[2].start + 1e-6), />0\.0 mT\/m</);
  assert.match(gpeValueSvg(fse, geom, 0), new RegExp(`>${pes[0].amp >= 0 ? "\+" : "−"}${Math.abs(pes[0].amp).toFixed(1)} mT/m<`));
  assert.equal(gpeValueSvg(epi({ ...P }, [0, 1]), geom, 1), "");
});

test("phaseEncodeAt shows a rewinder's value while it plays, then the phase encode's again", () => {
  const gre = gradientEcho({ ...P, TE: 5, TR: 50 }, 0);
  const pe = gre.events.find((e) => e.label === "phase encode"), rw = gre.events.find((e) => e.label === "phase rewinder");
  assert.equal(phaseEncodeAt(gre, rw.start + 1e-6), rw.amp);
  assert.equal(phaseEncodeAt(gre, gradEnd(rw) + 1e-6), pe.amp);
  assert.equal(phaseEncodeAt(gre, pe.start + 1e-6), pe.amp);
});

test("inversion pulses of a multi-slice inversion-recovery sequence carry their slice label; other diagrams are unchanged", async () => {
  const { createHash } = await import("node:crypto");
  const rows = Array.from({ length: 8 }, (_, i) => 28 + i);
  const h = (seq) => createHash("sha256").update(diagramSvg(seq)).digest("hex").slice(0, 16);
  assert.equal(h(BUILDERS.FSE({ ...P, ETL: 8, TR: 9000, inversion: "IR", TI: 2500 }, rows)), "07dd9a683d288532"); // one slice, as on the contrast page
  assert.equal(h(BUILDERS.FSE({ ...P, ETL: 8, TR: 3000, slices: 3 }, rows)), "3f46173ea673a380"); // several slices, no inversion
  const svg = diagramSvg(BUILDERS.FSE({ ...P, ETL: 8, TR: 9000, inversion: "IR", TI: 2500, slices: 3 }, rows));
  for (const s of ["S1", "S2", "S3"]) assert.equal(svg.split(`>${s}</text>`).length - 1, 2, `${s}: once at its inversion, once at its excitation`);
});

test("the left margin grows with the text size, so the row labels are not cut off", () => {
  const gre = gradientEcho({ ...P, TE: 5, TR: 50 }, 0);
  assert.equal(diagramGeometry(gre, {}).left, 67);
  assert.equal(diagramGeometry(gre, { fontScale: 1 }).left, 67);
  const big = diagramGeometry(gre, { fontScale: 1.3 });
  assert.ok(big.left >= 8 + 1.3 * 57, `left ${big.left}`); // the widest label is about 57 units at scale 1 in a wide font, 8 from the plot
  assert.equal(big.plotW, big.W - big.left - big.right);
  assert.match(diagramSvg(gre, { fontScale: 1.3 }), new RegExp(`<clipPath id="sdclip"><rect x="${big.left}"`));
});
