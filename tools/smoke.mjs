// Page smoke test: loads every simulator page in headless Chrome, exercises its main controls, and fails on
// JavaScript errors, failed loads, plots that do not draw, or a check that does not hold. Saves desktop and phone
// screenshots and, when a baseline exists, reports how much of each screenshot changed.
//
//   node tools/smoke.mjs                 run every page
//   node tools/smoke.mjs tuning bloch    run only these pages
//   node tools/smoke.mjs --baseline      run, then save the screenshots as the new baseline
//
// Output: qc-out/<date-time>/ (screenshots, diffs, report.md), baseline in qc-out/baseline/. No npm packages:
// Node 22+ (built-in WebSocket) and an installed Chrome or Chromium (or CHROME_PATH).

import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, cpSync, readdirSync } from "node:fs";
import { join, extname, resolve, normalize, sep } from "node:path";
import { tmpdir } from "node:os";
import { judgeSpeed, speedCounts } from "./speedcheck.js";
import { PAGE_CASES, PAGE_MESSAGES } from "./sweepcases.js";
import { initialState } from "../kspace/settings.js";
import { KSPACE_PICTURES } from "./pictures.js";

const ROOT = resolve(import.meta.dirname, "..");
const OUT_ROOT = join(ROOT, "qc-out");
const BASELINE = join(OUT_ROOT, "baseline");
const DESKTOP = { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 1, mobile: true };
const DIFF_THRESHOLD = 24; // per-channel difference (0-255) that counts a pixel as changed
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// the text of red alert boxes that are actually showing ("" when none)
// inside an async check: wait (at most 25 s) until playback has ended and the button reads Play again
const PLAY_ENDS = `await new Promise((done) => { const t0 = Date.now(); const f = () => (document.getElementById("play").textContent.includes("Play") || Date.now() - t0 > 25000 ? done() : setTimeout(f, 100)); setTimeout(f, 300); });`;
const VISIBLE_ALERTS = `[...document.querySelectorAll(".alert")].filter((e) => e.checkVisibility())
  .map((e) => e.innerText.trim()).filter(Boolean).join(" | ")`;

// ---- what each page is checked for -----------------------------------------------------------------------------
// Steps: ["set", id, value] sets an input or select; ["cycle", id] steps a select through every option;
// ["click", id]; ["wait", ms]; ["url", query] reloads the page with a query string; ["expect", label, js] fails if
// the expression is not truthy; ["open", js] goes to the address the expression gives (a link on the page) and runs the
// remaining steps there; ["speed", label, js] is a speed measurement: the expression gives { ok, detail }, the detail is
// always printed, and a miss fails the run only with --speed (how fast a page runs depends on what else this computer
// is doing); ["nowebgl"] reloads the page with WebGL switched off, for the rest of that page's steps.
// Screenshots are taken of the page as first loaded, before any steps.
// With WebGL off, each 3D panel shows the page's own note (not Plotly's banner) and the 2D plots still draw.
const NO_WEBGL_OK = (ids) => `(() => {
  const notes = ${JSON.stringify(ids)}.map((id) => document.getElementById(id));
  if (!notes.every((e) => e.classList.contains("no-webgl") && e.textContent.includes("needs WebGL"))) return "no note in the 3D panel";
  if (document.body.innerText.includes("WebGL is not supported")) return "Plotly's banner is showing";
  return document.querySelectorAll(".js-plotly-plot .main-svg").length > 0 || "no 2D plots drew";
})()`;

// ---- k-space explorer: the numbers and messages the page shows (feature list rows G1, G2, G3, G4, F9, F10, A10) ----
// Helpers that run inside the page. info(): the information panel as { label: value }. at(v): moves the time slider to
// step v (0 to 1000) and reads the clock and the "what is happening now" line. runs(): the stretches of a TR during
// which that line holds a given text. crossing(): the moment kx passes zero (the echo), between two slider steps.
const KS = `
  const info = () => Object.fromEntries([...document.querySelectorAll("#info span")].map((s) => {
    const b = s.querySelector("b").textContent; return [s.textContent.slice(0, s.textContent.length - b.length).trim(), b]; }));
  const num = (label) => parseFloat(info()[label]);
  const alerts = () => [...document.querySelectorAll("#messages .alert")].filter((e) => e.checkVisibility()).map((e) => e.innerText.trim());
  const at = (v) => { const s = document.getElementById("time"); s.value = v; s.dispatchEvent(new Event("input"));
    const c = document.getElementById("clock").innerText, note = document.getElementById("kNote").innerText;
    const k = c.slice(c.indexOf("k = (") + 5, c.indexOf(") Δk")).split(", ").map(Number);
    const g = note.includes("(Gx ") ? note.slice(note.indexOf("(Gx ") + 1, note.indexOf(" mT/m)")).split(", ").map((p) => parseFloat(p.slice(3))) : [0, 0, 0];
    return { v, t: parseFloat(c.slice(c.indexOf("t = ") + 4)), k, g, note }; };
  const timeline = () => { const out = []; for (let v = 0; v <= 1000; v++) out.push(at(v)); return out; };
  const runs = (tl, keyOf) => { const out = []; let cur = null;
    for (const p of tl) { const key = keyOf(p.note);
      if (key !== null && cur && cur.key === key) cur.pts.push(p);
      else { cur = key !== null ? { key, pts: [p] } : null; if (cur) out.push(cur); } }
    for (const r of out) { r.t0 = r.pts[0].t; r.t1 = r.pts[r.pts.length - 1].t; r.mid = (r.t0 + r.t1) / 2; r.at = r.pts[Math.floor(r.pts.length / 2)]; }
    return out; };
  const starting = (text) => (n) => (n.startsWith(text) ? text : null);
  const adcKey = (n) => (n.includes("ADC sampling line ") ? n.slice(n.indexOf("ADC sampling line ")) : null);
  const crossing = (pts) => { for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i];
    if (a.k[0] === 0) return a.t;
    if (a.k[0] * b.k[0] < 0) return a.t - a.k[0] / (b.k[0] - a.k[0]) * (b.t - a.t); } return NaN; };
  const jump = (n) => { const j = document.getElementById("trJump"); j.value = n; j.dispatchEvent(new Event("input")); };
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const bad = [];
  const want = (ok, what) => { if (!ok) bad.push(what); };
  const verdict = () => bad.length === 0 || bad.join(" | ");
`;
const GAMMA_HZ_PER_MT = 42577.478; // proton, Hz per mT (42.577 MHz/T), written out here so the check does not use the page's own constant

// Information panel: read-out gradient, sample spacing and read-out duration worked out here from bandwidth, matrix and FOV.
const ksInfo = ({ seq, te, tr, bw, fov, n, trs, time }) => [
  ["url", `?seq=${seq}&te=${te}&tr=${tr}&bw=${bw}&fov=${fov}&matrix=${n}`],
  ["expect", `information panel, ${seq} at ${bw} Hz/pixel, FOV ${fov} mm, matrix ${n}: TE, TR, read-out gradient, sample spacing, read-out duration, TRs and scan time`, `(() => { ${KS}
    const i = info(), g = ${bw * n / (GAMMA_HZ_PER_MT * fov / 1000)}, dwell = ${1e6 / (bw * n)}, dur = ${1000 / bw};
    want(i["TE"] === "${te.toFixed(2)} ms", "TE " + i["TE"]);
    want(i["TR"] === "${tr} ms", "TR " + i["TR"]);
    want(near(num("Readout gradient"), g, 0.006), "read-out gradient " + i["Readout gradient"] + ", expected " + g.toFixed(2));
    want(near(num("Sample spacing"), dwell, 0.06), "sample spacing " + i["Sample spacing"] + ", expected " + dwell.toFixed(1));
    want(near(num("Readout duration"), dur, 0.006), "read-out duration " + i["Readout duration"] + ", expected " + dur.toFixed(2));
    want(i["TRs to fill k-space"] === "${trs}", "TRs to fill k-space " + i["TRs to fill k-space"] + ", expected ${trs}");
    want(i["Scan time"] === "${time}", "scan time " + i["Scan time"] + ", expected ${time}");
    want(alerts().length === 0, "red message: " + alerts().join("; "));
    return verdict(); })()`],
];
// One inversion: the TIs that null CSF and fat at this TR, from TI = T1 ln(2 / (1 + exp(-TR / T1))) and the 3 T T1 values.
const ksNull = (tr) => [
  ["url", `?seq=FSE&inv=IR&ti=2500&tr=${tr}`],
  ["expect", `information panel, one inversion at TR ${tr} ms: TI, and the TIs that null CSF (T1 4000 ms) and fat (T1 365 ms)`, `(() => { ${KS}
    const i = info(), nul = (T1) => T1 * Math.log(2 / (1 + Math.exp(-${tr} / T1)));
    want(i["TI"] === "2500 ms", "TI " + i["TI"]);
    want(near(num("CSF null TI"), nul(4000), 0.51), "CSF null TI " + i["CSF null TI"] + ", expected " + nul(4000).toFixed(0));
    want(near(num("Fat null TI"), nul(365), 0.51), "fat null TI " + i["Fat null TI"] + ", expected " + nul(365).toFixed(0));
    want(num("Minimum TI") > 0 && num("Minimum TI") < 20, "minimum TI " + i["Minimum TI"]);
    return verdict(); })()`],
];
// A setting that cannot be played: a red message that starts with the given text. With panel (a label of the information
// panel), the value in the message must be the one the panel shows; the gradient message says the sequence is drawn as asked.
const NEAREST = "The sequence is drawn at the nearest possible value.", AS_ASKED = "The sequence is drawn with the gradient asked for, which this scanner could not play.";
const ksAlert = (query, text, { panel = null, note = NEAREST } = {}) => [
  ["url", query],
  ["expect", `impossible timing (${query}): a red message "${text} ..."${panel ? `, with the ${panel} the panel shows` : ""}`, `(() => { ${KS}
    const el = [...document.querySelectorAll("#messages .alert")].filter((e) => e.checkVisibility()), a = el.map((e) => e.innerText.trim());
    const m = a.find((t) => t.startsWith(${JSON.stringify(text)}));
    want(m !== undefined, "messages shown: " + (a.join("; ") || "none"));
    if (m !== undefined) want(${panel ? `m === ${JSON.stringify(text)} + info()[${JSON.stringify(panel)}] + ". " + ${JSON.stringify(note)}` : `m.endsWith(". " + ${JSON.stringify(note)})`},
      "message: " + m${panel ? ` + " (panel: ${panel} " + info()[${JSON.stringify(panel)}] + ")"` : ""});
    want(a.every((t) => t.endsWith(". ${NEAREST}") || t.endsWith(". ${AS_ASKED}")), "a message does not say what is drawn: " + a.join("; "));
    for (const e of el) { const c = getComputedStyle(e).borderTopColor.split("(")[1].split(",").map(parseFloat);
      want(c[0] > 200 && c[1] < 150 && c[2] < 150, "the message box is not red: " + getComputedStyle(e).borderTopColor); }
    ${panel === "Minimum TE" ? `want(num("TE") === num("Minimum TE"), "TE drawn " + info()["TE"] + ", minimum TE " + info()["Minimum TE"]);` : ""}
    return verdict(); })()`],
];

const KSPACE_NUMBERS = [
  ...ksInfo({ seq: "GRE", te: 10, tr: 50, bw: 400, fov: 300, n: 64, trs: 64, time: "0:03" }),
  ...ksInfo({ seq: "SE", te: 20, tr: 500, bw: 260, fov: 240, n: 128, trs: 128, time: "1:04" }),
  ["url", "?seq=FSE&etl=16&matrix=64&tr=3000"],
  ["expect", "information panel, fast spin echo: TE is the effective echo times the echo spacing, 64 lines in trains of 16 take 4 TRs", `(() => { ${KS}
    const i = info(), eff = parseInt(i["Effective echo"]), esp = num("Echo spacing");
    want(String(i["Effective echo"]).endsWith(" of 16") && eff >= 1 && eff <= 16, "effective echo " + i["Effective echo"]);
    want(near(num("TE"), eff * esp, 0.005 * eff + 0.006), "TE " + i["TE"] + ", but echo " + eff + " x spacing " + i["Echo spacing"]);
    want(esp > num("Readout duration"), "echo spacing " + i["Echo spacing"] + " is not longer than the read-out, " + i["Readout duration"]);
    want(i["TRs to fill k-space"] === "4", "TRs to fill k-space " + i["TRs to fill k-space"] + ", expected 4");
    want(i["Scan time"] === "0:12", "scan time " + i["Scan time"] + ", expected 0:12");
    return verdict(); })()`],
  ["url", "?seq=EPI&matrix=64&bw=1500&te=40&tr=3000"],
  ["expect", "information panel, EPI: one TR, echo spacing longer than one read-out, minimum TE at least half the train", `(() => { ${KS}
    const i = info(), esp = num("Echo spacing");
    want(i["TE"] === "40.00 ms", "TE " + i["TE"]);
    want(i["TRs to fill k-space"] === "1" && i["Scan time"] === "0:03", "TRs " + i["TRs to fill k-space"] + ", scan time " + i["Scan time"]);
    want(near(num("Readout duration"), 1000 / 1500, 0.006), "read-out duration " + i["Readout duration"]);
    want(esp > num("Readout duration") && esp < 3 * num("Readout duration"), "echo spacing " + i["Echo spacing"] + ", read-out " + i["Readout duration"]);
    want(num("Minimum TE") >= 32 * esp - 0.2 && num("Minimum TE") <= 40, "minimum TE " + i["Minimum TE"] + ", 32 echoes x " + i["Echo spacing"]);
    return verdict(); })()`],
  ...ksNull(3000), ...ksNull(9000),
  ["url", "?seq=FSE&inv=DIR&tr=8000&ti1=3400&ti2=800"],
  ["expect", "information panel, two inversions: TI1, TI2 and the TI2 that nulls white matter (T1 832 ms)", `(() => { ${KS}
    const i = info(), T1 = 832, ti2 = -T1 * Math.log((1 + 2 * Math.exp(-3400 / T1) - Math.exp(-8000 / T1)) / 2);
    want(i["TI1"] === "3400 ms" && i["TI2"] === "800 ms", "TI1 " + i["TI1"] + ", TI2 " + i["TI2"]);
    want(near(num("WM null TI2"), ti2, 1.5), "WM null TI2 " + i["WM null TI2"] + ", expected " + ti2.toFixed(0));
    return verdict(); })()`],

  // the red message for timing that cannot be played
  ...ksAlert("?seq=SE&te=2", "TE too short: the minimum TE is ", { panel: "Minimum TE" }),
  ...ksAlert("?seq=GRE&te=1", "TE too short: the minimum TE is ", { panel: "Minimum TE" }),
  ...ksAlert("?seq=EPI&te=5", "TE too short: the minimum TE for this train is ", { panel: "Minimum TE" }),
  ...ksAlert("?seq=SE&te=20&tr=10", "TR too short: the minimum TR is ", { panel: "TR" }),
  ...ksAlert("?seq=GRE&te=5&tr=10&bw=100", "TR too short: the minimum TR is ", { panel: "TR" }),
  ...ksAlert("?seq=FSE&inv=DIR&tr=8000&ti1=300&ti2=2500", "TI1 must be at least "),
  ...ksAlert("?seq=GRE&bw=3000&fov=120&matrix=256&gmax=20", "Readout gradient 150.3 mT/m exceeds the 20 mT/m limit", { note: AS_ASKED }),
  ["url", "?seq=SE&te=8"],
  ["expect", "possible timing (spin echo, TE 8 ms): no red message, and TE as asked", `(() => { ${KS}
    want(alerts().length === 0, "red message: " + alerts().join("; ")); want(info()["TE"] === "8.00 ms", "TE " + info()["TE"]);
    return verdict(); })()`],
  // the value under the diagram's Gfe label is the panel's readout gradient, not the taller prephaser's peak; under Gss, the
  // slice-select gradient of the excitation: RF bandwidth (time-bandwidth product 4) / (gamma-bar x thickness)
  ...[["?seq=EPI&te=5", 2], ["?seq=SE&te=20&tr=10", 2], ["?seq=GRE&slice=3", 2], ["?seq=FSE&inv=IR&slices=3", 2], ["?seq=DIXON", 1]].flatMap(([query, rfMs]) => [
    ["url", query],
    ["expect", `the value under Gfe in the diagram is the panel's readout gradient, and under Gss the slice-select gradient (${query})`, `(() => { ${KS}
      const g = [...document.querySelectorAll("#diagram .gfe-readout")].map((e) => e.textContent);
      want(g.length === 1 && g[0] === info()["Readout gradient"], "under Gfe: " + (g.join(", ") || "nothing") + "; panel: " + info()["Readout gradient"]);
      const s = [...document.querySelectorAll("#diagram .gss-select")].map((e) => e.textContent), mm = +document.getElementById("k_sliceMm").value;
      const gss = (4 / ${rfMs} / (${GAMMA_HZ_PER_MT} / 1e6 * mm)).toFixed(1) + " mT/m";
      want(s.length === 1 && s[0] === gss, "under Gss: " + (s.join(", ") || "nothing") + "; expected " + gss + " for a " + mm + " mm slice");
      want(document.getElementById("diagram").textContent.includes("(under Gss: slice-select gradient; under Gpe: peak; under Gfe: readout gradient)"), "the caption does not say what the values under Gss, Gpe and Gfe are");
      return verdict(); })()`],
  ]),

  // the clock and the "what is happening now" line, read at every step of the time slider
  ["url", "?seq=SE&te=20&tr=100&bw=260&fov=240&matrix=128"],
  ["expect", "spin echo, moment by moment: excitation, k reversed by the 180° pulse half a TE later, echo (kx = 0) one TE after the excitation, on the right line", `(() => { ${KS}
    for (const [tr, line] of [[1, 0], [65, 64]]) {
      jump(tr); const tl = timeline(), tag = "TR " + tr + ": ";
      const ex = runs(tl, starting("RF excitation (90°): k is set to 0")), rf = runs(tl, starting("180° refocusing pulse: k jumps to −k")), adc = runs(tl, adcKey);
      if (ex.length !== 1 || rf.length !== 1 || adc.length !== 1) { bad.push(tag + ex.length + " excitations, " + rf.length + " refocusing pulses, " + adc.length + " read-outs named"); continue; }
      want(tl[500].t === 50, tag + "slider half way reads t = " + tl[500].t + " ms, expected 50");
      want(ex[0].at.k[0] === 0 && ex[0].at.k[1] === 0, tag + "k during the excitation " + ex[0].at.k);
      want(ex[0].at.g[0] === 0 && ex[0].at.g[1] === 0 && ex[0].at.g[2] > 0, tag + "gradients during the excitation " + ex[0].at.g);
      const before = tl[rf[0].pts[0].v - 1].k, after = tl[rf[0].pts[rf[0].pts.length - 1].v + 1].k;
      want(Math.abs(before[0]) > 60 && near(after[0], -before[0], 0.05) && near(after[1], -before[1], 0.05), tag + "k before the 180° pulse " + before + ", after " + after);
      want(near(rf[0].mid - ex[0].mid, 10, 0.11), tag + "180° pulse " + (rf[0].mid - ex[0].mid).toFixed(2) + " ms after the excitation, expected 10");
      want(near(crossing(adc[0].pts) - ex[0].mid, 20, 0.08), tag + "echo " + (crossing(adc[0].pts) - ex[0].mid).toFixed(2) + " ms after the excitation, expected TE 20");
      want(adc[0].key === "ADC sampling line " + line, tag + adc[0].key);
      want(near(adc[0].at.k[1], line - 64, 0.05), tag + "ky during the read-out " + adc[0].at.k[1] + ", expected " + (line - 64));
      want(adc[0].at.note.includes("gradients on: readout (Gx ") && near(adc[0].at.g[0], num("Readout gradient"), 0.051), tag + "read-out line: " + adc[0].at.note + " (panel: " + info()["Readout gradient"] + ")");
      const a = adc[0].pts[0], b = adc[0].pts[adc[0].pts.length - 1], rate = (b.k[0] - a.k[0]) / (b.t - a.t), expected = 1000 / num("Sample spacing");
      want(near(rate / expected, 1, 0.015), tag + "kx moves " + rate.toFixed(2) + " Δk per ms, expected " + expected.toFixed(2) + " (one per sample)");
      want(tl[600].note === "No gradients or RF at this moment.", tag + "at 60 ms: " + tl[600].note);
    }
    return verdict(); })()`],
  ["url", "?seq=GRE&flip=25&te=5&tr=20"],
  ["expect", "gradient echo, moment by moment: one excitation with the flip angle set, no 180° pulse, echo one TE after the excitation", `(() => { ${KS}
    const tl = timeline(), ex = runs(tl, starting("RF excitation (25°): k is set to 0")), adc = runs(tl, adcKey);
    want(ex.length === 1 && adc.length === 1, ex.length + " excitations of 25°, " + adc.length + " read-outs named");
    want(!tl.some((p) => p.note.includes("180°")), "a 180° pulse is named");
    if (!bad.length) want(near(crossing(adc[0].pts) - ex[0].mid, 5, 0.03), "echo " + (crossing(adc[0].pts) - ex[0].mid).toFixed(2) + " ms after the excitation, expected TE 5");
    return verdict(); })()`],
  ["url", "?seq=EPI&tr=100&matrix=32&te=40"],
  ["expect", "EPI, moment by moment: lines 0 to 31 in order, ky one step up per line, read-out direction alternating, centre line at TE", `(() => { ${KS}
    const tl = timeline(), ex = runs(tl, starting("RF excitation (90°)")), adc = runs(tl, adcKey);
    want(ex.length === 1, ex.length + " excitations");
    want(adc.map((r) => r.key).join() === Array.from({ length: 32 }, (_, n) => "ADC sampling line " + n).join(), "lines named: " + adc.map((r) => r.key.slice(18)).join(","));
    if (!bad.length) {
      adc.forEach((r, n) => { want(near(r.at.k[1], n - 16, 0.15), "line " + n + ": ky " + r.at.k[1]); want(r.at.g[0] * (n % 2 ? -1 : 1) > 0, "line " + n + ": Gx " + r.at.g[0]); });
      want(near(crossing(adc[16].pts) - ex[0].mid, 40, 0.08), "centre line echo " + (crossing(adc[16].pts) - ex[0].mid).toFixed(2) + " ms after the excitation, expected TE 40");
      want(near((adc[31].mid - adc[0].mid) / 31, num("Echo spacing"), 0.02), "lines " + ((adc[31].mid - adc[0].mid) / 31).toFixed(2) + " ms apart, panel: " + info()["Echo spacing"]);
    }
    return verdict(); })()`],
  ["url", "?seq=FSE&inv=IR&ti=20&tr=200&etl=4&matrix=128"],
  ["expect", "inversion and echo train, moment by moment: inversion one TI before the excitation, four echoes, the centre line in the effective echo at TE", `(() => { ${KS}
    const tl = timeline(), inv = runs(tl, starting("180° inversion pulse: Mz is flipped to −Mz")), ex = runs(tl, starting("RF excitation (90°)"));
    const rf = runs(tl, starting("180° refocusing pulse: k jumps to −k")), adc = runs(tl, adcKey);
    want(inv.length === 1 && ex.length === 1 && rf.length === 4 && adc.length === 4, inv.length + " inversions, " + ex.length + " excitations, " + rf.length + " refocusing pulses, " + adc.length + " read-outs named");
    if (!bad.length) {
      want(inv[0].at.k[0] === 0 && inv[0].at.k[1] === 0, "k during the inversion " + inv[0].at.k);
      want(near(ex[0].mid - inv[0].mid, 20, 0.25), "excitation " + (ex[0].mid - inv[0].mid).toFixed(2) + " ms after the inversion, expected TI 20");
      const centre = adc.findIndex((r) => r.key === "ADC sampling line 64");
      want(info()["Effective echo"] === (centre + 1) + " of 4", "the centre line is read in echo " + (centre + 1) + ", panel: effective echo " + info()["Effective echo"]);
      if (centre >= 0) want(near(crossing(adc[centre].pts) - ex[0].mid, num("TE"), 0.15), "centre line echo " + (crossing(adc[centre].pts) - ex[0].mid).toFixed(2) + " ms after the excitation, panel TE " + info()["TE"]);
      want(near((rf[3].mid - rf[0].mid) / 3, num("Echo spacing"), 0.1), "refocusing pulses " + ((rf[3].mid - rf[0].mid) / 3).toFixed(2) + " ms apart, panel: " + info()["Echo spacing"]);
    }
    return verdict(); })()`],
  ["url", "?seq=SE&slices=3&tr=100&order=sequential&gap=20&slice=5"],
  ["expect", "three slices, moment by moment: each slice named in turn with its own RF offset, the offsets one slice spacing apart", `(() => { ${KS}
    const tl = timeline(), cut = (n) => (n.startsWith("RF excitation of slice ") ? n.slice(0, n.indexOf(")") + 1) : null);
    const ex = runs(tl, cut), adc = runs(tl, adcKey), rf = runs(tl, (n) => (n.startsWith("180° refocusing pulse of slice ") ? n.slice(0, n.indexOf(")") + 1) : null));
    const hz = (r) => parseFloat(r.key.slice(r.key.indexOf("(offset ") + 8));
    want(ex.length === 3 && ex.every((r, j) => r.key.startsWith("RF excitation of slice " + (j + 1) + " (offset ")), "excitations named: " + ex.map((r) => r.key).join("; "));
    want(adc.map((r) => r.key).join() === "ADC sampling line 0 of slice 1,ADC sampling line 0 of slice 2,ADC sampling line 0 of slice 3", "read-outs named: " + adc.map((r) => r.key).join("; "));
    if (!bad.length) {
      const step = ${GAMMA_HZ_PER_MT / 1000} * ex[0].at.g[2] * num("Slice spacing"); // Hz = gamma x gradient x distance
      want(info()["Slice spacing"] === "6.0 mm", "slice spacing " + info()["Slice spacing"]);
      want(near(hz(ex[1]) - hz(ex[0]), step, 20) && near(hz(ex[2]) - hz(ex[1]), step, 20), "offsets " + ex.map(hz).join(", ") + " Hz, expected steps of " + step.toFixed(0));
      want(rf.length === 3 && rf.every((r, j) => hz(r) === hz(ex[j])), "refocusing offsets " + rf.map(hz).join(", ") + ", excitation offsets " + ex.map(hz).join(", "));
    }
    return verdict(); })()`],
  ["url", "?seq=DIXON&tr=20"],
  ["expect", "Dixon, moment by moment: two echoes of the same line read in opposite directions, at the in-phase and opposed-phase times of fat at 3 T", `(() => { ${KS}
    const tl = timeline(), i = info(), ex = runs(tl, starting("RF excitation (")), adc = runs(tl, adcKey);
    const ip = num("TE in-phase"), op = num("TE opposed-phase"), cycle = 1000 / (3.5e-6 * ${GAMMA_HZ_PER_MT} * 3000); // ms per turn of fat against water
    const first = ip < op ? "in-phase" : "opposed-phase", second = ip < op ? "opposed-phase" : "in-phase";
    want(i["Fat–water shift (3 T)"] === "447 Hz", "fat-water shift " + i["Fat–water shift (3 T)"]);
    want(near(ip / cycle, Math.round(ip / cycle), 0.01) && near(op / cycle - 0.5, Math.round(op / cycle - 0.5), 0.01), "TE in-phase " + ip + ", opposed-phase " + op + ", one turn " + cycle.toFixed(3) + " ms");
    want(ex.length === 1 && adc.map((r) => r.key).join(" / ") === "ADC sampling line 0 (echo 1, " + first + ", read left to right) / ADC sampling line 0 (echo 2, " + second + ", read right to left)", "read-outs named: " + adc.map((r) => r.key).join(" / "));
    if (!bad.length) {
      want(adc[0].at.g[0] > 0 && near(adc[1].at.g[0], -adc[0].at.g[0], 0.051) && near(adc[0].at.g[0], num("Readout gradient"), 0.051), "Gx " + adc[0].at.g[0] + " then " + adc[1].at.g[0] + ", panel " + i["Readout gradient"]);
      const t = adc.map((r) => crossing(r.pts) - ex[0].mid);
      want(near(t[0], Math.min(ip, op), 0.03) && near(t[1], Math.max(ip, op), 0.03), "echoes " + t.map((x) => x.toFixed(2)).join(" and ") + " ms after the excitation, panel " + Math.min(ip, op) + " and " + Math.max(ip, op));
    }
    return verdict(); })()`],
];

// ---- k-space explorer: playback speed and idle time (feature list rows F5, F6) ----
// watch(ms): the clock read at every animation frame for that long, as [{ tr, t }]. speed(v): picks a speed.
// These measure what the page does against the clock on the wall, so a busy computer can only make playback look
// slower, never faster: the lower limits are loose, the upper limits are tight.
const KP = `
  const watch = (ms) => new Promise((done) => { const seen = [], t0 = performance.now();
    const f = () => { const c = document.getElementById("clock").innerText;
      seen.push({ tr: parseInt(c.slice(3)), t: parseFloat(c.slice(c.indexOf("t = ") + 4)) });
      if (performance.now() - t0 < ms) requestAnimationFrame(f); else done(seen); };
    requestAnimationFrame(f); });
  const speed = (v) => { const e = document.getElementById("speed"); e.value = v; e.dispatchEvent(new Event("change", { bubbles: true })); };
  const press = (id) => document.getElementById(id).click();
`;
// "N ms per second": started inside a 20 ms read-out (no break to skip), the clock must advance N ms for each second.
const ksRate = (value, perSec, seconds) => [
  ["url", "?seq=GRE&bw=50&te=30&tr=100"],
  ["expect", `playback at "${perSec} ms per second" advances ${perSec} ms of the sequence each second`, `(async () => { ${KS} ${KP}
    let rate = 0;
    for (let attempt = 0; attempt < 3; attempt++) { // a busy computer drops frames: take the best of three
      speed("${value}"); const from = at(220).t; press("play"); const t0 = performance.now(), seen = await watch(${seconds * 1000}); press("play");
      rate = Math.max(rate, (seen[seen.length - 1].t - from) / ((performance.now() - t0) / 1000));
      want(seen.every((p) => p.tr === 1), "left the first TR");
      if (rate >= ${0.85 * perSec}) break;
    }
    want(rate >= ${0.85 * perSec} && rate <= ${1.08 * perSec}, rate.toFixed(2) + " ms per second");
    want(document.getElementById("play").textContent.includes("Play"), "the second press did not pause");
    return verdict(); })()`],
];
// "N TRs per second" and real time: which TR is reached after some seconds, and whether the clock was ever seen in
// the idle part of a TR (spin echo, TE 100, TR 500: nothing happens from about 3 to 49 ms, 53 to 98.6 ms and after 103.5 ms).
const ksTrRate = (value, name, seconds, lo, hi, idle) => [
  ["url", "?seq=SE&te=100&tr=500"],
  ["expect", `playback at "${name}": TR ${lo} to ${hi} is reached after ${seconds} s, and idle time is ${idle ? "played" : "skipped"}`, `(async () => { ${KS} ${KP}
    let seen = [], last = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      press("reset"); speed("${value}"); press("play"); seen = await watch(${seconds * 1000}); press("play");
      last = seen[seen.length - 1].tr; if (last >= ${lo}) break;
    }
    want(last >= ${lo} && last <= ${hi}, "reached TR " + last);
    const inBreak = seen.filter((p) => (p.t > 8 && p.t < 44) || (p.t > 58 && p.t < 94)).length, after = seen.filter((p) => p.t > 110 && p.t < 499).length;
    ${idle ? `want(inBreak > 0 && after > 0, "idle moments seen: " + inBreak + " in the breaks, " + after + " after the read-out, of " + seen.length + " frames");`
      : `want(inBreak === 0 && after === 0, "the clock was seen in idle time: " + inBreak + " frames in the breaks, " + after + " after the read-out");
    want(seen.some((p) => p.t > 0 && p.t < 3) && seen.some((p) => p.t > 49 && p.t < 53), "the excitation or the 180° pulse was not shown");`}
    return verdict(); })()`],
];
const KSPACE_PLAY = [
  ...ksRate("0.5", 0.5, 2), ...ksRate("2", 2, 1.5), ...ksRate("10", 10, 1),
  ...ksTrRate("tr1", "1 TR per second", 4, 4, 5, false),
  ...ksTrRate("tr10", "10 TRs per second", 2, 15, 21, false),
  ...ksTrRate("2", "2 ms per second", 3, 1, 1, false),
  ...ksTrRate("real", "Real time", 2, 4, 5, true),
];

// ---- k-space explorer: Dixon image buttons and automatic echo times (feature list rows E4, B8) ----
const KD = `
  const px = (cv) => cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
  const small = (kind) => document.querySelector("#dix_" + kind + " canvas");
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const meanAbs = (f) => { let s = 0, n = 0; const ip = px(small("ip")), op = px(small("op")), w = px(small("water")), fa = px(small("fat"));
    for (let i = 0; i < ip.length; i += 4) { s += f(ip[i], op[i], w[i], fa[i]); n++; } return s / n; };
  const tick = (id, on) => { const e = document.getElementById(id); e.checked = on; e.dispatchEvent(new Event("change", { bubbles: true })); };
  const slide = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); };
  const query = () => new URLSearchParams(location.search);
`;
const KSPACE_DIXON = [
  ["url", "?seq=DIXON"], ["click", "fillAll"], ["wait", 800],
  ["expect", "Dixon: each image button shows its own image, marks itself and names it in the heading", `(() => { ${KS} ${KD}
    const names = { ip: "In-phase", op: "Opposed-phase", water: "Water", fat: "Fat" }, main = document.getElementById("rCanvas");
    for (const kind of Object.keys(names)) {
      document.getElementById("dix_" + kind).click();
      const pressed = Object.keys(names).filter((k) => document.getElementById("dix_" + k).getAttribute("aria-pressed") === "true").join();
      want(pressed === kind, kind + ": buttons marked " + pressed);
      want(document.getElementById("rTitle").textContent === names[kind] + " image (samples so far)", kind + ": heading " + document.getElementById("rTitle").textContent);
      want(main.width > 1 && same(px(main), px(small(kind))), kind + ": the large image is not the button's picture");
      for (const other of Object.keys(names)) if (other !== kind) want(!same(px(main), px(small(other))), kind + ": the large image equals the " + other + " picture");
    }
    return verdict(); })()`],
  ["expect", "Dixon: the four images fit together (on the shared grey scale, neither water nor fat is brighter than the brighter of the two echoes)", `(() => { ${KS} ${KD}
    // water = |in-phase + opposed-phase| / 2 and fat = |in-phase − opposed-phase| / 2, so each is at most the larger echo
    const sum = meanAbs((ip, op, w) => (w > Math.max(ip, op) + 1 ? 1 : 0)), diff = meanAbs((ip, op, w, f) => (f > Math.max(ip, op) + 1 ? 1 : 0));
    const bright = meanAbs((ip) => ip), fat = meanAbs((ip, op, w, f) => f), water = meanAbs((ip, op, w) => w);
    want(bright > 5 && fat > 0.5 && water > fat, "mean grey: in-phase " + bright.toFixed(1) + ", water " + water.toFixed(1) + ", fat " + fat.toFixed(1));
    want(sum < 0.002, "water is brighter than both echoes in " + (100 * sum).toFixed(2) + " % of the pixels");
    want(diff < 0.002, "fat is brighter than both echoes in " + (100 * diff).toFixed(2) + " % of the pixels");
    return verdict(); })()`],
  ["url", "?seq=DIXON&b0=300"], ["click", "fillAll"], ["wait", 800],
  ["expect", "Dixon with B0 non-uniformity: the B0 map button shows the map, with its own heading", `(() => { ${KS} ${KD}
    document.getElementById("dix_b0").click();
    const main = document.getElementById("rCanvas"), d = px(main); let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); }
    want(document.getElementById("dixonBar").dataset.view === "b0" && document.getElementById("dix_b0").getAttribute("aria-pressed") === "true", "view " + document.getElementById("dixonBar").dataset.view);
    want(document.getElementById("rTitle").textContent === "B0 map assumed (not measured)", "heading " + document.getElementById("rTitle").textContent);
    want(same(d, px(small("b0"))) && !same(d, px(small("water"))), "the large image is not the B0 button's picture");
    want(hi - lo > 60, "the map is flat: grey " + lo + " to " + hi);
    return verdict(); })()`],
  ["url", "?seq=DIXON"],
  ["expect", "Dixon echo times: automatic by default (sliders disabled, showing the times played); by hand they start there, can be moved, and go into the address; ticking again restores them", `(() => { ${KS} ${KD}
    const op = () => document.getElementById("k_TEop"), ip = () => document.getElementById("k_TEip"), shown = (k) => document.getElementById("k_" + k + "V").textContent;
    const auto = { ip: info()["TE in-phase"], op: info()["TE opposed-phase"] };
    want(document.getElementById("k_dixAuto").checked && op().disabled && ip().disabled, "automatic: tick " + document.getElementById("k_dixAuto").checked + ", sliders disabled " + op().disabled + " " + ip().disabled);
    want(shown("TEip") + " ms" === auto.ip && shown("TEop") + " ms" === auto.op, "automatic: sliders read " + shown("TEip") + " and " + shown("TEop") + ", panel " + auto.ip + " and " + auto.op);
    want(!query().has("auto") && !query().has("teip"), "automatic: address " + location.search);
    tick("k_dixAuto", false);
    want(!op().disabled && !ip().disabled, "by hand: sliders still disabled");
    want(info()["TE in-phase"] === auto.ip && info()["TE opposed-phase"] === auto.op && shown("TEip") + " ms" === auto.ip, "by hand, before moving: panel " + info()["TE in-phase"] + " and " + info()["TE opposed-phase"]);
    want(query().get("auto") === "0" && query().get("teip") === String(parseFloat(auto.ip)) && query().get("teop") === String(parseFloat(auto.op)), "by hand: address " + location.search);
    slide("k_TEip", 6.71);
    want(info()["TE in-phase"] === "6.71 ms" && shown("TEip") === "6.71" && query().get("teip") === "6.71", "in-phase moved to 6.71: panel " + info()["TE in-phase"] + ", slider " + shown("TEip") + ", address " + location.search);
    want(info()["TE opposed-phase"] === auto.op && alerts().length === 0, "in-phase moved to 6.71: opposed-phase " + info()["TE opposed-phase"] + ", messages " + alerts().join("; "));
    tick("k_dixAuto", true);
    want(op().disabled && ip().disabled && info()["TE in-phase"] === auto.ip && shown("TEip") + " ms" === auto.ip && !query().has("auto") && !query().has("teip"),
      "automatic again: panel " + info()["TE in-phase"] + ", slider " + shown("TEip") + ", address " + location.search);
    return verdict(); })()`],
];

// ---- k-space explorer: sliders, their read-outs and the page address (feature list rows B3, B5, B10, J1) ----
const KC = `
  const el = (id) => document.getElementById(id);
  const slide = (id, v) => { const e = el(id); if (!e) throw new Error("no control #" + id); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); };
  const pick = (id, v) => { const e = el(id); if (!e) throw new Error("no control #" + id); e.value = v; e.dispatchEvent(new Event("change", { bubbles: true })); };
  const tickBox = (id, on) => { const e = el(id); if (!e) throw new Error("no control #" + id); e.checked = on; e.dispatchEvent(new Event("change", { bubbles: true })); };
  const query = () => new URLSearchParams(location.search);
  const diagram = () => el("diagram").innerHTML;
  const pixels = (c) => c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  const differ = (a, b) => { if (a.length !== b.length) return 255; let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]); return s / (a.length / 4); };
  const meanGrey = (c) => { const d = pixels(c); let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clockTr = () => parseInt(el("clock").innerText.slice(3));
  const clockT = () => { const c = el("clock").innerText; return parseFloat(c.slice(c.indexOf("t = ") + 4)); };
`;
// One slider moved: its read-out, the address, the panel and the diagram follow, and the finished image is a different one.
const ksSlider = (query, key, param, value, name, extra, image = true) => [
  ["url", query], ["click", "fillAll"], ["wait", 1200],
  ["expect", `the ${name} slider (${query}, moved to ${value}): its read-out, the page address, the panel, the diagram${image ? " and the image" : ""} follow`, `(async () => { ${KS} ${KC}
    const before = { svg: diagram(), img: pixels(el("rCanvas")) };
    slide("k_${key}", ${value});
    want(el("k_${key}V").textContent === "${value}", "the number beside the slider: " + el("k_${key}V").textContent);
    want(query().get("${param}") === "${value}", "page address: ${param}=" + query().get("${param}"));
    want(diagram() !== before.svg, "the diagram did not change");
    const i = info(); ${extra}
    el("fillAll").click(); await sleep(1500);
    const d = differ(pixels(el("rCanvas")), before.img);
    ${image ? `want(d > 3, "the finished image changed by only " + d.toFixed(2) + " grey levels on average");` : ""}
    return verdict(); })()`],
];
const KSPACE_SLIDERS = [
  ...ksSlider("?seq=SE&te=20&tr=500", "TE", "te", 100, "TE", `want(i["TE"] === "100.00 ms", "panel TE " + i["TE"]);`),
  ...ksSlider("?seq=SE&te=20&tr=500", "TR", "tr", 2000, "TR", `want(i["TR"] === "2000 ms", "panel TR " + i["TR"]); want(i["Scan time"] === "4:16", "scan time " + i["Scan time"] + ", expected 4:16 (128 TRs of 2 s)");`),
  ...ksSlider("?seq=GRE&te=5&tr=100&flip=20", "flip", "flip", 70, "flip angle", `want(el("diagram").textContent.includes("70°") && !el("diagram").textContent.includes("20°"), "the diagram's pulse is not labelled 70°");`),
  ...ksSlider("?seq=FSE&te=80&tr=3000&etl=8", "ETL", "etl", 4, "echo train length", `want(i["TRs to fill k-space"] === "32", "TRs to fill k-space " + i["TRs to fill k-space"] + ", expected 32 (128 lines, 4 per TR)");
    want(el("diagram").querySelectorAll("title").length < new DOMParser().parseFromString(before.svg, "text/html").querySelectorAll("title").length, "the diagram has no fewer gradient lobes with 4 echoes than with 8");`, false),

  // FOV, bandwidth and slice thickness: every number worked out here from the sliders' values
  ["url", "?seq=SE&te=30&tr=500&bw=260"],
  ["expect", "the FOV, bandwidth and slice sliders: read-out gradient, sample spacing, read-out duration, minimum TE and the slice-select gradient follow, in the panel and under Gfe and Gss", `(() => { ${KS} ${KC}
    const G = ${GAMMA_HZ_PER_MT};
    const check = (tag) => { const fov = +el("k_fov").value, bw = +el("k_bw").value, mm = +el("k_sliceMm").value, n = +el("k_matrix").value, i = info();
      want(near(num("Readout gradient"), bw * n / (G * fov / 1000), 0.006), tag + ": read-out gradient " + i["Readout gradient"] + ", expected " + (bw * n / (G * fov / 1000)).toFixed(2));
      want(near(num("Sample spacing"), 1e6 / (bw * n), 0.06), tag + ": sample spacing " + i["Sample spacing"] + ", expected " + (1e6 / (bw * n)).toFixed(1));
      want(near(num("Readout duration"), 1000 / bw, 0.006), tag + ": read-out duration " + i["Readout duration"] + ", expected " + (1000 / bw).toFixed(2));
      const gfe = el("diagram").querySelector(".gfe-readout")?.textContent, gss = el("diagram").querySelector(".gss-select")?.textContent;
      want(gfe === i["Readout gradient"], tag + ": under Gfe " + gfe + ", panel " + i["Readout gradient"]);
      want(gss === (4 / 2 / (G / 1e6 * mm)).toFixed(1) + " mT/m", tag + ": under Gss " + gss + ", expected " + (4 / 2 / (G / 1e6 * mm)).toFixed(1) + " mT/m");
      return { g: num("Readout gradient"), minTE: num("Minimum TE"), gss: parseFloat(gss) }; };
    const a = check("at the start");
    slide("k_fov", 300); want(query().get("fov") === "300", "page address: fov=" + query().get("fov"));
    const b = check("FOV 300 mm"); want(b.g < a.g, "a wider FOV did not lower the read-out gradient");
    slide("k_bw", 100); want(query().get("bw") === "100", "page address: bw=" + query().get("bw"));
    const c = check("100 Hz/pixel"); want(c.g < b.g && c.minTE > b.minTE + 5, "a lower bandwidth: gradient " + b.g + " to " + c.g + ", minimum TE " + b.minTE + " to " + c.minTE + " (a 10 ms read-out needs a much longer minimum TE)");
    slide("k_sliceMm", 2.5); want(query().get("slice") === "2.5", "page address: slice=" + query().get("slice"));
    const d = check("slice 2.5 mm"); want(d.gss > 1.9 * c.gss && d.g === c.g, "half the thickness: slice-select gradient " + c.gss + " to " + d.gss + ", read-out gradient " + c.g + " to " + d.g);
    return verdict(); })()`],
];

// Every slider the page shows for a sequence is moved in turn: the number beside it and the page address follow.
const KS_PARAM = { TE: "te", TR: "tr", flip: "flip", ETL: "etl", TI: "ti", TI1: "ti1", TI2: "ti2", invThick: "invt", fov: "fov", bw: "bw", sliceMm: "slice",
  slices: "slices", gapPct: "gap", TEop: "teop", TEip: "teip", b0Hz: "b0" };
const ksSweep = (query, keys) => [
  ["url", query],
  ["expect", `every slider shown (${query}): the number beside it and the page address follow it (${keys.join(", ")})`, `(() => { ${KS} ${KC}
    const PARAM = ${JSON.stringify(KS_PARAM)}, moved = [];
    for (const id of [...document.querySelectorAll("#controls input[type=range]")].map((e) => e.id)) {
      const e = el(id), key = id.slice(2);
      if (e.disabled || !e.checkVisibility()) continue;
      const lo = +e.min, hi = +e.max, st = +e.step, cur = +e.value;
      let v = lo + Math.round((hi - lo) * 0.6 / st) * st;
      if (Math.abs(v - cur) < st / 2) v = lo + Math.round((hi - lo) * 0.3 / st) * st;
      if (key === "slices") v = cur === 3 ? 2 : 3; // a few slices, so the rest of the sweep stays quick
      slide(id, v); moved.push(key);
      const shown = el(id + "V").textContent, now = +el(id).value, two = key === "TEop" || key === "TEip";
      want(Math.abs(now - v) < st / 2 && now !== cur, key + " slider did not move to " + v + " (at " + now + ")");
      want(+shown === now && (!two || shown === now.toFixed(2)), "beside the " + key + " slider: " + shown + ", slider at " + now);
      want(query().has(PARAM[key]) && +query().get(PARAM[key]) === now, "page address: " + PARAM[key] + "=" + query().get(PARAM[key]) + ", " + key + " slider at " + now);
    }
    want(moved.join(", ") === ${JSON.stringify(keys.join(", "))}, "sliders moved: " + moved.join(", "));
    return verdict(); })()`],
];
const KSPACE_ADDRESS = [
  ...ksSweep("?seq=SE&inv=IR&slices=3", ["TE", "TR", "TI", "invThick", "fov", "bw", "sliceMm", "slices", "gapPct"]),
  ...ksSweep("?seq=FSE&inv=DIR", ["TE", "TR", "ETL", "TI1", "TI2", "fov", "bw", "sliceMm", "slices", "gapPct"]),
  ...ksSweep("?seq=GRE", ["TE", "TR", "flip", "fov", "bw", "sliceMm", "slices", "gapPct"]),
  ...ksSweep("?seq=EPI", ["TE", "TR", "fov", "bw", "sliceMm", "slices", "gapPct"]),
  ...ksSweep("?seq=DIXON&auto=0&b0=150", ["TR", "flip", "TEop", "TEip", "b0Hz", "fov", "bw", "sliceMm", "slices", "gapPct"]),

  // menus, tick boxes and the selected slice, then the address that results is opened again
  ["url", "?seq=SE&slices=6"],
  ["expect", "menus, the pass setting and a click on a slice are each written to the page address", `(async () => { ${KS} ${KC}
    const q = (k) => query().get(k), say = (k, v) => want(q(k) === v, "page address: " + k + "=" + q(k) + ", expected " + v);
    pick("k_matrix", 64); say("matrix", "64");
    pick("k_gMax", 80); say("gmax", "80");
    pick("k_slew", 200); say("slew", "200");
    pick("k_sliceOrder", "interleaved"); say("order", "interleaved");
    pick("k_conc", 2); say("conc", "2");
    want(!el("passEndWrap").hidden, "with two passes the 'At the end of a pass' menu is not shown");
    pick("passEnd", "all"); say("passes", "all");
    pick("k_inversion", "IR"); say("inv", "IR");
    document.querySelector('#strip figure[data-j="4"]').click(); say("sel", "4");
    want(document.querySelector("#strip figure.sel")?.dataset.j === "4", "slice 5 is not marked as selected in the strip");
    if (!el("phantomSrc").hidden) { pick("phantomSrc", "generated"); await sleep(600); say("phantom", "generated"); }
    await sleep(1200);
    const controls = Object.fromEntries([...document.querySelectorAll("#controls input, #controls select, #passEnd, #phantomSrc")].map((e) => [e.id, e.type === "checkbox" ? e.checked : e.value]));
    sessionStorage.setItem("kx.check", JSON.stringify({ search: location.search, info: info(), controls }));
    return verdict(); })()`],
  ["open", "location.href"], ["wait", 1200],
  ["expect", "that address, opened again, gives the same settings and the same information panel", `(() => { ${KS} ${KC}
    const was = JSON.parse(sessionStorage.getItem("kx.check") ?? "null"); sessionStorage.removeItem("kx.check");
    if (!was) return "nothing was saved by the step before";
    want(location.search === was.search && was.search.length > 60, "address now " + location.search + ", was " + was.search);
    const controls = Object.fromEntries([...document.querySelectorAll("#controls input, #controls select, #passEnd, #phantomSrc")].map((e) => [e.id, e.type === "checkbox" ? e.checked : e.value]));
    for (const id of new Set([...Object.keys(was.controls), ...Object.keys(controls)])) want(String(controls[id]) === String(was.controls[id]), id + " is " + controls[id] + ", was " + was.controls[id]);
    const i = info();
    for (const k of new Set([...Object.keys(was.info), ...Object.keys(i)])) want(i[k] === was.info[k], "panel " + k + ": " + i[k] + ", was " + was.info[k]);
    want(Object.keys(i).length >= 8, "the panel has only " + Object.keys(i).length + " lines");
    want(document.querySelector("#strip figure.sel")?.dataset.j === "4", "slice 5 is not the selected one");
    return verdict(); })()`],
  ["url", "?seq=DIXON"],
  ["expect", "Dixon tick boxes and the sequence menu are written to the page address", `(() => { ${KS} ${KC}
    const q = (k) => query().get(k);
    want(!query().has("b0") && !query().has("auto"), "address before any change: " + location.search);
    tickBox("k_b0On", true); want(q("b0") === "150", "B0 non-uniformity ticked: b0=" + q("b0"));
    tickBox("k_dixAuto", false); want(q("auto") === "0" && query().has("teop") && query().has("teip"), "automatic times unticked: " + location.search);
    pick("k_seq", "EPI"); want(q("seq") === "EPI" && !query().has("teop") && !query().has("b0") && !query().has("flip") && q("matrix") === "64", "after choosing EPI: " + location.search);
    return verdict(); })()`],
  ["url", "?seq=XYZ&te=9999&tr=1&matrix=100&fov=5&bw=1e9&slice=abc&slices=0&gmax=55&slew=1&order=up&inv=TRIPLE&sel=77&conc=-3"],
  ["expect", "an address with values that are out of range or not allowed: the page opens with each one ignored or brought into range", `(() => { ${KS} ${KC}
    const v = (id) => el(id)?.value;
    want(v("k_seq") === "SE", "sequence " + v("k_seq"));
    want(v("k_TE") === "200" && v("k_TR") === "10", "TE " + v("k_TE") + " (limit 200), TR " + v("k_TR") + " (limit 10)");
    want(v("k_matrix") === "128", "matrix " + v("k_matrix") + " (nearest to 100 is 128)");
    want(v("k_fov") === "120" && v("k_bw") === "3000", "FOV " + v("k_fov") + " (limit 120), bandwidth " + v("k_bw") + " (limit 3000)");
    want(v("k_sliceMm") === "5" && v("k_slices") === "1", "slice " + v("k_sliceMm") + " (default 5), slices " + v("k_slices") + " (limit 1)");
    want(v("k_gMax") === "40" && v("k_slew") === "150" && v("k_inversion") === "none", "max gradient " + v("k_gMax") + ", slew " + v("k_slew") + ", inversion " + v("k_inversion"));
    want(info()["TE"] === "200.00 ms", "panel TE " + info()["TE"] + " (the limit is 200 ms)");
    want(near(num("Readout gradient"), 3000 * 128 / (${GAMMA_HZ_PER_MT} * 0.12), 0.006), "read-out gradient " + info()["Readout gradient"] + ", expected that of 3000 Hz/pixel, matrix 128, FOV 120 mm");
    want(Object.keys(info()).length >= 6 && el("diagram").querySelector("svg"), "the panel or the diagram did not draw");
    return verdict(); })()`],
];

const KFIT = `
  const fit = () => { const svg = el("diagram").querySelector("svg"), W = svg.viewBox.baseVal.width, cw = el("diagram").clientWidth;
    const ticks = [...svg.querySelectorAll('text[text-anchor="middle"]')].filter((t) => String(parseInt(t.textContent)) === t.textContent && +t.textContent > 0 && +t.textContent < 100);
    const tick = ticks[ticks.length - 1]; at(+tick.textContent * 10); // TR 100 ms: the time slider's 0 to 1000 is 0 to 100 ms
    const line = el("cursor").querySelector("line");
    want(W === Math.max(700, cw), "the diagram is drawn " + W + " wide in a box " + cw + " wide");
    want(Math.abs(svg.getBoundingClientRect().width - cw) < 1.5, "the diagram is shown " + svg.getBoundingClientRect().width.toFixed(0) + " px wide in a box " + cw + " px wide");
    want(el("cursor").viewBox.baseVal.width === W, "the cursor layer is " + el("cursor").viewBox.baseVal.width + " wide, the diagram " + W);
    want(line && near(+line.getAttribute("x1"), +tick.getAttribute("x"), 0.3), "cursor at x = " + line?.getAttribute("x1") + ", the label '" + tick.textContent + " ms' at x = " + tick.getAttribute("x"));
    return { W }; };
`;
// ---- k-space explorer: smaller items (feature list rows F2, C3, F12, H9, H10, H11, J3, K3) ----
const KSPACE_SMALL = [
  // F2: the TR buttons
  ["url", "?seq=SE&matrix=32"],
  ["expect", "◀ TR and TR ▶: each moves one TR and returns to time 0; ◀ TR is disabled at the first TR and TR ▶ at the last", `(() => { ${KS} ${KC}
    const prev = el("prevTr"), next = el("nextTr"), state = () => "TR " + clockTr() + ", t = " + clockT() + ", ◀ " + (prev.disabled ? "off" : "on") + ", ▶ " + (next.disabled ? "off" : "on");
    want(clockTr() === 1 && prev.disabled && !next.disabled, "on opening: " + state());
    at(400); want(clockT() > 100, "the time slider did not move the clock");
    next.click(); want(clockTr() === 2 && clockT() === 0 && +el("time").value === 0 && +el("trJump").value === 2 && !prev.disabled, "after TR ▶: " + state() + ", sliders " + el("trJump").value + " and " + el("time").value);
    next.click(); at(700); prev.click(); want(clockTr() === 2 && clockT() === 0 && +el("time").value === 0, "after TR ▶ then ◀ TR: " + state());
    prev.click(); want(clockTr() === 1 && prev.disabled, "back at the first TR: " + state());
    prev.click(); want(clockTr() === 1, "◀ TR at the first TR: " + state());
    jump(32); want(clockTr() === 32 && next.disabled && !prev.disabled, "at the last TR: " + state());
    next.click(); want(clockTr() === 32, "TR ▶ at the last TR: " + state());
    prev.click(); want(clockTr() === 31 && !next.disabled && +el("trJump").value === 31, "◀ TR from the last TR: " + state());
    return verdict(); })()`],
  ["url", "?seq=EPI"],
  ["expect", "single-shot EPI has one TR: both TR buttons are disabled", `document.getElementById("prevTr").disabled && document.getElementById("nextTr").disabled
    || "◀ TR " + (document.getElementById("prevTr").disabled ? "off" : "on") + ", TR ▶ " + (document.getElementById("nextTr").disabled ? "off" : "on")`],

  // C3: the two diagram views
  ["url", "?seq=SE&te=20&tr=500"],
  ["expect", "'Zoom to the centre echo': the diagram shows a short window centred on the echo of the centre line, the pulses outside it are not drawn, and the cursor shows only inside it; 'Whole TR' restores it", `(() => { ${KS} ${KC}
    const view = (v) => { const r = document.querySelector('input[name=view][value="' + v + '"]'); r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); };
    const labelled = (p) => [...el("diagram").querySelectorAll("text")].some((t) => t.textContent.trim() === p), cursorLine = () => el("cursor").querySelector("line") !== null, note = () => el("viewNote").textContent;
    jump(65); const echo = runs(timeline(), adcKey)[0]; at(0);
    want(note() === "" && labelled("90°") && labelled("180°") && cursorLine(), "whole TR: note '" + note() + "', 90° " + labelled("90°") + ", 180° " + labelled("180°") + ", cursor " + cursorLine());
    view("echo");
    const n = note(), w = n.slice(8, n.indexOf(" ms")).split("–").map(Number);
    want(n.startsWith("Showing ") && n.endsWith("around the echo of line 64."), "note: " + n);
    want(w[0] < echo.t0 && w[1] > echo.t1 && near((w[0] + w[1]) / 2, echo.mid, 0.3), "window " + w.join(" to ") + " ms; the read-out runs " + echo.t0 + " to " + echo.t1 + " ms");
    want(w[1] - w[0] < 30 && w[1] - w[0] > 2 * (echo.t1 - echo.t0), "window " + (w[1] - w[0]).toFixed(1) + " ms long (TR 500 ms, read-out " + (echo.t1 - echo.t0).toFixed(1) + " ms)");
    want(!labelled("90°") && !labelled("180°"), "a pulse outside the window is still labelled");
    want(!cursorLine(), "the cursor is drawn at t = 0, outside the window");
    at(Math.round(echo.mid / 500 * 1000)); want(cursorLine(), "the cursor is not drawn at the echo");
    const ticks = [...el("diagram").querySelectorAll('text[text-anchor="middle"]')].map((t) => t.textContent).filter((c) => String(parseFloat(c)) === c).map(Number);
    want(ticks.length >= 3 && ticks.every((v) => v >= w[0] - 0.01 && v <= w[1] + 0.01), "time-axis labels " + ticks.join(", ") + " for the window " + w.join(" to "));
    view("tr"); at(0);
    want(note() === "" && labelled("90°") && labelled("180°") && cursorLine(), "back to whole TR: note '" + note() + "', 90° " + labelled("90°") + ", cursor " + cursorLine());
    return verdict(); })()`],

  // F12: the hint shown while playing with the diagram out of view
  ["url", "?seq=SE&slices=3"],
  ["expect", "the hint 'The pulse sequence is playing above' shows only while playing with the diagram out of view; 'Show it' scrolls the diagram back into view; 'Got it' hides it", `(async () => { ${KS} ${KC}
    const hint = el("seqHint"), up = () => !hint.hidden && hint.checkVisibility(), down = async () => { window.scrollTo(0, document.documentElement.scrollHeight); await sleep(400); };
    if (localStorage.getItem("kx.seqHintOff")) return "the browser already remembers 'Got it' before the check started";
    want(!up(), "shown on opening");
    await down(); want(el("diagramPanel").getBoundingClientRect().bottom < 0, "the diagram is still in view at the bottom of the page"); want(!up(), "shown while nothing is playing");
    el("play").click(); await sleep(500);
    want(up() && hint.innerText.includes("The pulse sequence is playing above"), "not shown while playing with the diagram out of view");
    el("seqHintShow").click(); await sleep(1800);
    const r = el("diagramPanel").getBoundingClientRect();
    want(r.top > -10 && r.top < innerHeight / 2, "'Show it' left the diagram's top at " + r.top.toFixed(0) + " px");
    want(!up(), "still shown with the diagram in view"); want(el("play").innerText.includes("Pause"), "'Show it' stopped the playback");
    await down(); want(up(), "not shown again after scrolling down");
    el("seqHintOk").click(); want(!up(), "still shown after 'Got it'");
    want(localStorage.getItem("kx.seqHintOff") === "1", "'Got it' is not remembered");
    return verdict(); })()`],
  ["url", "?seq=SE&slices=3"],
  ["expect", "after 'Got it' the hint stays hidden on the next visit", `(async () => { ${KS} ${KC}
    const remembered = localStorage.getItem("kx.seqHintOff") === "1";
    window.scrollTo(0, document.documentElement.scrollHeight); await sleep(400); el("play").click(); await sleep(500);
    const shown = !el("seqHint").hidden; el("play").click();
    localStorage.removeItem("kx.seqHintOff"); // leave the browser as it was found
    return (remembered && !shown) || "remembered: " + remembered + ", hint shown: " + shown; })()`],

  // H9, H10: the slice-profile plot
  ["url", "?seq=GRE&slices=5&tr=300&flip=90&gap=0&order=sequential&matrix=64"],
  ["expect", "tissue menu on the profile plot: at the selected slice's centre the blue Mz curve is 1 − exp(−TR/T1) for each tissue (90° pulses, TR 300 ms; T1 832, 1331, 4000 and 365 ms)", `(() => { ${KS} ${KC}
    const p = el("profilePlot"), T1 = { WM: 832, GM: 1331, CSF: 4000, Fat: 365 }, got = {};
    const band = p.layout.shapes.find((s) => s.fillcolor === "rgba(255,215,0,0.12)"), z0 = (band.x0 + band.x1) / 2;
    for (const t of Object.keys(T1)) {
      pick("profileTissue", t);
      const mz = p.data[p.data.length - 1], k = mz.x.reduce((best, x, i) => (Math.abs(x - z0) < Math.abs(mz.x[best] - z0) ? i : best), 0);
      got[t] = mz.y[k];
      want(mz.name === "Mz just before slice 3's excitation", t + ": the last curve is '" + mz.name + "'");
      want(near(mz.y[k], 1 - Math.exp(-300 / T1[t]), 0.03), t + ": Mz " + mz.y[k].toFixed(3) + " at the slice centre, expected " + (1 - Math.exp(-300 / T1[t])).toFixed(3));
    }
    want(got.Fat > got.WM && got.WM > got.GM && got.GM > got.CSF, "order of Mz: " + JSON.stringify(got));
    pick("profileTissue", "WM");
    return verdict(); })()`],
  ["expect", "a click on a slice's gold curve in the profile plot selects that slice (strip, page address and the Mz curve's name follow)", `(async () => { ${KS} ${KC}
    const p = el("profilePlot"); p.scrollIntoView({ block: "center" }); await sleep(300);
    const clickCurve = async (j) => { const tr = p.data[j], k = tr.y.reduce((best, y, i) => (y > tr.y[best] ? i : best), 0), fl = p._fullLayout, box = p.getBoundingClientRect();
      const x = box.left + fl.xaxis._offset + fl.xaxis.l2p(tr.x[k]), y = box.top + fl.yaxis._offset + fl.yaxis.l2p(tr.y[k]), layer = p.querySelector(".nsewdrag");
      for (const type of ["mousemove", "mousedown", "mouseup", "click"]) { const target = type === "mouseup" ? document : layer;
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0, buttons: type === "mousedown" ? 1 : 0 })); await sleep(120); }
      await sleep(500); };
    const sel = () => document.querySelector("#strip figure.sel")?.dataset.j;
    want(sel() === "2", "on opening the selected slice is " + sel());
    await clickCurve(0);
    want(sel() === "0" && query().get("sel") === "0", "after a click on slice 1's curve: selected " + sel() + ", address sel=" + query().get("sel"));
    want(p.data[p.data.length - 1].name === "Mz just before slice 1's excitation" && p.data[0].name === "Slice 1 (selected)", "curves: '" + p.data[0].name + "', '" + p.data[p.data.length - 1].name + "'");
    await clickCurve(4);
    want(sel() === "4" && query().get("sel") === "4", "after a click on slice 5's curve: selected " + sel() + ", address sel=" + query().get("sel"));
    await clickCurve(p.data.length - 1);
    want(sel() === "4", "a click on the blue Mz curve changed the selected slice to " + sel());
    return verdict(); })()`],

  // H11: one window and level for every thumbnail
  ["url", "?seq=GRE&slices=5&tr=300&flip=90&gap=0&order=sequential&matrix=64"], ["click", "fillAll"], ["wait", 2500],
  ["expect", "thumbnails share one window and level: the middle slice, which loses signal to its neighbours with no gap, is dimmer than the same slice with a 100 % gap", `(async () => { ${KS} ${KC}
    const mid = () => document.querySelector('#strip figure[data-j="2"]'), cap = () => mid().querySelector(".cap-val").textContent, pct = () => parseFloat(cap().slice(cap().indexOf(" ") + 1).replace("−", "-"));
    const g0 = meanGrey(mid().querySelector("canvas.thumb")), c0 = cap(), p0 = pct();
    slide("k_gapPct", 100); el("fillAll").click(); await sleep(2500);
    const g1 = meanGrey(mid().querySelector("canvas.thumb")), c1 = cap(), p1 = pct();
    want(g0 > 5 && g1 > 5, "a thumbnail is black: mean grey " + g0.toFixed(1) + " and " + g1.toFixed(1));
    want(p0 < -10 && Math.abs(p1) < 2, "labels: '" + c0 + "' with no gap, '" + c1 + "' with a 100 % gap");
    want(g0 < 0.7 * g1, "mean grey " + g0.toFixed(1) + " with no gap (" + c0 + "), " + g1.toFixed(1) + " with a 100 % gap (" + c1 + ")");
    return verdict(); })()`],

  // J3: links
  ["url", ""],
  ["expect", "links in the header, the 'Background' and 'Related' line, the notes and the footer: each one on this site opens an existing page (and the place in it that it names); each one off the site is a full https address", `(async () => { ${KS} ${KC}
    const links = [...document.querySelectorAll("header a[href], p.related a[href], main p.caption a[href], footer a[href]")], pages = new Map(); let here = 0, away = 0;
    for (const a of links) { const u = new URL(a.href), name = a.textContent.trim() + " (" + a.getAttribute("href") + ")";
      if (u.origin !== location.origin) { away++; want(u.protocol === "https:" && u.hostname.includes("."), name + " is not a full https address"); continue; }
      here++;
      if (!pages.has(u.pathname)) { const r = await fetch(u.pathname); pages.set(u.pathname, { ok: r.ok, status: r.status, text: r.ok ? await r.text() : "" }); }
      const pg = pages.get(u.pathname);
      want(pg.ok, name + " gives HTTP " + pg.status);
      if (pg.ok && u.hash) want(pg.text.includes('id="' + u.hash.slice(1) + '"'), name + ": the page has no place named " + u.hash);
    }
    want(here >= 7 && away >= 2, "found " + here + " links on this site and " + away + " off it");
    const ex = document.querySelector('p.related a[href*="explainers/"]');
    want(ex && ex.target === "_blank" && ex.rel.includes("noopener"), "the explainer link does not open in a new tab");
    return verdict(); })()`],

  // K3: window resize (KFIT)
  ["url", "?seq=SE&te=20&tr=100"],
  ["expect", "at the usual window width the diagram fills its box and the cursor sits on the time-axis label for its time", `(() => { ${KS} ${KC}
    ${KFIT}
    const f = fit(); window.__kxWidth = f.W; return verdict(); })()`],
  ["viewport", 1100], ["wait", 500],
  ["expect", "window made narrower (1100 px): the diagram is redrawn to the new width and the cursor still sits on the time-axis label for its time", `(() => { ${KS} ${KC}
    ${KFIT}
    const f = fit(); want(f.W < window.__kxWidth - 100, "diagram width " + f.W + ", was " + window.__kxWidth); return verdict(); })()`],
  ["viewport", 1440], ["wait", 500],
  ["expect", "window back to the usual width: the diagram and cursor return to where they were", `(() => { ${KS} ${KC}
    ${KFIT}
    const f = fit(); want(f.W === window.__kxWidth, "diagram width " + f.W + ", was " + window.__kxWidth); return verdict(); })()`],
];

// ---- the k-space sweep, browser part (docs/superpowers/plans/2026-12-27-kspace-sweep.md) ----
// One case of tools/sweepcases.js opened as it is, filled, and required to have drawn: the pictures are not blank (not
// that they are right), the time slider reaches the end of the last TR, the strip has every slice, and every red
// message says what is drawn. Errors thrown while a case is open are recorded with its address (tagErrors).
// Resolves true once the page shows the phantom its address asks for (Colin27 unless it says phantom=generated), false
// after 30 s. Until then a step's result can be wiped: when Colin27 arrives the page rebuilds the scan from TR 1.
const ANATOMY_READY = (address) => new URLSearchParams(address).get("phantom") === "generated" ? "true" : `(async () => {
  for (let i = 0; i < 200; i++) { if (document.body.dataset.phantom === "colin27") return true; await new Promise((r) => setTimeout(r, 150)); }
  return false; })()`;

// What the address alone says the scan must be (not read from the page): TRs to fill k-space and samples in a full k-space.
const sweepExpects = (address) => { const s = initialState(address);
  return { trs: s.seq === "EPI" ? 1 : s.seq === "FSE" ? Math.ceil(s.ny / s.ETL) : s.ny, samples: s.ny * s.ny, messages: PAGE_MESSAGES[address] ?? [] }; };
const sweepCase = (address) => [
  ["url", address],
  ["expect", `sweep ${address}: the anatomy is loaded before the scan is filled`, ANATOMY_READY(address)],
  ["click", "fillAll"], ["wait", 700],
  ["expect", `sweep ${address}`, `(() => { ${KS}
    const q = new URLSearchParams(${JSON.stringify(address)}), el = (id) => document.getElementById(id), expects = ${JSON.stringify(sweepExpects(address))};
    const blankShare = (c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2] || d[i + 3] !== d[3]) n++;
      return n / (d.length / 4); };
    for (const id of q.get("seq") === "DIXON" ? ["kCanvas", "kCanvas2"] : ["kCanvas"]) { const share = blankShare(el(id));
      want(el(id).checkVisibility() && share > 0.01, "the k-space picture #" + id + " is blank (" + (100 * share).toFixed(2) + " % of its pixels drawn)");
      want(Number(el(id).dataset.samples) === expects.samples, "after Fill all the k-space #" + id + " holds " + el(id).dataset.samples + " samples, a full one has " + expects.samples); }
    const r = el("rCanvas"), d = r.getContext("2d").getImageData(0, 0, r.width, r.height).data; let top = 0, lit = 0;
    for (let i = 0; i < d.length; i += 4) { top = Math.max(top, d[i]); if (d[i] > 30) lit++; }
    want(r.width > 1 && top > 30 && lit / (d.length / 4) >= 0.02, "the image is blank (" + r.width + " px wide, brightest " + top + ", " + (100 * lit / (d.length / 4)).toFixed(2) + " % above 30)");
    const n = Number(el("trJump").max); jump(n); const end = at(1000), words = el("clock").innerText.split(" ");
    want(n === expects.trs && num("TRs to fill k-space") === expects.trs, "the scan has " + n + " TRs (panel: " + info()["TRs to fill k-space"] + "), these settings need " + expects.trs);
    want(words[0] === "TR" && Number(words[1]) === n && Number(words[3]) === n, "at the end of the scan the clock reads: " + el("clock").innerText);
    want(near(end.t, num("TR"), 0.01 * num("TR")), "at the end of the last TR t = " + end.t + " ms, the panel's TR is " + info()["TR"]);
    const slices = Number(q.get("slices") ?? 1), figs = [...document.querySelectorAll("#strip figure[data-j]")];
    if (slices > 1) want(figs.length === slices && figs.filter((f) => f.classList.contains("sel")).length === 1,
      "the strip has " + figs.length + " slices for " + slices + ", " + figs.filter((f) => f.classList.contains("sel")).length + " marked selected");
    const a = alerts();
    want(a.length === expects.messages.length && expects.messages.every((start, k) => a[k].startsWith(start)), "red messages shown: " + (a.join("; ") || "none") + "; expected " + (expects.messages.length ? "ones starting " + expects.messages.join("; ") : "none"));
    want(a.every((t) => t.endsWith(". ${NEAREST}") || t.endsWith(". ${AS_ASKED}")), "a message does not say what is drawn: " + a.join("; "));
    return verdict(); })()`],
];

const PAGES = [
  { name: "course", path: "learn/", plots: false, steps: [
    ["expect", "the outline lists 25 lessons, five of them live, and starts at Lesson 1", `document.querySelectorAll("main li").length === 25
      && [...document.querySelectorAll("li.live a.t")].map((a) => a.getAttribute("href")).join() === "lesson-1/,lesson-2/,lesson-3/,lesson-4/,lesson-5/"
      && document.getElementById("start").getAttribute("href") === "lesson-1/"`],
    ["expect", "every link on the outline loads", `(async () => {
      const bad = [];
      for (const h of [...document.querySelectorAll("a[href]")].map((a) => a.href).filter((h) => h.startsWith(location.origin))) { const r = await fetch(h); if (!r.ok) bad.push(h); }
      return bad.length ? "broken: " + bad.join(", ") : true;
    })()`],
    ["expect", "a finished lesson is ticked on the next visit and the button offers the next one", `(async () => {
      localStorage.setItem("mpb-lessons", "[1]");
      const f = document.createElement("iframe"); f.src = location.href; document.body.append(f);
      await new Promise((r) => f.addEventListener("load", r)); await new Promise((r) => setTimeout(r, 400));
      const d = f.contentDocument, start = d.getElementById("start");
      const out = [d.querySelector('li[data-n="1"]').classList.contains("done"), d.querySelector('li[data-n="2"]').classList.contains("done"), start.getAttribute("href"), start.textContent];
      localStorage.removeItem("mpb-lessons"); f.remove();
      return (out[0] && !out[1] && out[2] === "lesson-2/" && out[3].includes("Continue")) || out.join(" | ");
    })()`],
  ]},
  { name: "learn", path: "learn/lesson-1/", plots: false, steps: [
    ["expect", "lesson ready", "!document.getElementById('task').hidden"],
    ["expect","markers visible on entry","document.getElementById('marks').getBoundingClientRect().width > 0"],
    ["click","mark"], ["expect","markers hidden","document.getElementById('marks').getBoundingClientRect().width === 0"],
    ["click","mark"], ["expect","markers restored","document.getElementById('marks').getBoundingClientRect().width > 0"],
    ["click","unsure"], ["click","t2"],
    ["expect","wait for third setting","document.getElementById('check').hidden"],
    ["click","flair"], ["click","t2"], ["click","check"],
    ["expect","quiz shows FLAIR even after T2","document.getElementById('mode').textContent === 'FLAIR'"],
    ["click","gone"],
    ["expect","retry hint","!!document.getElementById('hint').textContent"],
    ["click","again"], ["click","t1"], ["click","check"],
    ["expect","fresh quiz after comparing again","!document.getElementById('hint').textContent && document.getElementById('mode').textContent === 'FLAIR'"],
    ["click","signal"],
    ["expect","feedback appears on completion","!document.getElementById('feedback').hidden"],
    ["expect", "finishing the lesson is remembered for the course outline", `localStorage.getItem("mpb-lessons") === "[1]"`],
    ["expect", "the header links to Lesson 2 and to the course outline", `[...document.querySelectorAll(".site-top nav a")].map((a) => a.getAttribute("href")).slice(0, 2).join() === "../lesson-2/,../"`],
    ["expect","Google Form waits for consent and links to Lesson 1", `!document.getElementById('feedback-form').hasAttribute('src')
      && new URL(document.getElementById('feedback-link').href).searchParams.get('entry.356725798') === 'Lesson 1 - The MRI Image'`],
    ["click","repeat"], ["expect","replay","!document.getElementById('predict').hidden && document.getElementById('feedback').hidden"]
  ]},
  { name: "learn-5", path: "learn/lesson-5/", plots: false, steps: [
    ["expect", "net magnetization, optional energy levels, reversal and restart", `(() => {
      const el = id => document.getElementById(id);
      const click = (id, n) => el(id).querySelectorAll("button")[n].click();
      if (el("deep").open || el("feedback-form").hasAttribute("src") || el("countUp").textContent !== "1,000,000") return false;
      click("controls", 2);
      if (el("excess").querySelectorAll("use").length !== 20 || el("deep").open) return false;
      el("deep").open = true;
      click("deepControls", 1);
      if (el("excess").querySelectorAll("use").length !== 10) return false;
      click("investigate", 2);
      click("guess", 1);
      if (el("countDown").textContent !== "1,000,010" || !el("result").textContent.includes("Exactly")) return false;
      click("quiz", 1);
      click("quiz", 6);
      if (![...el("quiz").querySelectorAll("p")].every(p => p.textContent.includes("Exactly"))) return false;
      el("restart").click();
      return !el("deep").open && el("ask").hidden && el("countUp").textContent === "1,000,000" && el("excess").querySelectorAll("use").length === 0;
    })()`],
  ] },
  { name: "learn-4", path: "learn/lesson-4/", plots: false, steps: [
    ["expect", "the steps run in page order: one proton, two arrows, the connection, then the water challenge", `(() => {
      const el = id => document.getElementById(id), shown = id => el(id).checkVisibility();
      const tab = () => [...document.querySelectorAll("#investigate button")].findIndex((b) => b.getAttribute("aria-pressed") === "true");
      const seen = [];
      seen.push([tab(), shown("bench4"), shown("math4"), el("stage").textContent]);
      el("next").click(); seen.push([tab(), shown("bench4"), shown("math4"), el("stage").textContent]);
      el("next").click(); el("next").click(); seen.push([tab(), shown("bench4"), shown("math4"), ""]);
      el("tryWater").click(); seen.push([tab(), shown("bench4"), shown("math4"), el("stage").textContent]);
      const got = JSON.stringify(seen);
      el("restart").click();
      return got === JSON.stringify([[0, true, false, "1 · One proton"], [1, true, false, "2 · Two arrows"], [2, false, true, ""], [3, true, false, "3 · The water challenge"]]) || got;
    })()`],
    ["expect", "the proton's arrows are drawn at a tilt, not along the field, and the two stay parallel", `(() => {
      const turn = id => document.querySelector("#" + id + " > g").getAttribute("transform");
      return (turn("muArrow") === turn("jArrow") && /^rotate\\(-?[1-9]/.test(turn("muArrow"))) || turn("muArrow") + " | " + turn("jArrow");
    })()`],
    ["expect", "the proton comparison, water challenge, RF channels and restart work", `(() => {
      const el = id => document.getElementById(id);
      const click = (id, n) => el(id).querySelectorAll("button")[n].click();
      if (el("feedback-form").hasAttribute("src") || !el("stat1").textContent.includes("0 T")) return false;
      click("field", 2);
      if (!el("stat1").textContent.includes("3 T")) return false;
      click("investigate", 3);
      click("choice", 0);
      if (el("tuning").open || el("tuning").hidden || el("hring").style.display === "none") return false;
      el("tuning").open = true;
      for (let sample = 0; sample < 2; sample++) {
        click("samplePick", sample);
        for (let channel = 0; channel < 3; channel++) {
          click("channelPick", channel);
          if (el("hydLine").querySelector("b").textContent !== (channel === 1 ? "Off" : "Signal")) return false;
          if (el("oxyLine").querySelector("b").textContent !== (!channel ? "Off" : sample ? "Signal" : "No signal")) return false;
        }
      }
      el("restart").click();
      return el("tuning").hidden && !el("tuning").open && el("stat1").textContent.includes("0 T");
    })()`],
  ] },
  { name: "learn-3", path: "learn/lesson-3/", plots: false, steps: [
    ["expect", "the brain slice is drawn: bright fluid in the ventricles, black outside the head", `(() => {
      const c = document.querySelector("#diagram canvas").getContext("2d"), v = (x, y) => c.getImageData(x, y, 1, 1).data[0];
      return (v(247, 144) === 255 && v(100, 10) === 0) || "fluid " + v(247, 144) + ", corner " + v(100, 10);
    })()`],
    ["expect", "equal baseline and matching signals at 100 ms", `(() => {
      const el = id => document.getElementById(id);
      if (el("valueA").textContent !== "20 units" || el("valueB").textContent !== "20 units") return false;
      document.querySelector('[data-preset="2"]').click();
      el("time").value = 100;
      el("time").dispatchEvent(new Event("input"));
      return el("valueA").textContent === "5 units" && el("valueB").textContent === "5 units";
    })()`],
    ["expect", "free exploration explains the two ways to get no signal: no protons, or nothing left at readout", `(() => {
      const el = id => document.getElementById(id), set = (id, v) => { el(id).value = v; el(id).dispatchEvent(new Event("input")); };
      el("reset").click();
      set("n", 0); const none = el("result").textContent;
      set("n", 20); set("fraction", 0); const gone = el("result").textContent;
      set("fraction", 50); const equal = el("result").textContent;
      return (none.includes("Without protons") && gone.includes("None of B") && equal.includes("Both measured signals are equal")) || [none, gone, equal].join(" | ");
    })()`],
    ["expect", "a label on the brain image takes focus without the browser's outline box, and selects its tissue", `(() => {
      const g = document.querySelector('g[data-i="2"]'); g.focus(); g.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const style = getComputedStyle(g);
      return (style.outlineStyle === "none" && g.classList.contains("selected") && document.getElementById("name").textContent.includes("skull")) || style.outlineStyle + " " + g.className.baseVal;
    })()`],
  ] },
  { name: "learn-2", path: "learn/lesson-2/", plots: false, steps: [
    ["expect", "the scanner drawing has six parts and the computer screen shows the brain slice", `document.querySelectorAll("#cutaway .part").length === 6
      && (document.getElementById("cut-screen").getAttribute("href") || "").startsWith("data:image/png")`],
    ["expect", "the experiment keeps its layout: the two scans side by side, the signal trace a line and not a filled shape", `(() => {
      if (innerWidth < 700) return true;
      const [a, b] = [...document.querySelectorAll(".screens > div")].map((e) => e.getBoundingClientRect());
      const trace = getComputedStyle(document.querySelector(".screens path"));
      return (Math.abs(a.top - b.top) < 2 && b.left >= a.right - 2 && trace.fill === "none") || "tops " + a.top + " and " + b.top + ", trace fill " + trace.fill;
    })()`],
    ["expect", "clicking each part in the drawing explores that part", `(() => {
      const want = { magnet: "Main magnet (B₀)", shim: "B₀ shim coil", gradients: "Gradient coils", transmit: "Body RF transmit coil", receive: "RF receive coil", computer: "Computer" };
      for (const [k, name] of Object.entries(want)) {
        document.querySelector('#cutaway .part[data-k="' + k + '"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
        if (document.getElementById("name").textContent !== name) return k + " opened " + document.getElementById("name").textContent;
      }
      return document.getElementById("count").textContent === "Explored 6 of 6" || document.getElementById("count").textContent;
    })()`],
    ["expect", "a label in the drawing and the Enter key work too", `(() => {
      document.querySelector('#cutaway .lab[data-k="shim"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const byLabel = document.getElementById("name").textContent;
      document.querySelector('#cutaway .part[data-k="receive"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      return (byLabel === "B₀ shim coil" && document.getElementById("name").textContent === "RF receive coil"
        && document.querySelector('#cutaway .part[data-k="receive"]').getAttribute("aria-pressed") === "true") || byLabel;
    })()`],
    ["expect", "leaving a part out of the experiment marks it in the drawing, and Restore all clears it", `(() => {
      document.querySelector('#investigate [data-part="gradients"]').click();
      const off = [...document.querySelectorAll("#cutaway .part.off")].map((e) => e.dataset.k).join();
      document.getElementById("reset").click();
      return (off === "gradients" && !document.querySelector("#cutaway .part.off")) || off;
    })()`],
  ]},
  { name: "landing", path: "", plots: false, steps: [
    ["expect", "for a first-time visitor, Learn starts at Lesson 1", `(async () => {
      // the Lesson 1 page check, run before this one in a full run, leaves that lesson marked as finished
      localStorage.removeItem("mpb-lessons");
      const f = document.createElement("iframe"); f.src = location.href; document.body.append(f);
      await new Promise((r) => f.addEventListener("load", r)); await new Promise((r) => setTimeout(r, 600));
      const a = f.contentDocument.getElementById("lesson-start"), out = a.getAttribute("href") + " | " + a.textContent;
      f.remove();
      return out.startsWith("learn/lesson-1/ | Start Lesson 1") || out;
    })()`],
    ["expect", "Learn links to the course outline, Explore to the simulator list", `document.querySelector('#lesson-all').getAttribute('href') === 'learn/'
      && document.querySelector('#explore').getAttribute('href') === '#modules'`],
    ["expect", "both paths show a preview", `['learn-art','explore-art'].every(id => {
      const c = document.getElementById(id);
      return c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i) => i % 4 === 0 && v > 40);
    })`],
    ["expect", "every card links to a page that loads", `(async () => {
      const links = [...document.querySelectorAll("a[href]")].map((a) => a.href).filter((h) => h.startsWith(location.origin));
      const bad = [];
      for (const h of links) { const r = await fetch(h); if (!r.ok) bad.push(h); }
      return bad.length ? "broken: " + bad.join(", ") : true;
    })()`],
    ["expect", "the showcase is rotating, with one slide shown", `!document.getElementById("spause").hidden
      && document.querySelectorAll('.stab[aria-selected="true"]').length === 1 && document.querySelectorAll(".slide.on").length === 1`],
    ["click", "tab-contrast"],
    ["expect", "picking Contrast shows a phantom image and stops the rotation", `(() => {
      const c = document.getElementById("cimg"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let lit = 0; for (let p = 0; p < d.length; p += 4) if (d[p] > 40) lit++;
      return (document.getElementById("slide-contrast").classList.contains("on") && document.getElementById("spause").hidden
        && lit > 2000) || "lit pixels: " + lit;
    })()`],
    ["expect", "the contrast slide shows the real Colin27 slice, not the stand-in", `document.getElementById("show").dataset.anatomy === "colin27"`],
    ["click", "wt-flair"],
    ["expect", "FLAIR is selected", `document.getElementById("show").dataset.weighting === "flair"`],
    ["click", "tab-kspace"], ["wait", 2500],
    ["expect", "k-space fills line by line", `+document.getElementById("show").dataset.klines > 10`],
    ["click", "tab-bloch"],
    ["expect", "the bench draws, and the showcase is the full width of the page", `(() => {
      const show = document.getElementById("show").getBoundingClientRect(), wrap = document.querySelector(".bench").getBoundingClientRect();
      return (document.querySelectorAll("#sv line").length > 4 && Math.abs(show.width - wrap.width) < 2) || "showcase " + show.width + " of " + wrap.width;
    })()`],
    ["expect", "each of the seven simulator cards lists three things to try and opens its simulator", `(() => {
      const cards = [...document.querySelectorAll("#modules .mcard")];
      const bad = cards.filter((c) => c.querySelectorAll(".try li").length !== 3 || c.querySelector("a.open").getAttribute("href") !== c.querySelector("a").getAttribute("href"));
      return (cards.length === 7 && !bad.length) || cards.length + " cards, wrong: " + bad.map((c) => c.id).join();
    })()`],
    ["expect", "the tour and the sessions are gone from the home page, which links to the sessions page", `!document.getElementById("tour") && !document.getElementById("sessions")
      && !!document.querySelector('#modules a[href="sessions/"]')`],
    ["expect", "a returning learner who finished Lesson 1 is offered Lesson 2", `(async () => {
      localStorage.setItem("mpb-lessons", "[1]");
      const f = document.createElement("iframe"); f.src = location.href; document.body.append(f);
      await new Promise((r) => f.addEventListener("load", r)); await new Promise((r) => setTimeout(r, 600));
      const a = f.contentDocument.getElementById("lesson-start"), out = a.getAttribute("href") + " | " + a.textContent;
      localStorage.removeItem("mpb-lessons"); f.remove();
      return out.startsWith("learn/lesson-2/ | Continue") || out;
    })()`],
  ] },
  { name: "sessions", path: "sessions/", plots: false, steps: [
    ["expect", "four sessions with sixteen steps, and the bench draws", `document.querySelectorAll("#sl .sess").length === 4
      && document.querySelectorAll("#sl li").length === 16 && document.querySelectorAll("#sv line").length > 4`],
    ["expect", "Try it on the bench sets the bench up for that step", `(() => {
      const b = document.querySelectorAll("[data-try]")[1]; b.click();
      return (document.getElementById("fa").value === "30" && document.getElementById("bn").textContent.includes("Small flip angles")) || document.getElementById("fa").value + " " + document.getElementById("bn").textContent;
    })()`],
    ["expect", "Show answer opens and closes a session answer", `(() => {
      const b = document.querySelector("[data-ans]"), a = document.getElementById(b.getAttribute("aria-controls"));
      b.click(); const opened = a.checkVisibility() && b.getAttribute("aria-expanded") === "true";
      b.click(); return (opened && !a.checkVisibility()) || "answer did not toggle";
    })()`],
    ["expect", "every link on the page loads", `(async () => {
      const bad = [];
      for (const h of [...document.querySelectorAll("a[href]")].map((a) => a.href).filter((h) => h.startsWith(location.origin))) { const r = await fetch(h); if (!r.ok) bad.push(h); }
      return bad.length ? "broken: " + bad.join(", ") : true;
    })()`],
  ] },
  { name: "contrast", path: "contrast/", steps: [
    ["cycle", "seq"], ["cycle", "field"], ["cycle", "preset"],
    ["expect", "editing a protocol's setting shows 'Custom (from <protocol>)'; picking the protocol again restores it", `(async () => {
      const s = document.getElementById("preset"), wait = () => new Promise((r) => setTimeout(r, 300));
      const pick = (v) => { s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); };
      const name = [...s.options].filter((o) => o.value && o.value !== "custom").pop().value;
      pick(name); await wait();
      const tr = document.getElementById("c_TR"), tr0 = tr.value;
      tr.value = Number(tr0) + Number(tr.step || 1) * 5; tr.dispatchEvent(new Event("input", { bubbles: true })); await wait();
      const edited = s.selectedOptions[0].textContent === "Custom (from " + name + ")" && tr.value !== tr0;
      pick(name); await wait();
      const restored = s.value === name && document.getElementById("c_TR").value === tr0;
      pick(""); await wait();
      const cleared = s.selectedOptions[0].textContent.startsWith("Choose a protocol") && s.querySelector('[value="custom"]').hidden;
      return edited && restored && cleared; })()`],
    ["click", "tabBtnKspace"], ["click", "kPlay"], ["wait", 1200], ["click", "kPlay"], ["click", "kReset"],
    ["click", "tabBtnImages"],
    ["click", "tabBtnGeometry"], ["click", "tabBtnSignal"], ["click", "tabBtnBars"], ["click", "tabBtnCurves"], ["click", "tabBtnCnr"],
    ["click", "tabBtnContrast"],
    ["expect", "Colin27 is the phantom shown, with its credit; BrainWeb is offered only when its data is present", `(async () => {
      const ok = (await fetch("../data/brainweb/subject04_labels_1mm.json")).ok;
      const c27 = (await fetch("../data/colin27/colin27_labels_0.5mm.json")).ok;
      for (let i = 0; i < 80 && c27 && document.body.dataset.phantom !== "colin27"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      const s = document.getElementById("phantomSrc"), o = s.querySelector('[value="brainweb"]');
      if (s.hidden !== !(ok || c27) || o.disabled !== !ok) return false;
      return !c27 || (document.body.dataset.phantom === "colin27" && s.value === "colin27" && document.getElementById("bwCredit").hidden
        && document.getElementById("c27Credit").checkVisibility() && document.getElementById("c27Credit").textContent.includes("Copyright (C) 1993")
        && document.getElementById("c27Cite").textContent.includes("Holmes")); })()`],
    ["expect", "BrainWeb draws with its credit and the explorer link (skipped without data)", `(async () => {
      const s = document.getElementById("phantomSrc"); if (s.hidden || s.querySelector('[value="brainweb"]').disabled) return true;
      s.value = "brainweb"; s.dispatchEvent(new Event("change", { bubbles: true }));
      for (let i = 0; i < 50 && document.body.dataset.phantom !== "brainweb"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      const lit = ["cv_axial", "cv_coronal", "cv_sagittal"].every((id) => { const c = document.getElementById(id);
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4 * 53) if (d[i] > 20) return true; return false; });
      return document.body.dataset.phantom === "brainweb" && document.getElementById("bwStatus").textContent === ""
        && !document.getElementById("bwCredit").hidden && lit && document.getElementById("kExplorer").href.includes("phantom=brainweb")
        && document.getElementById("bwCite").checkVisibility() && document.getElementById("bwCite").textContent.includes("Aubert-Broche"); })()`],
    ["click", "tabBtnKspace"],
    ["expect", "credit and citations stay visible on the K-space tab with BrainWeb; back to Generated hides them (skipped without data)", `(async () => {
      const s = document.getElementById("phantomSrc"); if (s.hidden || s.querySelector('[value="brainweb"]').disabled) return true;
      const c = document.getElementById("bwCredit"), t = document.getElementById("bwCite");
      const onK = c.checkVisibility() && t.checkVisibility();
      s.value = "generated"; s.dispatchEvent(new Event("change", { bubbles: true }));
      for (let i = 0; i < 50 && document.body.dataset.phantom !== "generated"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      return onK && document.body.dataset.phantom === "generated" && !c.checkVisibility() && !t.checkVisibility(); })()`],
    ["click", "tabBtnImages"],
    // multi-slice protocol: cross-talk changes the bars (32 tightly packed GRE slices); a short TR needs concatenations
    ["set", "seq", "GRE"], ["click", "tabBtnGeometry"], ["click", "tabBtnBars"], ["set", "c_gapPct", 0], ["set", "c_slices", 32],
    ["expect", "slices 32: gap, order, concatenations and cross-talk shown", `["c_gapPct", "c_sliceOrder", "c_concatenations", "c_crossTalkOn"].every((i) => document.getElementById(i).checkVisibility())`],
    ["expect", "remember the bar values", `(window.__bars = document.getElementById("plotSignal").innerText, true)`],
    ["click", "c_crossTalkOn"],
    ["expect", "cross-talk off changes the bar values", `document.getElementById("plotSignal").innerText !== window.__bars`],
    ["click", "c_crossTalkOn"],
    ["set", "c_TR", 500], ["set", "c_TE", 100],
    ["expect", "32 slices at TR 500, TE 100 (the slider's minimum TR is 500): the meter reports concatenations", `document.getElementById("meters").innerText.includes("concatenations")`],
    ["expect", "TR strip: SVG with a '+ k more passes' note and a caption", `document.querySelectorAll("#trstripSvg rect").length > 4 && document.getElementById("trstripSvg").textContent.includes("more pass") && document.getElementById("trCaption").innerText.includes("concatenations")`],
    ["expect", "slice stack: lines drawn on coronal and sagittal, not axial", `document.querySelectorAll("#frame_coronal .sl").length > 0 && document.querySelectorAll("#frame_sagittal .sl").length > 0 && document.querySelectorAll("#frame_axial .sl").length === 0`],
    ["click", "showStack"],
    ["expect", "slice stack off: no lines", `document.querySelectorAll(".frame .sl").length === 0`],
    ["click", "showStack"],
    ["set", "c_slices", 1],
    ["expect", "slices 1: strip and stack checkbox hidden", `document.getElementById("trstrip").hidden && document.getElementById("stackWrap").hidden`],
    ["expect", "slices 1: gap and cross-talk hidden", `!document.getElementById("c_gapPct").checkVisibility() && !document.getElementById("c_crossTalkOn").checkVisibility()`],
    ["set", "seq", "FLAIR"], ["click", "tabBtnGeometry"],
    ["expect", "FLAIR with one slice: slices enabled, no strip, no residual read-out, no inversion-thickness control", `!document.getElementById("c_slices").disabled && document.getElementById("trstrip").hidden
      && !document.getElementById("irResidual").checkVisibility() && document.querySelector('[data-key="invThick"]').hidden`],
    ["set", "c_slices", 12],
    ["expect", "FLAIR with 12 slices: 12 inversion marks and 12 read-outs with a TI bracket, residual CSF with the Siemens advice, inversion 2x", `(() => {
      const svg = document.getElementById("trstripSvg"), r = document.getElementById("irResidual");
      window.__res1 = Number(r.dataset.residual);
      const bad = Object.entries({ strip: !document.getElementById("trstrip").hidden, marks: svg.querySelectorAll('rect[data-kind="inv"]').length === 12,
        readouts: svg.querySelectorAll('rect[data-kind="read"]').length === 12, bracket: svg.textContent.includes("TI"),
        text: /Residual CSF: \\d+ % of its signal without the inversion \\(one slice alone: \\d+ %\\)/.test(r.innerText),
        advice: r.innerText.includes("Try 2 concatenations") && r.innerText.includes("Siemens recommends at least 2 concatenations"),
        limits: document.getElementById("irLimits").checkVisibility(), control: !document.querySelector('[data-key="invThick"]').hidden,
        value: document.getElementById("c_invThick").value === "2" && document.getElementById("c_invThickV").textContent === "2×",
        residual: window.__res1 > 0.08 }).filter(([, ok]) => !ok).map(([k]) => k);
      return bad.length ? bad.join(", ") + " | " + r.innerText : true; })()`],
    ["expect", "the inversion-thickness value is not on the slider's row (dragging must not resize the slider)", `(() => {
      const v = document.getElementById("c_invThickV").getBoundingClientRect(), s = document.getElementById("c_invThick").getBoundingClientRect();
      return v.bottom <= s.top + 1; })()`],
    ["expect", "FLAIR with 12 slices: the explorer link carries the stack, the inversion and its thickness", `(() => {
      const q = new URL(document.getElementById("kExplorer").href).searchParams;
      return (q.get("slices") === "12" && q.get("inv") === "IR" && q.get("invt") === "2" && !q.has("sel")) || document.getElementById("kExplorer").href; })()`],
    ["expect", "the strip's words TI, invert, read and idle each have a '?' explanation; focusing TI's opens it", `(() => {
      const btn = (id) => document.getElementById(id).nextElementSibling;
      const all = ["trhTI", "trhInv", "trhRead", "trhIdle"].every((id) => btn(id)?.classList.contains("hint-btn") && btn(id).checkVisibility());
      btn("trhTI").focus();
      if (!document.hasFocus()) btn("trhTI").dispatchEvent(new FocusEvent("focus")); // headless pages never have window focus
      const pop = document.querySelector(".hint-pop:not([hidden])"), open = !!pop && pop.textContent.includes("Inversion time");
      btn("trhTI").blur();
      return all && open ? true : "buttons " + all + ", popup " + open + ": " + ["trhTI", "trhInv", "trhRead", "trhIdle"].map((id) => id + "=" + (btn(id)?.className ?? "none") + "/" + !!btn(id)?.checkVisibility()).join(" ") + " | " + (pop?.textContent ?? "no popup").slice(0, 40); })()`],
    ["set", "c_concatenations", 2],
    ["expect", "2 concatenations: the residual CSF drops and the advice goes; two passes are drawn", `(() => {
      const r = document.getElementById("irResidual"), v = Number(r.dataset.residual);
      return v < window.__res1 - 0.05 && !r.innerText.includes("Try") && !r.innerText.includes("Siemens") && document.getElementById("trstripSvg").textContent.includes("P2 read"); })()`],
    ["set", "c_concatenations", "auto"], ["set", "c_invThick", 1],
    ["expect", "inversion as thick as the slice: no overlap advice", `!document.getElementById("irResidual").innerText.includes("Try") && document.getElementById("c_invThickV").textContent === "1×"`],
    ["set", "seq", "STIR"], ["click", "tabBtnGeometry"],
    ["expect", "STIR keeps the 12 slices, inversion 1x, and reports residual fat", `(() => {
      const r = document.getElementById("irResidual").innerText;
      const bad = Object.entries({ slices: document.getElementById("c_slices").value === "12", value: document.getElementById("c_invThick").value === "1",
        text: /Residual fat: \\d+ %/.test(r), marks: document.querySelectorAll('#trstripSvg rect[data-kind="inv"]').length === 12 }).filter(([, ok]) => !ok).map(([k]) => k);
      return bad.length ? bad.join(", ") + " | " + r : true; })()`],
    ["set", "seq", "FLAIR"], ["click", "tabBtnGeometry"],
    ["expect", "back to FLAIR: inversion thickness returns to 2x", `document.getElementById("c_invThick").value === "2"`],
    ["set", "seq", "DIR"], ["click", "tabBtnGeometry"],
    ["expect", "DIR: slices input disabled, 'coming next' note, no strip", `document.getElementById("c_slices").disabled && document.getElementById("sliceNote").innerText.includes("coming next") && document.getElementById("trstrip").hidden`],
    ["set", "seq", "FSE"], ["click", "tabBtnGeometry"],
    ["expect", "FSE: the strip explains idle but not TI, invert or read", `document.getElementById("trhIdle").nextElementSibling.checkVisibility() && !document.getElementById("trhTI").checkVisibility() && !document.getElementById("trhRead").checkVisibility()`],
    ["expect", "FSE with the 12 slices kept: the plain strip, no residual read-out or inversion control", `!document.getElementById("trstrip").hidden && !document.querySelector('#trstripSvg rect[data-kind]')
      && !document.getElementById("irResidual").checkVisibility() && !document.getElementById("irLimits").checkVisibility() && document.querySelector('[data-key="invThick"]').hidden`],
    ["set", "c_slices", 1],
    ["set", "seq", "MPRAGE"],
    ["expect", "MPRAGE: no slice controls", `!document.getElementById("c_slices")`],
    // two-point Dixon: its own controls, four images and a B0 map, the fat-water plot, and a clean return to another sequence
    // (a 5 mm slice: the 1 mm slice left by MPRAGE needs a stronger slice-select gradient than the 1 ms Dixon pulse can have)
    ["set", "seq", "FSE"], ["set", "c_sliceMm", 5], ["wait", 400],
    ["expect", "before Dixon: FSE at 300 Hz/px with fat saturation on (remembered for the return)", `(async () => {
      const bw = document.getElementById("c_BW"); window.__bw0 = bw.value;
      bw.value = 300; bw.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("c_fatSat").click();
      await new Promise((r) => setTimeout(r, 400));
      window.__noise = document.getElementById("signalNote").textContent;
      return window.__noise.includes("Noise floor") && document.getElementById("c_fatSat").checked; })()`],
    ["set", "seq", "Dixon"], ["wait", 700],
    ["expect", "Dixon: menu label, four image buttons with thumbnails, no B0 button", `(() => {
      const vis = (id) => document.getElementById(id).checkVisibility();
      return (document.getElementById("seq").selectedOptions[0].textContent === "Dixon (2-point GRE)"
        && ["dix_ip", "dix_op", "dix_water", "dix_fat"].every((id) => vis(id) && document.querySelector("#" + id + " canvas").width > 1)
        && !vis("dix_b0") && vis("dixonNote")) || "buttons"; })()`],
    ["expect", "Dixon at 3 T: in-phase 2.24 and opposed-phase 3.36 ms (the earliest pair the gradients can play) at the lowest bandwidth that reaches it, set automatically", `(() => {
      const bw = Number(document.getElementById("c_BW").value); window.__dixBw3 = bw; // (1400 at the default matrix and FOV; less for a smaller matrix)
      const t = [document.getElementById("c_TEopV").textContent, document.getElementById("c_TEipV").textContent, bw].join(" ");
      return (t.startsWith("3.36 2.24 ") && bw >= 900 && bw <= 1500 && document.getElementById("c_BWV").textContent === String(bw) && document.getElementById("c_TEop").disabled && document.getElementById("c_dixAuto").checked) || t; })()`],
    ["expect", "Dixon: the fat-water plot is selected and drawn; no fat saturation box; the explorer link is shown and asks for Dixon", `(() => {
      const n = document.querySelectorAll("#plotVoxel .scatterlayer .trace").length;
      return (document.getElementById("tabBtnVoxel").getAttribute("aria-selected") === "true" && n >= 2 && !document.getElementById("c_fatSat")
        && !document.getElementById("kExplorer").hidden && !document.getElementById("kExplorerNote")
        && new URL(document.getElementById("kExplorer").href).searchParams.get("seq") === "DIXON") || "traces " + n; })()`],
    ["set", "field", "1.5T"], ["wait", 500],
    ["expect", "Dixon at 1.5 T: echo times 2.24 and 4.47 ms, and the bandwidth followed the field down", `(() => {
      const bw = Number(document.getElementById("c_BW").value);
      const t = [document.getElementById("c_TEopV").textContent, document.getElementById("c_TEipV").textContent, bw].join(" ");
      return (t.startsWith("2.24 4.47 ") && bw >= 400 && bw <= 600) || t; })()`],
    ["set", "field", "3.0T"], ["wait", 500],
    ["expect", "back at 3 T the bandwidth is the 3 T default again", `Number(document.getElementById("c_BW").value) === window.__dixBw3 || document.getElementById("c_BW").value`],
    ["expect", "Dixon with uniform B0: the fat image is nearly empty over the frontal brain", `(() => {
      const d = document.getElementById("dixonBar").dataset, w = Number(d.waterFrontal);
      window.__fat0 = Number(d.fatFrontal);
      return (window.__fat0 >= 0 && w > 0 && window.__fat0 < 0.4 * w && document.getElementById("c_b0Hz").disabled) || "fat " + window.__fat0 + " water " + w; })()`],
    ["set", "c_BW", 100], ["wait", 400],
    ["expect", "Dixon at 100 Hz/px: the automatic echo times lie inside the sliders' range", `(() => {
      const op = document.getElementById("c_TEop"), ip = document.getElementById("c_TEip");
      const t = [document.getElementById("c_TEopV").textContent, document.getElementById("c_TEipV").textContent, op.max].join(" ");
      const late = Math.max(Number(document.getElementById("c_TEopV").textContent), Number(document.getElementById("c_TEipV").textContent));
      return (late > 15 && Number(op.max) >= late && ip.max === op.max && Math.abs(Number(op.value) - Number(document.getElementById("c_TEopV").textContent)) < 0.011
        && Math.abs(Number(ip.value) - Number(document.getElementById("c_TEipV").textContent)) < 0.011) || t; })()`],
    ["set", "c_BW", 1400], ["wait", 400],
    ["click", "c_b0On"], ["set", "c_b0Hz", 300], ["wait", 700],
    ["expect", "Dixon with 300 Hz of B0 error: water appears in the fat image, and the B0 button shows", `(() => {
      const f = Number(document.getElementById("dixonBar").dataset.fatFrontal);
      return (f > 2 * window.__fat0 && document.getElementById("dix_b0").checkVisibility()) || f + " vs " + window.__fat0; })()`],
    ["click", "dix_b0"], ["wait", 400],
    ["expect", "the B0 map is the image shown", `document.getElementById("dixonBar").dataset.view === "b0" && document.getElementById("dix_b0").getAttribute("aria-pressed") === "true"`],
    ["click", "c_b0On"], ["wait", 400],
    ["expect", "B0 switched off while its map was shown: back to an image, B0 button hidden", `document.getElementById("dixonBar").dataset.view !== "b0" && !document.getElementById("dix_b0").checkVisibility()`],
    ["click", "c_dixAuto"], ["set", "c_TEip", 2.24], ["set", "c_TEop", 3.36], ["wait", 500],
    ["expect", "hand-set to the neighbouring pair (on the slider's 0.01 ms grid): the note does not call them 'not neighbours'", `(() => {
      const t = document.getElementById("dixNote").textContent;
      return (!t.includes("not neighbours") && t.includes("447 Hz")) || t; })()`],
    ["set", "c_TEop", 2.24], ["set", "c_TEip", 2.24], ["wait", 500],
    ["expect", "hand-set equal echo times: an error is shown and the images stay finite", `(() => {
      const m = document.getElementById("messages").innerText, f = Number(document.getElementById("dixonBar").dataset.fatFrontal);
      return (m.includes("Echoes too close") && Number.isFinite(f) && !document.getElementById("c_TEop").disabled) || m + " / " + f; })()`],
    ["click", "c_dixAuto"], ["set", "c_slices", 8], ["wait", 500],
    ["expect", "Dixon with 8 slices: automatic times return, no timing error", `(() => {
      const m = document.getElementById("messages").innerText, s = document.getElementById("meters").innerText;
      return (document.getElementById("c_TEopV").textContent === "3.36" && !m.includes("too short") && !m.includes("too close")
        && s.includes("Slices: 8 (max ") && s.includes(" per TR) · 1 concatenation")) || m + " / " + s; })()`],
    ["set", "c_slices", 1],
    ["set", "seq", "FSE"], ["wait", 500],
    ["expect", "back to FSE: the 300 Hz/px and fat saturation from before Dixon are in force again (same noise floor), no Dixon controls, explorer link back", `(() => {
      const bw = document.getElementById("c_BW").value, noise = document.getElementById("signalNote").textContent;
      return (bw === "300" && noise === window.__noise && document.getElementById("c_BW").max === "500" && document.getElementById("c_fatSat").checked
        && !document.getElementById("c_TEop") && document.getElementById("dixonBar").hidden
        && document.getElementById("tabBtnVoxel").hidden && document.getElementById("tabVoxel").hidden && !document.getElementById("kExplorer").hidden)
        || "bw " + bw + " / " + noise + " / was " + window.__noise; })()`],
    ["expect", "the settings changed for this check are put back", `(async () => {
      const bw = document.getElementById("c_BW"); bw.value = window.__bw0; bw.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("c_fatSat").click();
      await new Promise((r) => setTimeout(r, 300));
      return bw.value === window.__bw0 && !document.getElementById("c_fatSat").checked; })()`],
    // the link to the explorer carries the stack and the resolved concatenations; the explorer opens on the middle slice
    ["set", "seq", "GRE"], ["click", "tabBtnGeometry"], ["set", "c_slices", 32], ["set", "c_TR", 500], ["set", "c_TE", 100], ["click", "tabBtnKspace"],
    ["expect", "the explorer link carries 32 slices and the concatenations", `(() => { const q = new URL(document.getElementById("kExplorer").href).searchParams;
      return (q.get("slices") === "32" && Number(q.get("conc")) > 1 && !q.has("sel")) || document.getElementById("kExplorer").href; })()`],
    ["open", `document.getElementById("kExplorer").href`],
    ["expect", "explorer from the link: the middle slice (16 of 32) is shown", `document.querySelector(".kpanels .slice-of").textContent.includes("slice 16 of 32") || document.querySelector(".kpanels .slice-of").textContent`],
    ["expect", "explorer from the link: 'Pass k of C' with the linked C, and the strip dims the other passes", `(() => {
      const C = new URLSearchParams(location.search).get("conc"), t = document.getElementById("passNote").innerText;
      return (document.getElementById("passNote").checkVisibility() && t.startsWith("Pass ") && t.includes(" of " + C + " · slices played in the order ")
        && document.querySelectorAll("#strip figure").length === 32 && document.querySelectorAll("#strip figure.other").length > 0) || t; })()`],
  ] },
  { name: "kspace", path: "kspace/", steps: [
    ["expect", "both sliders keep their width whatever the read-outs say (dragging must not bounce)", `(() => {
      const t = document.getElementById("time"), j = document.getElementById("trJump"), w = [], wj = [];
      for (const v of [0, 5, 37, 120, 333, 500, 777, 999]) { t.value = v; t.dispatchEvent(new Event("input"));
        w.push(t.getBoundingClientRect().width); wj.push(j.getBoundingClientRect().width); }
      for (const v of [1, 2, 65, 100, 128]) { j.value = v; j.dispatchEvent(new Event("input"));
        w.push(t.getBoundingClientRect().width); wj.push(j.getBoundingClientRect().width); }
      j.value = 1; j.dispatchEvent(new Event("input"));
      const spread = (a) => Math.max(...a) - Math.min(...a);
      return (spread(w) < 1 && spread(wj) < 1) || "time " + w.map(Math.round).join(",") + " / TR " + wj.map(Math.round).join(","); })()`],
    ["expect", "ladder drawn behind the phase encode", `document.querySelectorAll('#diagram .pe-ladder').length === 9`],
    ["expect", "live Gpe value under the label", `/^[+−]\\d+\\.\\d mT\\/m$/.test(document.querySelector('#cursor .gpe-now')?.textContent ?? "")
      || document.querySelector('#cursor .gpe-now')?.textContent`],
    ["expect", "jump to the centre line: read-out, zero phase encode, TR in the clock", `(() => {
      const s = document.getElementById("trJump"); s.value = "65"; s.dispatchEvent(new Event("input"));
      const g = document.querySelector('#cursor .gpe-now').textContent, c = document.getElementById("clock").innerText;
      return (c.startsWith("TR 65 of 128 · line 64 (centre) · t = ") && c.split("TR ").length === 2 && g === "0.0 mT/m") || [g, c].join(" | "); })()`],
    ["expect", "the TR slider stretches with the bar, and screen readers hear its read-out", `(() => { const s = document.getElementById("trJump");
      return (getComputedStyle(s).flexGrow === "1" && s.getAttribute("aria-valuetext") === "TR 65 of 128 · line 64 (centre)")
        || [getComputedStyle(s).flexGrow, s.getAttribute("aria-valuetext")].join(" | "); })()`],
    ["expect", "jumping back to TR 3", `(() => { const s = document.getElementById("trJump"); s.value = "3"; s.dispatchEvent(new Event("input"));
      return document.getElementById("clock").innerText.startsWith("TR 3 of 128 · line 2 · t = ") || document.getElementById("clock").innerText; })()`],
    ["expect", "shared scale: ladder and live value kept, no 'of ±' line", `(() => { const s = document.getElementById("scale"); s.value = "shared"; s.dispatchEvent(new Event("change"));
      const ok = document.querySelectorAll('#diagram .pe-ladder').length === 9 && !!document.querySelector('#cursor .gpe-now')
        && !document.getElementById("diagram").textContent.includes("of ±");
      s.value = "axis"; s.dispatchEvent(new Event("change")); return ok; })()`],
    ["expect", "brightness is re-fitted by default; with it fixed, the first lines are much darker (the finished image's scale)", `(() => { const b = document.getElementById("fixedWl"), cv = document.getElementById("rCanvas");
      const mean = (on) => { b.checked = on; b.dispatchEvent(new Event("change"));
        const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let s = 0;
        for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); };
      if (b.checked) return "ticked by default";
      const fixed = mean(true), auto = mean(false);
      return (auto > 5 && fixed < 0.5 * auto) || "fixed " + fixed.toFixed(1) + ", re-fitted " + auto.toFixed(1); })()`],
    ["click", "fillAll"],
    ["expect", "the finished image is the same with brightness fixed or re-fitted", `(() => { const b = document.getElementById("fixedWl"), cv = document.getElementById("rCanvas");
      const mean = (on) => { b.checked = on; b.dispatchEvent(new Event("change"));
        const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let s = 0;
        for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); };
      const fixed = mean(true), auto = mean(false);
      return (fixed > 5 && Math.abs(fixed - auto) < 0.01) || "fixed " + fixed.toFixed(2) + ", re-fitted " + auto.toFixed(2); })()`],
    ["click", "reset"],
    ["click", "play"], ["wait", 1500], ["click", "play"], ["click", "nextTr"], ["click", "fillAll"], ["click", "reset"],
    ["url", "?seq=GRE"], ["click", "fillAll"],
    ["url", "?seq=EPI"], ["click", "fillAll"],
    ["expect", "one-TR scan: no jump slider", "!document.getElementById('trJump').checkVisibility()"],
    ["url", "?seq=FSE&inv=IR"], ["click", "fillAll"],
    ["expect", "FSE: slider max is the number of TRs", `+document.getElementById('trJump').max === Number(document.getElementById('clock').innerText.match(/of (\\d+)/)[1])`],
    ["url", "?seq=FSE&inv=DIR&tr=8000"], ["click", "fillAll"],
    ["url", "?seq=SE&slices=5&gap=0&order=sequential&sel=1"], ["click", "fillAll"],
    ["expect", "multi-slice info shows cross-talk", `document.getElementById("info").innerText.includes("Cross-talk signal change")`],
    ["url", "?seq=GRE&slices=3"], ["click", "fillAll"],
    ["url", "?seq=EPI&slices=4&order=sequential"], ["click", "fillAll"],
    ["url", "?seq=SE&slices=5&order=interleaved"], ["click", "fillAll"],
    ["expect", "strip shows five slices", `document.querySelectorAll('#strip canvas.thumb').length === 5`],
    ["url", "?slices=6&conc=2"], ["click", "fillAll"],
    ["url", "?seq=SE"],
    ["expect", "one slice: the panel headings name no slice", `![...document.querySelectorAll(".kpanels h2")].some((h) => h.innerText.includes("slice "))`],
    ["url", "?seq=SE&slices=5&sel=2"],
    ["expect", "both panel headings name the slice shown", `(() => { const h = [...document.querySelectorAll(".kpanels h2")].map((e) => e.innerText);
      return h.every((t) => t.endsWith("· slice 3 of 5")) || h.join(" | "); })()`],
    ["expect", "clicking another slice in the strip updates the headings", `(() => { document.querySelector('#strip figure[data-j="4"]').click();
      const h = [...document.querySelectorAll(".kpanels h2")].map((e) => e.innerText);
      return h.every((t) => t.endsWith("· slice 5 of 5")) || h.join(" | "); })()`],
    ["url", "?seq=SE&slices=9&conc=4&sel=3"],
    ["expect", "more than two passes: the note says 'other passes'", `document.getElementById("passNote").innerText === "Pass 4 of 4 · slices played in the order 4, 8 (neighbouring slices go to other passes)" || document.getElementById("passNote").innerText`],
    ["url", "?seq=SE&slices=6&conc=2&sel=1"],
    ["expect", "slice in pass 2: pass 1 thumbnails say done, pass 2 ones carry no pass state, and the strip note explains", `(() => {
      const cap = (j) => document.querySelector('#strip figure[data-j="' + j + '"] figcaption').innerText;
      const n = document.getElementById("passOrderNote");
      return (cap(0).includes("pass 1 · done") && !cap(1).includes("pass ") && n.checkVisibility()
        && n.innerText === "On a scanner the passes run one after another: pass 1 is complete before pass 2 starts. This page plays one pass at a time: pass 2, which holds the selected slice. Click a slice in another pass to play that pass, or set \\"At the end of a pass\\" to \\"continue to the next pass\\".") || [cap(0), cap(1), n.innerText].join(" | "); })()`],
    ["url", "?seq=SE&slices=6&conc=2&sel=0"],
    ["expect", "slice in pass 1: pass 2 thumbnails say not started", `document.querySelector('#strip figure[data-j="1"] figcaption').innerText.includes("pass 2 · not started")
      || document.querySelector('#strip figure[data-j="1"] figcaption').innerText`],
    // playing through every pass (an option beside Speed; the default stops at the end of the pass shown)
    ["url", "?seq=SE&slices=6&conc=1"],
    ["expect", "one concatenation: no end-of-pass control", `!document.getElementById("passEndWrap").checkVisibility()`],
    ["url", "?seq=SE&slices=6&conc=2&sel=0&matrix=32"],
    ["expect", "two concatenations: the end-of-pass control shows and is set to stop", `document.getElementById("passEndWrap").checkVisibility() && document.getElementById("passEnd").value === "stop"
      && document.getElementById("passEndWrap").innerText.startsWith("At the end of a pass") || document.getElementById("passEndWrap").innerText`],
    ["set", "speed", "tr10"], ["click", "play"],
    ["expect", "stop at the end of a pass: playback ends in pass 1 and pass 2 has not started", `(async () => {
      ${PLAY_ENDS}
      const c0 = document.getElementById("clock").innerText; await new Promise((r) => setTimeout(r, 300));
      const note = document.getElementById("passNote").innerText, cap = document.querySelector('#strip figure[data-j="1"] figcaption').innerText;
      return (note.startsWith("Pass 1 of 2") && cap.includes("not started") && c0 === document.getElementById("clock").innerText && /TR 32/.test(c0)) || [note, cap, c0].join(" | "); })()`],
    // from TR 1 of pass 1, so the step into pass 2 is the automatic one at the end of the pass
    ["set", "passEnd", "all"], ["click", "reset"], ["click", "play"],
    ["expect", "continue to the next pass: playback ends in pass 2 with every small k-space full and a pass-2 slice selected", `(async () => {
      ${PLAY_ENDS}
      const c0 = document.getElementById("clock").innerText; await new Promise((r) => setTimeout(r, 700));
      const note = document.getElementById("passNote").innerText, s = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => c.dataset.samples).join(",");
      return (note.startsWith("Pass 2 of 2") && /passes=all/.test(location.search) && /sel=1(&|$)/.test(location.search) && s === "1024,1024,1024,1024,1024,1024"
        && c0 === document.getElementById("clock").innerText) || [note, location.search, s, c0].join(" | "); })()`],
    ["expect", "continue chosen, last pass shown: the strip note says Play stops here", `document.getElementById("passOrderNote").innerText.endsWith("This page is showing pass 2; Play stops at the end of this pass, the last.") || document.getElementById("passOrderNote").innerText`],
    ["click", "play"], ["wait", 400], ["click", "play"],
    ["expect", "Play at the end of the last pass, continue chosen: starts again in pass 1", `document.getElementById("passNote").innerText.startsWith("Pass 1 of 2") || document.getElementById("passNote").innerText`],
    // nothing picked: when the page itself moves to a pass it shows that pass's middle slice (the first ones are in air)
    ["url", "?seq=SE&slices=32&conc=2&matrix=32"], ["wait", 2500],
    ["click", "restartScan"], ["wait", 2500],
    ["expect", "Restart scan, nothing picked, 32 slices in 2 passes: pass 1 shows its middle slice (15), the address names no slice, nothing says 'no tissue'", `(() => {
      const v = [document.getElementById("passNote").innerText.slice(0, 11), document.querySelector(".kpanels .slice-of").textContent.trim(), location.search.includes("sel="), !!document.getElementById("emptySlice")];
      return v.join("|") === "Pass 1 of 2|· slice 15 of 32|false|false" || v.join("|"); })()`],
    // Fill all puts pass 1 at its end, so Play steps into pass 2 at once (16 slices a TR is too long to play through here)
    ["set", "passEnd", "all"], ["click", "fillAll"], ["click", "play"], ["wait", 2500], ["click", "play"],
    ["expect", "continue to the next pass, nothing picked: Play at the end of pass 1 goes on in pass 2 on its middle slice (16), with no 'no tissue' line", `(async () => {
      await new Promise((r) => setTimeout(r, 700));
      const v = [document.getElementById("passNote").innerText.slice(0, 11), document.querySelector(".kpanels .slice-of").textContent.trim(), location.search.includes("sel="), !!document.getElementById("emptySlice")];
      return v.join("|") === "Pass 2 of 2|· slice 16 of 32|false|false" || v.join("|"); })()`],
    ["url", "?seq=SE&slices=32&conc=2&matrix=32&sel=3"], ["wait", 2500],
    ["click", "restartScan"], ["wait", 2500],
    ["expect", "Restart scan after a pick (slice 4, pass 2): slice 1, the first slice pass 1 plays, as before", `(() => {
      const v = [document.getElementById("passNote").innerText.slice(0, 11), document.querySelector(".kpanels .slice-of").textContent.trim(), new URLSearchParams(location.search).get("sel")];
      return v.join("|") === "Pass 1 of 2|· slice 1 of 32|0" || v.join("|"); })()`],
    ["url", "?seq=SE&slices=6&conc=2&sel=0&matrix=32&passes=all"],
    ["expect", "passes=all in the address: the control opens on continue, and the strip note says Play carries on", `(document.getElementById("passEnd").value === "all"
      && document.getElementById("passOrderNote").innerText === "On a scanner the passes run one after another: pass 1 is complete before pass 2 starts. This page is showing pass 1; Play carries on through the remaining passes.") || document.getElementById("passOrderNote").innerText`],
    ["click", "fillAll"], ["click", "play"], ["wait", 400], ["click", "play"],
    ["expect", "Play at the end of pass 1, continue chosen: goes on to pass 2", `document.getElementById("passNote").innerText.startsWith("Pass 2 of 2") || document.getElementById("passNote").innerText`],
    ["url", "?seq=DIXON&slices=6&conc=2&sel=0&matrix=32&passes=all"],
    ["set", "speed", "tr10"], ["click", "play"],
    ["expect", "Dixon played through both passes: pass 2 shown, all twelve small k-spaces equally full", `(async () => {
      ${PLAY_ENDS}
      await new Promise((r) => setTimeout(r, 700));
      const note = document.getElementById("passNote").innerText, s = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => Number(c.dataset.samples));
      return (note.startsWith("Pass 2 of 2") && s.length === 12 && s[0] > 0 && s.every((v) => v === s[0])) || [note, s.join(",")].join(" | "); })()`],
    ["url", "?seq=SE&slices=6&conc=2&sel=0&matrix=32&passes=all"],
    ["set", "speed", "tr10"], ["click", "play"], ["wait", 1000],
    ["expect", "a setting changed while playing through: playback stops at TR 1, no error, and the choice is kept", `(async () => {
      const e = document.getElementById("k_TR"); e.value = e.max; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 1500));
      const c0 = document.getElementById("clock").innerText; await new Promise((r) => setTimeout(r, 300));
      const w = document.getElementById("passEndWrap"), b = document.getElementById("play").textContent;
      return (b.includes("Play") && c0.startsWith("TR 1 of") && c0 === document.getElementById("clock").innerText
        && (!w.checkVisibility() || document.getElementById("passEnd").value === "all")) || [b, c0, document.getElementById("passEnd").value].join(" | "); })()`],
    ["url", "?seq=SE&slices=5"],
    ["expect", "one pass: no pass note", `!document.getElementById("passOrderNote").checkVisibility()`],
    ["url", "?seq=SE&slices=8&conc=2&order=sequential&sel=0"],
    ["expect", "pass note lists slices in the order played: sequential", `document.getElementById("passNote").innerText === "Pass 1 of 2 · slices played in the order 1, 3, 5, 7 (neighbouring slices go to the other pass)" || document.getElementById("passNote").innerText`],
    ["url", "?seq=SE&slices=8&conc=2&order=interleaved&sel=0"],
    ["expect", "pass note lists slices in the order played: interleaved", `document.getElementById("passNote").innerText === "Pass 1 of 2 · slices played in the order 1, 5, 3, 7 (neighbouring slices go to the other pass)" || document.getElementById("passNote").innerText`],
    ["url", "?slices=6&conc=2"], ["click", "fillAll"],
    ["expect", "concatenations 2: 'Pass 1 of 2' (the middle slice, S3, is in pass 1) and a dimmed strip", `document.getElementById("passNote").innerText.startsWith("Pass 1 of 2")
      && document.querySelectorAll("#strip figure.other").length === 3 && document.getElementById("k_conc").value === "2"`],
    ["expect", "concatenations 2: info gives the scan time with 2 concatenations and max slices per TR", `(() => { const t = document.getElementById("info").innerText;
      return (t.includes("2 concatenations") && t.includes("slices per TR")) || t; })()`],
    ["expect", "selecting a slice in the other pass plays that pass", `(() => { document.querySelector('#strip figure[data-j="1"]').click();
      return (document.getElementById("passNote").innerText.startsWith("Pass 2 of 2") && document.querySelector("#strip figure.sel")?.dataset.j === "1") || document.getElementById("passNote").innerText; })()`],
    ["expect", "profile plot drawn", `!!document.querySelector('#profilePlot .main-svg')`],
    ["expect", "Colin27 is the phantom shown, with its credit; BrainWeb is offered only when its data is present", `(async () => {
      const ok = (await fetch("../data/brainweb/subject04_labels_1mm.json")).ok;
      const c27 = (await fetch("../data/colin27/colin27_labels_0.5mm.json")).ok;
      for (let i = 0; i < 80 && c27 && document.body.dataset.phantom !== "colin27"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      const s = document.getElementById("phantomSrc"), o = s.querySelector('[value="brainweb"]');
      if (s.hidden !== !(ok || c27) || o.disabled !== !ok) return false;
      return !c27 || (document.body.dataset.phantom === "colin27" && s.value === "colin27" && document.getElementById("bwCredit").hidden
        && document.getElementById("c27Credit").checkVisibility() && document.getElementById("c27Credit").textContent.includes("Copyright (C) 1993")
        && document.getElementById("c27Cite").textContent.includes("Holmes")); })()`],
    ["expect", "BrainWeb redraws the image with its credit (skipped without data)", `(async () => {
      const s = document.getElementById("phantomSrc"); if (s.hidden || s.querySelector('[value="brainweb"]').disabled) return true;
      const lit = () => { const c = document.getElementById("rCanvas"); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let n = 0; for (let i = 0; i < d.length; i += 4) n += d[i]; return n; };
      document.getElementById("fillAll").click(); const before = lit();
      s.value = "brainweb"; s.dispatchEvent(new Event("change", { bubbles: true }));
      for (let i = 0; i < 80 && document.body.dataset.phantom !== "brainweb"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      return document.body.dataset.phantom === "brainweb" && document.getElementById("bwStatus").textContent === ""
        && !document.getElementById("bwCredit").hidden && (() => { document.getElementById("fillAll").click(); const after = lit(); return after > 0 && after !== before; })()
        && location.search.includes("phantom=brainweb")
        && document.getElementById("bwCite").checkVisibility() && document.getElementById("bwCite").textContent.includes("Kwan"); })()`],
    ["expect", "back to Generated hides the credit and citations (skipped without data)", `(async () => {
      const s = document.getElementById("phantomSrc"); if (s.hidden) return true;
      s.value = "generated"; s.dispatchEvent(new Event("change", { bubbles: true }));
      for (let i = 0; i < 50 && document.body.dataset.phantom !== "generated"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      return document.body.dataset.phantom === "generated" && !document.getElementById("bwCredit").checkVisibility() && !document.getElementById("bwCite").checkVisibility(); })()`],
    ["url", "?seq=SE&slices=3&phantom=brainweb"], ["click", "fillAll"],
    ["expect", "?phantom=brainweb: BrainWeb with data; silently the default phantom and no error without it", `(async () => {
      const ok = (await fetch("../data/brainweb/subject04_labels_1mm.json")).ok;
      for (let i = 0; i < 80 && ok && document.body.dataset.phantom !== "brainweb"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      const s = document.getElementById("phantomSrc");
      const thumbs = document.querySelectorAll("#strip canvas.thumb").length === 3;
      if (ok) return document.body.dataset.phantom === "brainweb" && s.value === "brainweb" && !document.getElementById("bwCredit").hidden && thumbs;
      const c27 = (await fetch("../data/colin27/colin27_labels_0.5mm.json")).ok;
      for (let i = 0; i < 80 && c27 && document.body.dataset.phantom !== "colin27"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      const def = c27 ? !s.hidden && s.value === "colin27" && document.body.dataset.phantom === "colin27" : s.hidden && s.value === "generated";
      return def && document.body.dataset.phantom !== "brainweb" && document.getElementById("bwCredit").hidden
        && document.getElementById("bwStatus").hidden && !location.search.includes("phantom") && thumbs; })()`],
    ["expect", "no sequence error shown", `(${VISIBLE_ALERTS}) || true`],
    // dragging Slices across 1 shows the gap and order, without a rebuild of the slider; the inversion choice stays
    ["url", "?seq=SE"], ["set", "k_slices", 5],
    ["expect", "slices 5: gap and order shown", `!!document.getElementById("k_gapPct")?.checkVisibility() && !!document.getElementById("k_sliceOrder")?.checkVisibility()`],
    ["expect", "slices 5: inversion still offered", `!!document.getElementById("k_inversion")?.checkVisibility()`],
    // the middle slice is shown until the visitor picks one (slice 1 of a tall stack is outside the head)
    ["set", "k_slices", 32], ["wait", 2500],
    ["expect", "slices raised to 32, nothing picked: slice 16 is shown, the address names no slice, nothing says 'no tissue'", `(() => {
      const of = document.querySelector(".kpanels .slice-of").textContent, air = document.getElementById("emptySlice");
      return (of.includes("slice 16 of 32") && !/sel=/.test(location.search) && !air) || of + " | " + location.search + " | " + air?.textContent; })()`],
    ["set", "k_slices", 12], ["wait", 1500],
    ["expect", "slices lowered to 12, nothing picked: slice 6 is shown", `document.querySelector(".kpanels .slice-of").textContent.includes("slice 6 of 12") || document.querySelector(".kpanels .slice-of").textContent`],
    ["set", "k_slices", 32], ["wait", 2500],
    ["expect", "a click on slice 1 of 32: it is shown, named in the address, and said to hold no tissue", `(async () => {
      document.querySelector("#strip figure").click();
      await new Promise((r) => setTimeout(r, 1500));
      const of = document.querySelector(".kpanels .slice-of").textContent, air = document.getElementById("emptySlice")?.textContent ?? "";
      return (of.includes("slice 1 of 32") && /sel=0(&|$)/.test(location.search) && air.startsWith("No tissue in slice 1 of 32")) || of + " | " + location.search + " | " + air; })()`],
    ["set", "k_slices", 16], ["wait", 1500],
    ["expect", "slices lowered to 16 after the pick: slice 1 stays selected", `(document.querySelector(".kpanels .slice-of").textContent.includes("slice 1 of 16") && /sel=0(&|$)/.test(location.search)) || document.querySelector(".kpanels .slice-of").textContent + " | " + location.search`],
    ["set", "k_slices", 1],
    ["expect", "slices 1: inversion shown, gap hidden", `!!document.getElementById("k_inversion")?.checkVisibility() && !document.getElementById("k_gapPct")?.checkVisibility()`],
    // one inversion per slice with several slices (FLAIR): interleaved inversions, residual CSF under every thumbnail
    ["url", "?seq=FSE&inv=IR&ti=2500&tr=9000&te=90&etl=16&slices=12&gap=20&invt=2&matrix=64"], ["wait", 3000],
    ["expect", "FLAIR stack: 12 thumbnails with a residual CSF caption, inversion thickness 2, slice labels on the inversions, no error", `(() => {
      const caps = [...document.querySelectorAll("#strip figcaption")].map((c) => c.innerText);
      const pct = (j) => Number(caps[j].match(/CSF (\\d+) ?%/)?.[1]);
      window.__mid1 = pct(5);
      const svg = document.getElementById("diagram")?.innerHTML ?? document.body.innerHTML;
      const bad = Object.entries({ thumbs: caps.length === 12, captions: caps.every((c) => /CSF \\d+ ?%/.test(c)), thickness: document.getElementById("k_invThick")?.checkVisibility() && document.getElementById("k_invThick").value === "2",
        ti: !!document.getElementById("k_TI")?.checkVisibility(), labels: svg.includes("180° inv") && (svg.split(">S1</text>").length - 1) >= 2,
        middleWorse: pct(5) > pct(0), labelNote: /residual signal of the nulled tissue/.test(document.getElementById("stripLabelNote").innerText) && !/white-matter/.test(document.getElementById("stripLabelNote").innerText), info: document.getElementById("info").innerText.includes("Residual CSF, this slice"),
        noAlert: !(${VISIBLE_ALERTS}) }).filter(([, ok]) => !ok).map(([k]) => k);
      return bad.length ? bad.join(", ") + " | " + caps.slice(0, 6).join(" / ") : true; })()`],
    ["expect", "FLAIR stack: the slice-profile plot leaves room for negative Mz", `document.getElementById("profilePlot").layout?.yaxis?.range?.[0] <= -1 || "range " + JSON.stringify(document.getElementById("profilePlot").layout?.yaxis?.range)`],
    ["expect", "FLAIR stack: remember the clock, then play at 1 TR per second", `(window.__clock0 = document.getElementById("clock").innerText, true)`],
    ["set", "speed", "tr1"], ["click", "play"], ["wait", 2600], ["click", "play"],
    ["expect", "FLAIR stack: playback went through whole TRs of interleaved inversions and read-outs without an error", `(() => {
      const c = document.getElementById("clock").innerText, tr = Number(c.match(/TR (\\d+)/)?.[1]);
      return (c !== window.__clock0 && tr >= 2 && !(${VISIBLE_ALERTS})) || "clock: " + window.__clock0 + " -> " + c; })()`],
    ["set", "speed", "2"],
    ["set", "k_conc", 2], ["wait", 2500],
    ["expect", "FLAIR stack, 2 concatenations: the middle slice's residual CSF drops", `(() => {
      const c = document.querySelector('#strip figure[data-j="5"] figcaption').innerText, v = Number(c.match(/CSF (\\d+) ?%/)?.[1]);
      return v < window.__mid1 ? true : "was " + window.__mid1 + ", now " + c; })()`],
    ["url", "?seq=FSE&inv=DIR&tr=8000&slices=3"], ["wait", 1500],
    ["expect", "DIR with several slices: the note says it is off, captions show the WM change, no thickness control", `document.body.innerText.includes("Two inversions (DIR) are off with more than one slice")
      && /WM/.test(document.querySelector("#strip figcaption").innerText) && !document.getElementById("k_invThick")?.checkVisibility() && !document.getElementById("k_TI1")?.checkVisibility()`],
    // a tall stack reaching into the air: thumbnails share a window from the brightest slice, air is black
    ["url", "?seq=FSE&slices=32&slice=10&gap=100"], ["wait", 3000],
    ["expect", "tall stack: a thumbnail has a black corner", `[...document.querySelectorAll("#strip canvas")].some((c) => {
      const d = c.getContext("2d").getImageData(0, 0, 1, 1).data; return d[0] === 0 && d[1] === 0 && d[2] === 0; })`],
    ["expect", "tall stack: no NaN in the diagram", `!document.getElementById("diagram").innerHTML.includes("NaN")`],
    ["expect", "tall stack: four legend entries (selected, other slices, refocusing, Mz)", `document.querySelectorAll("#profilePlot .legend .traces").length === 4`],
    ["url", "?seq=FSE&slices=32&slice=10&gap=100&sel=0"], ["click", "fillAll"],
    ["expect", "selected slice in air: no NaN in the diagram", `!document.getElementById("diagram").innerHTML.includes("NaN")`],
    ["expect", "selected slice in air: the page says so", `document.getElementById("emptySlice")?.textContent.startsWith("No tissue in slice 1 of 32") || "note: " + document.getElementById("emptySlice")?.textContent`],
    ["expect", "selected slice in air: image is black", `(() => { const d = document.getElementById("rCanvas").getContext("2d").getImageData(0, 0, 1, 1).data; return d[0] === 0 && d[1] === 0 && d[2] === 0; })()`],
    // two-point Dixon: two k-spaces, one image with four buttons, B0 non-uniformity
    ["url", "?seq=GRE"],
    ["expect", "GRE: one k-space, no Dixon buttons or note", `document.getElementById("kPanel2").hidden && document.getElementById("dixonBar").hidden && document.getElementById("dixNote").hidden && !document.getElementById("k_TEop")?.checkVisibility()`],
    ["url", "?seq=DIXON"], ["wait", 1500],
    ["expect", "Dixon: second k-space, four image buttons (no B0 map), echo times 2.24 then 3.36 ms set automatically", `(() => {
      const vis = (id) => document.getElementById(id).checkVisibility(), t = document.getElementById("info").innerText;
      return (vis("kCanvas2") && ["dix_ip", "dix_op", "dix_water", "dix_fat"].every(vis) && !vis("dix_b0") && document.getElementById("k_TEop").disabled
        && document.getElementById("kTitle").textContent.includes("in-phase") && document.getElementById("kTitle2").textContent.includes("opposed-phase")
        && /TE in-phase\\s*2\\.24 ms/.test(t) && /TE opposed-phase\\s*3\\.36 ms/.test(t) && !document.getElementById("dixNote").hidden)
        || [vis("kCanvas2"), ["dix_ip", "dix_op", "dix_water", "dix_fat"].map(vis), vis("dix_b0"), document.getElementById("k_TEop").disabled, document.getElementById("kTitle").textContent, document.getElementById("kTitle2").textContent, t].join(" | "); })()`],
    ["click", "fillAll"], ["wait", 800],
    ["expect", "Dixon, uniform B0: both k-spaces and the image are filled", `(() => { const lit = (id) => { const c = document.getElementById(id), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++; return n / (d.length / 4); };
      const v = [lit("kCanvas"), lit("kCanvas2"), lit("rCanvas")]; return v.every((x) => x > 0.02) || v.join(" "); })()`],
    ["click", "dix_fat"],
    ["expect", "Dixon: the fat button shows the fat image", `document.getElementById("dix_fat").getAttribute("aria-pressed") === "true" && document.getElementById("rTitle").textContent.startsWith("Fat image")`],
    ["url", "?seq=DIXON&b0=300"], ["click", "fillAll"], ["wait", 800],
    ["expect", "Dixon, B0 peak 300 Hz: above the sinus much of the water signal lands in the fat image; the B0 map button appears", `(() => {
      const d = document.getElementById("dixonBar").dataset, f = Number(d.fatFrontal), w = Number(d.waterFrontal);
      return (f > 0.5 * w && w > 0 && document.getElementById("dix_b0").checkVisibility() && document.getElementById("k_b0On").checked) || f + " " + w; })()`],
    ["set", "k_b0Hz", 0], ["click", "fillAll"], ["wait", 800],
    ["expect", "Dixon, B0 peak 0 Hz: above the sinus the fat image is nearly empty", `(() => {
      const d = document.getElementById("dixonBar").dataset, f = Number(d.fatFrontal), w = Number(d.waterFrontal);
      return (f < 0.15 * w && w > 0) || f + " " + w; })()`],
    ["url", "?seq=DIXON&slices=8&conc=2&sel=5"], ["click", "fillAll"], ["wait", 1500],
    ["expect", "Dixon, 8 slices in 2 passes, slice 6 chosen: both k-spaces fill and the strip has 8 thumbnails", `(() => { const lit = (id) => { const c = document.getElementById(id), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++; return n / (d.length / 4); };
      const v = [lit("kCanvas"), lit("kCanvas2"), lit("rCanvas")]; return (v.every((x) => x > 0.02) && document.querySelectorAll("#strip canvas.thumb").length === 8) || v.join(" "); })()`],
    ["url", "?seq=DIXON&slices=2&sel=1"], ["wait", 1500],
    ["set", "time", 999], ["wait", 300],
    ["expect", "Dixon, 2 slices, end of the TR: the path after the second echo (down the left edge) is drawn only in the second k-space, for both slices", `(() => {
      const blue = (id) => { const c = document.getElementById(id), S = c.width, x0 = Math.round(0.02 * S), y0 = Math.round(0.3 * S);
        const d = c.getContext("2d").getImageData(x0, y0, Math.round(0.035 * S), Math.round(0.15 * S)).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 150 && d[i + 2] > d[i] + 40) n++; return n; };
      const v = [blue("kCanvas"), blue("kCanvas2")]; return (v[0] === 0 && v[1] > 0) || v.join(" "); })()`],
    ["expect", "Dixon, slice 2 of 2 shown, end of the TR (slice 2 played last): the dot is drawn in the second k-space", `document.getElementById("kCanvas2").dataset.dot === "1" && document.getElementById("kCanvas").dataset.dot === undefined`],
    ["url", "?seq=DIXON&slices=2&sel=0"], ["wait", 1500],
    ["set", "time", 999], ["wait", 300],
    ["expect", "Dixon, slice 1 of 2 shown, end of the TR (slice 2 is playing): neither large k-space has a dot, and the second still shows slice 1's path down the left edge", `(() => {
      const blue = (id) => { const c = document.getElementById(id), S = c.width, x0 = Math.round(0.02 * S), y0 = Math.round(0.3 * S);
        const d = c.getContext("2d").getImageData(x0, y0, Math.round(0.035 * S), Math.round(0.15 * S)).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 150 && d[i + 2] > d[i] + 40) n++; return n; };
      const dots = ["kCanvas", "kCanvas2"].map((id) => document.getElementById(id).dataset.dot);
      return (dots.every((d) => d === undefined) && blue("kCanvas2") > 0) || dots.join(",") + " " + blue("kCanvas2"); })()`],
    ["expect", "Dixon, 2 slices: no label left of the sequence diagram is cut off, at the normal and the largest text size", `(() => {
      const worst = () => Math.min(...[...document.querySelectorAll("#diagram text, #cursor text")].map((t) => t.getBBox().x));
      const out = [];
      for (const s of ["1", "1.3"]) {
        document.documentElement.style.setProperty("--ts", s); window.dispatchEvent(new Event("textsizechange"));
        out.push(worst().toFixed(1));
      }
      // and in a wide font (Linux's DejaVu Sans is about as wide as Verdana; the margin was first sized for Segoe UI only)
      const wide = document.createElement("style"); wide.textContent = '#diagram text, #cursor text { font-family: Verdana, "DejaVu Sans", sans-serif !important; }';
      document.head.appendChild(wide);
      for (const s of ["1", "1.3"]) {
        document.documentElement.style.setProperty("--ts", s); window.dispatchEvent(new Event("textsizechange"));
        out.push("wide " + worst().toFixed(1));
      }
      wide.remove();
      document.documentElement.style.setProperty("--ts", "1"); window.dispatchEvent(new Event("textsizechange"));
      return out.every((x) => +x.replace("wide ", "") >= 2) || out.join(" / "); })()`],
    // ---- a small live k-space for each slice in the strip (at most 12 diagrams) ----
    ["url", "?seq=GRE&slices=5"], ["wait", 1500],
    ["expect", "5 slices: each strip figure has its image and one small k-space, and no note about a window", `(() => {
      const v = [document.querySelectorAll("#strip canvas.thumb").length, document.querySelectorAll("#strip canvas.ktile").length, document.getElementById("stripKNote").innerText];
      return (v[0] === 5 && v[1] === 5 && v[2].includes("small k-space") && !v[2].includes("nearest") && !document.getElementById("stripWindowNote").checkVisibility()) || v.join(" | "); })()`],
    ["url", "?seq=GRE&slices=32&tr=400&sel=15"], ["wait", 3000],
    ["expect", "32 slices in one pass, slice 16 selected: 12 small k-spaces, on slices 10 to 21, and the note says so; selecting slice 32 moves them to slices 21 to 32", `(async () => {
      const js = () => [...document.querySelectorAll("#strip canvas.ktile")].map((c) => Number(c.closest("figure").dataset.j)).join(",");
      const a = js(), wn = document.getElementById("stripWindowNote"), note = wn.checkVisibility() ? wn.innerText : "(hidden)";
      document.querySelector('#strip figure[data-j="31"]').click();
      await new Promise((r) => setTimeout(r, 1500));
      const b = js(), thumbs = document.querySelectorAll("#strip canvas.thumb").length;
      return (a === "9,10,11,12,13,14,15,16,17,18,19,20" && b === "20,21,22,23,24,25,26,27,28,29,30,31" && thumbs === 32 && note === "The page draws at most 12 small k-spaces, so they are shown for the selected slice and its 11 nearest neighbours. Click a slice to move them.") || [a, b, thumbs, note].join(" | "); })()`],
    ["url", "?seq=GRE&slices=32&conc=7&sel=0"], ["wait", 3000],
    ["expect", "32 slices in 7 passes: small k-spaces under the 5 slices of the pass shown, the note says so, and a slice of pass 2 moves them", `(async () => {
      const js = () => [...document.querySelectorAll("#strip canvas.ktile")].map((c) => Number(c.closest("figure").dataset.j)).join(",");
      const a = js(), note = document.getElementById("stripWindowNote").innerText;
      document.querySelector('#strip figure[data-j="22"]').click();
      await new Promise((r) => setTimeout(r, 2000));
      const b = js(), note2 = document.getElementById("stripWindowNote").innerText;
      return (a === "0,7,14,21,28" && b === "1,8,15,22,29" && note === "The page draws at most 12 small k-spaces. With several passes they are shown for the slices of the pass being played (pass 1)." && note2.endsWith("(pass 2).")) || [a, b, note, note2].join(" | "); })()`],
    // the drawn path is as fine with many slices in the TR as with one (was: 2500 points over the whole TR, so EPI's turns were cut off)
    ["url", "?seq=EPI&matrix=32&slices=1"], ["wait", 3000], ["set", "time", 1000], ["wait", 1000],
    ["expect", "EPI, one slice: remember how often the drawn path crosses the left edge, the middle and the right edge of the sampled box", `(() => {
      window.__cross = () => { const cv = document.getElementById("kCanvas"), [l, , w] = cv.dataset.grid.split(",").map(Number), ctx = cv.getContext("2d");
        const runs = (x) => { const d = ctx.getImageData(Math.round(x), 0, 1, cv.height).data; let n = 0, on = false;
          for (let y = 0; y < cv.height; y++) { const b = d[4 * y + 2] > 200 && d[4 * y + 1] > 170 && d[4 * y] < 190; if (b && !on) n++; on = b; } return n; };
        return [runs(l + 3), runs(l + w / 2), runs(l + w - 3), Number(cv.dataset.samples)]; };
      const a = window.__cross(); sessionStorage.setItem("epiCross", a.join(","));
      return (a[0] >= 20 && a[1] >= 20 && a[2] >= 20 && a[3] > 500) || a.join("/"); })()`],
    ["url", "?seq=EPI&matrix=32&slices=12&sel=0"], ["wait", 3500], ["set", "time", 1000], ["wait", 1200],
    ["expect", "EPI, 12 slices in the TR: slice 1's drawn path crosses the box edges as often as with one slice, and as many samples are taken", `(() => {
      const cv = document.getElementById("kCanvas"), [l, , w] = cv.dataset.grid.split(",").map(Number), ctx = cv.getContext("2d");
      const runs = (x) => { const d = ctx.getImageData(Math.round(x), 0, 1, cv.height).data; let n = 0, on = false;
        for (let y = 0; y < cv.height; y++) { const b = d[4 * y + 2] > 200 && d[4 * y + 1] > 170 && d[4 * y] < 190; if (b && !on) n++; on = b; } return n; };
      const one = sessionStorage.getItem("epiCross").split(",").map(Number), a = [runs(l + 3), runs(l + w / 2), runs(l + w - 3), Number(cv.dataset.samples)];
      return (Math.abs(a[0] - one[0]) <= 1 && Math.abs(a[1] - one[1]) <= 1 && Math.abs(a[2] - one[2]) <= 1 && a[3] === one[3]) || "one slice " + one.join("/") + ", 12 slices " + a.join("/"); })()`],
    // the path's points are its corners (so every EPI turn has one shape); between corners the line is drawn up to "now"
    ["url", "?seq=SE&matrix=32"], ["wait", 3000], ["set", "time", 42], ["wait", 800],
    ["expect", "spin echo, halfway along the readout line: the drawn path reaches the dot (it does not wait at the line's start)", `(() => {
      const cv = document.getElementById("kCanvas"), ctx = cv.getContext("2d"), [l, , w] = cv.dataset.grid.split(",").map(Number), tip = (cv.dataset.tip || "").split(",").map(Number);
      if (tip.length !== 2) return "no tip";
      const d = ctx.getImageData(Math.round(tip[0] - 12), Math.round(tip[1]) - 2, 1, 5).data; let on = false;
      for (let i = 0; i < 5; i++) if (d[4 * i + 2] > 200 && d[4 * i + 1] > 170 && d[4 * i] < 190) on = true;
      return (on && tip[0] > l + 0.2 * w && tip[0] < l + 0.8 * w) || "tip " + tip.join(",") + ", box from " + l + " width " + w + ", path beside the dot: " + on; })()`],
    // each ADC box shows its own slice's echo, all on one scale (was: the selected slice's echo in every box)
    ["url", "?seq=GRE&slices=32&conc=7&sel=0"], ["wait", 3000], ["set", "trJump", 65], ["wait", 2500],
    ["expect", "empty slice 1 selected, centre line: its ADC box is flat, the other four show echoes, slice 15's taller than slice 29's; selecting slice 8 changes none of them", `(async () => {
      const heights = () => (document.querySelector("#diagram path title")?.textContent === "Received signal magnitude" ? document.querySelector("#diagram path title").parentElement : [...document.querySelectorAll("#diagram path")].find((p) => p.querySelector("title")?.textContent === "Received signal magnitude"))
        .getAttribute("d").split("M").filter(Boolean).map((s) => { const ys = s.split("L").map((pt) => Number(pt.split(",")[1])); return Math.max(...ys) - Math.min(...ys); });
      const a = heights();
      document.querySelector('#strip figure[data-j="7"]').click();
      await new Promise((r) => setTimeout(r, 2500));
      const b = heights(), r = (x) => x.map((v) => v.toFixed(1)).join(",");
      // played in the order 1, 15, 29, 8, 22
      return (a.length === 5 && a[0] < 0.5 && a.slice(1).every((h) => h > 3) && a[1] > 1.2 * a[2] && r(a) === r(b)) || r(a) + " | " + r(b); })()`],
    ["url", "?seq=GRE&slices=32&tr=200&conc=2&sel=31"], ["wait", 3000],
    ["expect", "32 slices in 2 passes (16 each): 12 small k-spaces, on the selected slice and its nearest slices of the same pass", `(() => {
      const a = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => Number(c.closest("figure").dataset.j)).join(","), note = document.getElementById("stripWindowNote").innerText;
      return (a === "9,11,13,15,17,19,21,23,25,27,29,31" && note.endsWith("(pass 2): the selected slice and its 11 nearest slices in that pass.")) || a + " | " + note; })()`],
    ["url", "?seq=DIXON&slices=8&sel=5"], ["wait", 2500],
    ["expect", "Dixon, 8 slices: every slice has its two small k-spaces (16), echo 1 above echo 2, and no note about a window", `(() => {
      const t = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => c.closest("figure").dataset.j + ":" + c.dataset.echo).join(",");
      const wn = document.getElementById("stripWindowNote"), note = wn.checkVisibility() ? wn.innerText : "(hidden)";
      return (t === [0, 1, 2, 3, 4, 5, 6, 7].map((j) => j + ":0," + j + ":1").join(",") && note === "(hidden)") || [t, note].join(" | "); })()`],
    ["url", "?seq=DIXON&slices=16&sel=15&tr=400"], ["wait", 3000],
    ["expect", "Dixon, 16 slices, slice 16 selected: 24 small k-spaces on the 12 slices 5 to 16, and the note says so", `(() => {
      const t = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => c.closest("figure").dataset.j + ":" + c.dataset.echo).join(",");
      const wn = document.getElementById("stripWindowNote"), note = wn.checkVisibility() ? wn.innerText : "(hidden)";
      return (t === [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((j) => j + ":0," + j + ":1").join(",")
        && note === "The page draws small k-spaces for at most 12 slices (24 with Dixon's two echoes), so they are shown for the selected slice and its 11 nearest neighbours. Click a slice to move them.") || [t, note].join(" | "); })()`],
    ["url", "?seq=DIXON&slices=12&conc=3&sel=5"], ["wait", 2500],
    ["expect", "Dixon, 12 slices: every caption sits directly under its image, and the small k-spaces line up below the captions", `(() => {
      const figs = [...document.querySelectorAll("#strip figure")], bad = [], rows = new Map();
      for (const f of figs) {
        const th = f.querySelector("canvas.thumb").getBoundingClientRect(), cap = f.querySelector("figcaption").getBoundingClientRect(), k = f.querySelector("canvas.ktile");
        if (cap.top - th.bottom > 8 || cap.top < th.bottom) bad.push("caption S" + (Number(f.dataset.j) + 1) + " " + Math.round(cap.top - th.bottom));
        if (k) { const kt = Math.round(k.getBoundingClientRect().top), key = Math.round(th.top); if (kt < cap.bottom - 1) bad.push("k-space above caption end S" + (Number(f.dataset.j) + 1));
          if (rows.has(key) && rows.get(key) !== kt) bad.push("k-space tops differ in a row: " + rows.get(key) + " " + kt); rows.set(key, kt); }
      }
      return (figs.length === 12 && document.querySelectorAll("#strip canvas.ktile").length === 24 && bad.length === 0) || bad.join("; ") || "counts"; })()`],
    ["expect", "several passes: each caption is two lines, the place (S10 · P1 #4) then the signal change in one piece", `(() => {
      const bad = [];
      for (const f of document.querySelectorAll("#strip figure")) {
        const w = f.querySelector(".cap-where"), v = f.querySelector(".cap-val"), n = "S" + (Number(f.dataset.j) + 1);
        if (!w || !v) { bad.push(n + " has no parts"); continue; }
        if (!/^WM [+−]?\\d+\\.\\d%$/.test(v.innerText)) bad.push(n + " value: " + v.innerText);
        if (v.getClientRects().length !== 1 || w.getClientRects().length !== 1) bad.push(n + " wraps");
        if (v.getBoundingClientRect().top < w.getBoundingClientRect().bottom - 1) bad.push(n + " value not on its own line");
        if (/·\\s*$/.test(f.querySelector("figcaption").innerText.split("\\n")[0])) bad.push(n + " line 1 ends with a dot");
      }
      const s10 = document.querySelector('#strip figure[data-j="9"] .cap-where')?.innerText;
      if (s10 !== "S10 · P1 #4") bad.push("S10 reads " + s10);
      return bad.length === 0 || bad.join("; "); })()`],
    ["expect", "several passes: Reset is labelled Reset pass and a Restart scan button is shown", `(() => {
      const r = document.getElementById("reset").innerText.trim(), b = document.getElementById("restartScan");
      return (r === "Reset pass" && !!b?.checkVisibility() && b.innerText.trim() === "Restart scan" && document.getElementById("passNote").innerText.startsWith("Pass 3 of 3")) || r + " | " + (b ? b.innerText + " visible " + b.checkVisibility() : "no button") + " | " + document.getElementById("passNote").innerText; })()`],
    ["click", "nextTr"], ["click", "nextTr"], ["click", "restartScan"], ["wait", 2500],
    ["expect", "Restart scan from pass 3: pass 1, TR 1, slice 1 selected, passes 2 and 3 not started", `(() => {
      const v = [document.getElementById("passNote").innerText.slice(0, 11), document.getElementById("clock").innerText.slice(0, 7), [...document.querySelectorAll("#strip figure.sel")].map((f) => f.dataset.j).join(","),
        document.querySelector('#strip figure[data-j="1"] figcaption').innerText.includes("pass 2 · not started"), document.querySelector('#strip figure[data-j="2"] figcaption').innerText.includes("pass 3 · not started"),
        new URLSearchParams(location.search).get("sel"), document.getElementById("play").innerText.includes("Play")];
      return v.join("|") === "Pass 1 of 3|TR 1 of|0|true|true|0|true" || v.join("|"); })()`],
    ["url", "?seq=DIXON&slices=12&tr=200"], ["wait", 2500],
    ["expect", "one pass: the button reads Reset and there is no Restart scan button", `(() => {
      const r = document.getElementById("reset").innerText.trim(), b = document.getElementById("restartScan");
      return (r === "Reset" && !!b && !b.checkVisibility()) || r + " | " + (b ? "visible " + b.checkVisibility() : "no button"); })()`],
    ["expect", "one pass, 12 slices: no caption breaks inside the signal change, none ends a line with a dot, and all captions have the same form", `(() => {
      const check = () => { const bad = [], forms = new Set();
        for (const f of document.querySelectorAll("#strip figure")) {
          const w = f.querySelector(".cap-where"), v = f.querySelector(".cap-val"), n = "S" + (Number(f.dataset.j) + 1);
          if (!w || !v) { bad.push(n + " has no parts"); continue; }
          if (!/^WM [+−]?\\d+\\.\\d%$/.test(v.innerText)) bad.push(n + " value: " + v.innerText);
          if (v.getClientRects().length !== 1 || w.getClientRects().length !== 1) bad.push(n + " wraps");
          const lines = f.querySelector("figcaption").innerText.split("\\n");
          if (lines.some((l) => /·\\s*$/.test(l) || /^\\s*%/.test(l))) bad.push(n + " lines: " + lines.join(" / "));
          forms.add(v.getBoundingClientRect().top >= w.getBoundingClientRect().bottom - 1 ? "two" : "one");
        }
        if (forms.size !== 1) bad.push("mixed forms");
        return { bad, form: [...forms][0] }; };
      const a = check();
      document.documentElement.style.setProperty("--ts", "1.3"); window.dispatchEvent(new Event("textsizechange"));
      const b = check();
      document.documentElement.style.setProperty("--ts", "1"); window.dispatchEvent(new Event("textsizechange"));
      const c = check();
      return (a.bad.length + b.bad.length + c.bad.length === 0 && b.form === "two" && c.form === a.form) || ["normal (" + a.form + "): " + a.bad.join("; "), "large (" + b.form + "): " + b.bad.join("; "), "back (" + c.form + "): " + c.bad.join("; ")].join(" | "); })()`],
    ["url", "?seq=GRE&slices=3&sel=0"], ["wait", 1500],
    ["set", "time", 999], ["wait", 800],
    ["expect", "3 slices, slice 1 shown, end of the first TR: one slice is marked as playing (not slice 1), the only dot is in its small k-space, and every small k-space holds the same one row as the large one", `(() => {
      const now = [...document.querySelectorAll("#strip figure.now")].map((f) => f.dataset.j), tiles = [...document.querySelectorAll("#strip canvas.ktile")];
      const dots = tiles.filter((c) => c.dataset.dot === "1").map((c) => c.closest("figure").dataset.j), big = document.getElementById("kCanvas").dataset;
      const n = tiles.map((c) => c.dataset.samples);
      return (now.length === 1 && now[0] !== "0" && dots.join() === now[0] && big.dot === undefined && Number(big.samples) > 0 && n.every((x) => x === big.samples)) || [now, dots, big.dot, big.samples, n].join(" | "); })()`],
    ["click", "fillAll"], ["wait", 1500],
    ["expect", "3 slices, Fill all: every small k-space is full and coloured", `(() => {
      const big = document.getElementById("kCanvas").dataset.samples;
      const v = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 40 && !(d[i + 2] > 200 && d[i + 1] > 180)) n++;
        return [c.dataset.samples, n / (d.length / 4)]; });
      return (Number(big) > 1000 && v.length === 3 && v.every(([s, f]) => s === big && f > 0.1)) || big + " " + v.join(" | "); })()`],
    ["url", "?seq=FSE&slices=3&sel=1"], ["click", "fillAll"], ["wait", 1500],
    ["expect", "fast spin echo, 3 slices, Fill all: every small k-space is full", `(() => { const big = document.getElementById("kCanvas").dataset.samples, n = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => c.dataset.samples);
      return (Number(big) > 1000 && n.length === 3 && n.every((x) => x === big)) || big + " " + n; })()`],
    ["click", "reset"], ["set", "time", 999], ["wait", 800],
    ["expect", "fast spin echo, 3 slices, end of the first TR: one dot among the small k-spaces, each holding the same rows as the large one", `(() => { const tiles = [...document.querySelectorAll("#strip canvas.ktile")], big = document.getElementById("kCanvas").dataset.samples;
      const dots = tiles.filter((c) => c.dataset.dot === "1").length, n = tiles.map((c) => c.dataset.samples);
      return (dots === 1 && Number(big) > 0 && n.every((x) => x === big)) || dots + " " + big + " " + n; })()`],
    ["url", "?seq=FSE&inv=IR&ti=2500&tr=9000&te=90&etl=16&slices=12&gap=20&invt=2&matrix=64"], ["wait", 3000],
    ["set", "time", 500], ["wait", 800],
    ["expect", "FLAIR, 12 slices (one inversion each), mid TR: 12 small k-spaces, one slice marked as playing, and any dot is in that slice's small k-space", `(() => {
      const now = [...document.querySelectorAll("#strip figure.now")].map((f) => f.dataset.j), tiles = [...document.querySelectorAll("#strip canvas.ktile")];
      const dots = tiles.filter((c) => c.dataset.dot === "1").map((c) => c.closest("figure").dataset.j);
      return (tiles.length === 12 && now.length === 1 && dots.length <= 1 && dots.every((j) => j === now[0])) || [tiles.length, now, dots].join(" | "); })()`],
    ["url", "?seq=SE&slices=6&conc=2&sel=0"], ["click", "fillAll"], ["wait", 2000],
    ["expect", "6 slices in 2 passes, pass 1 filled: pass 1's small k-spaces are full, pass 2's are empty and have no dot; choosing a pass 2 slice shows pass 1's as full", `(async () => {
      const read = () => [...document.querySelectorAll("#strip canvas.ktile")].map((c) => [c.closest("figure").classList.contains("other"), Number(c.dataset.samples), c.dataset.dot]);
      const a = read(), full = Number(document.getElementById("kCanvas").dataset.samples);
      const okA = a.length === 6 && full > 1000 && a.every(([other, n, dot]) => (other ? n === 0 && dot === undefined : n === full));
      document.querySelector('#strip figure[data-j="1"]').click();
      await new Promise((r) => setTimeout(r, 2000));
      const b = read(), okB = b.filter(([other]) => other).length === 3 && b.every(([other, n, dot]) => (other ? n === full && dot === undefined : n < full));
      return (okA && okB) || full + " || " + a.join(" | ") + " || " + b.join(" | "); })()`],
    ["url", "?seq=GRE&slices=12&matrix=256"], ["click", "fillAll"], ["wait", 5000],
    ["expect", "12 slices, matrix 256: all 12 small k-spaces are full", `(() => {
      const big = document.getElementById("kCanvas").dataset.samples, n = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => c.dataset.samples);
      return (n.length === 12 && n.every((x) => x === big)) || [big, n].join(" | "); })()`],
    ["speed", "12 slices, matrix 256: a move of the time slider returns", `(() => {
      const el = document.getElementById("time"); el.value = 500; const t0 = performance.now(); el.dispatchEvent(new Event("input", { bubbles: true })); const dt = performance.now() - t0;
      return { ok: dt < 500, detail: dt.toFixed(0) + " ms, limit 500 ms" }; })()`],
    ["url", "?seq=GRE&slices=12"], ["click", "fillAll"], ["wait", 1500],
    ["set", "k_slices", 5], ["wait", 1500],
    ["expect", "12 slices filled, then 5 slices (review finding: this threw and left the old strip): 5 figures, 5 small k-spaces, the large k-space drawn", `(() => {
      const v = [document.querySelectorAll("#strip figure").length, document.querySelectorAll("#strip canvas.ktile").length, document.getElementById("kCanvas").dataset.samples];
      return (v[0] === 5 && v[1] === 5 && v[2] !== undefined) || v.join(" "); })()`],
    ["url", "?seq=GRE&slices=4"], ["wait", 1500],
    ["set", "k_seq", "DIXON"], ["wait", 2000],
    ["expect", "4 slices, gradient echo then Dixon: two small k-spaces per slice, and the large echo-1 panel is still its own (ten times the tiles' pixels would not fit a tile)", `(() => {
      const t = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => c.dataset.echo).join(""), k = document.getElementById("kCanvas");
      const d = k.getContext("2d").getImageData(k.width - 60, k.height / 2 - 20, 60, 20).data; let label = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 100 && Math.abs(d[i] - d[i + 2]) < 20) label++; // the grey "kx" axis label
      return (t === "01010101" && label > 5) || t + " " + label; })()`],
    ["url", "?seq=GRE&slices=12&matrix=256"], ["wait", 4000],
    ["speed", "12 slices, matrix 256, played at 10 TRs per second (review finding: about 60 frames)", `(async () => {
      const sp = document.getElementById("speed"); sp.value = [...sp.options].find((o) => o.textContent.includes("10 TRs")).value; sp.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("play").click();
      await new Promise((r) => setTimeout(r, 500));
      let n = 0; const t0 = performance.now();
      await new Promise((done) => { const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); });
      document.getElementById("play").click();
      return { ok: n >= 80, detail: n + " frames in 2 seconds, at least 80 expected" }; })()`],
    // pausing fast playback: no small k-space is left a TR behind (review finding)
    ["url", "?seq=GRE&slices=12&tr=300&matrix=256"],
    ["expect", "paused at 10 TRs per second: every small k-space holds all the rows of the TRs already played", `(async () => {
      const sp = document.getElementById("speed"); sp.value = [...sp.options].find((o) => o.textContent.includes("10 TRs")).value; sp.dispatchEvent(new Event("change", { bubbles: true }));
      const bad = [];
      for (let k = 0; k < 4; k++) {
        document.getElementById("play").click();
        await new Promise((r) => setTimeout(r, 430));
        document.getElementById("play").click();
        await new Promise((r) => setTimeout(r, 700));
        const tr = Number(document.getElementById("clock").innerText.match(/TR (\\d+)/)?.[1]);
        const s = [...document.querySelectorAll("#strip canvas.ktile")].map((c) => Number(c.dataset.samples));
        if (!(Math.min(...s) >= (tr - 1) * 256)) bad.push("TR " + tr + ": " + s.join(","));
      }
      return bad.length === 0 || bad.join(" | "); })()`],
    // the slice-select slider at the largest stack stays fast (finding: a rebuild took about a second at 32 slices)
    ["url", "?seq=GRE&slices=32&matrix=128"],
    ["speed", "32 slices, matrix 128: a slider change redraws", `(() => {
      const e = document.getElementById("k_TE"), t0 = performance.now(); e.value = "6"; e.dispatchEvent(new Event("input", { bubbles: true }));
      const ms = performance.now() - t0; return { ok: ms < 500, detail: ms.toFixed(0) + " ms, limit 500 ms" }; })()`],
    ...KSPACE_NUMBERS, ...KSPACE_PLAY, ...KSPACE_DIXON, ...KSPACE_SLIDERS, ...KSPACE_ADDRESS, ...KSPACE_SMALL,
  ] },
  { name: "bloch", path: "bloch/", steps: [
    ["cycle", "program"], ["set", "flip", 180], ["click", "play"], ["wait", 1500], ["click", "play"],
    ["set", "pmode", "b1"], ["set", "b1", 11.7], ["set", "pdur", 1],
    ["expect", "B1 mode: fixed B1, doubled duration gives about 180 degrees", `Math.abs(parseFloat(document.getElementById("flipV").textContent) - 180) <= 1`],
    ["set", "b1Num", 11.74], ["set", "pdurNum", 0.37], ["set", "pdurNum", 0.5],
    ["expect", "typed B1 and duration are used exactly", `document.getElementById("flipEq").textContent.includes("11.74 µT × 0.50 ms") && document.getElementById("flipV").textContent === "90°"`],
    ["set", "pmode", "flip"],
    ["set", "shape", "sinc"],
    ["expect", "the signal plot draws B1 in µT on its own axis, negative in a sinc's side lobes", `(() => {
      const t = document.getElementById("traces").data.find((d) => d.name === "B1 (µT)");
      if (!t) return "no B1 trace";
      const lo = Math.min(...t.y), hi = Math.max(...t.y);
      return (t.yaxis === "y2" && lo < 0 && hi > 0 && hi > -3 * lo) || "axis " + t.yaxis + ", min " + lo + ", max " + hi; })()`],
    ["expect", "box-zoom the signal plot with the mouse", `(async () => {
      const g = document.getElementById("traces"), d = g.querySelector(".nsewdrag"), r = d.getBoundingClientRect(), before = g.layout.yaxis2.range[1];
      const ev = (el, type, fx, fy) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0,
        buttons: type === "mouseup" ? 0 : 1, clientX: r.left + fx * r.width, clientY: r.top + fy * r.height }));
      ev(d, "mousedown", 0.3, 0.3);
      for (const f of [0.35, 0.45, 0.6]) { ev(document, "mousemove", f, f); await new Promise((ok) => setTimeout(ok, 30)); }
      ev(document, "mouseup", 0.6, 0.6);
      await new Promise((ok) => setTimeout(ok, 300));
      const after = g.layout.yaxis2.range[1];
      return after < 0.9 * before || "B1 axis top " + before + " -> " + after; })()`],
    ["set", "flip", 180],
    ["expect", "the B1 axis follows a stronger pulse after the student has zoomed", `(() => {
      const g = document.getElementById("traces"), t = g.data.find((d) => d.name === "B1 (µT)"), r = g.layout.yaxis2.range;
      return r[1] > Math.max(...t.y) || "axis to " + r[1] + ", B1 peak " + Math.max(...t.y); })()`],
    ["set", "flip", 90],
    ["set", "shape", "rect"],
    ["set", "frame", "lab"], ["click", "play"], ["wait", 1500], ["click", "play"],
    ["expect", "lab frame shows its label", `!document.getElementById("labNote").hidden`],
    ["set", "program", "ir"],
    ["expect", "lab frame survives a change of experiment", `document.getElementById("frame").value === "lab" && !document.getElementById("labNote").hidden`],
    ["set", "frame", "rot"],
    ["expect", "rotating frame hides the lab label", `document.getElementById("labNote").hidden`],
    ["click", "play"], ["wait", 800], ["click", "reset"],
    ["expect", "Reset pauses and returns to equilibrium", `+document.getElementById("time").value === 0 && document.getElementById("play").textContent === "Play" && document.getElementById("readout").textContent.includes("start")`],
    ["set", "time", 40],
    ["expect", "mid-pulse readout shows the flip so far", `/\\d+° of 180° so far/.test(document.getElementById("readout").textContent)`],
    ["expect", "B1 field is drawn mid-pulse", `document.getElementById("scene").data.some((t) => t.name === "B1" && t.visible !== false)`],
    ["click", "showB1"],
    ["expect", "Show B1 off hides the field", `document.getElementById("scene").data.filter((t) => t.name === "B1").every((t) => t.visible === false)`],
    ["click", "showB1"],
    ["set", "program", "se"], ["set", "reps", 2], ["set", "tr", 500],
    ["expect", "TR and repetitions controls exist; no raise note at TR 500", `document.getElementById("trNote").hidden && document.getElementById("trV").textContent === "500 ms"`],
    ["set", "time", 1e6],
    ["expect", "readout shows the second TR at the end", `document.getElementById("readout").textContent.includes("TR 2 of 2")`],
    ["set", "tr", 50], ["set", "delay", 100],
    ["expect", "too-short TR is raised with a note", `!document.getElementById("trNote").hidden && document.getElementById("trNote").textContent.includes("201 ms")`],
    ["set", "program", "pulse"],
    ["expect", "Delay is disabled for the pulse experiment", `document.getElementById("delay").disabled`],
    ["set", "program", "se"], ["set", "tr", 500], ["set", "delay", 20],
    ["expect", "every control has a hint marker", `document.querySelectorAll(".hint-btn").length >= 18`],
    ["expect", "a hint opens on focus with the approved text", `(async () => {
      const b = document.querySelector('label[for="flip"] .hint-btn'); b.focus();
      // headless pages never have window focus, so focus() fires no focus event there; a real browser does
      if (!document.hasFocus()) b.dispatchEvent(new FocusEvent("focus"));
      await new Promise((r) => setTimeout(r, 100));
      const p = document.querySelector(".hint-pop");
      const r = p.getBoundingClientRect();
      return p.checkVisibility() && p.textContent.startsWith("How far the pulse tips the magnetization")
        && r.left >= 0 && r.right <= innerWidth; })()`],
    ["expect", "Escape closes the hint", `(async () => {
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await new Promise((r) => setTimeout(r, 100));
      return !document.querySelector(".hint-pop").checkVisibility(); })()`],
    ["expect", "a touch tap on '?' opens the hint and leaves it open", `(async () => {
      const b = document.querySelector('label[for="tr"] .hint-btn');
      // the order a phone fires for one tap: pointerdown, emulated mouseenter, focus, click
      b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      b.dispatchEvent(new MouseEvent("mouseenter"));
      b.dispatchEvent(new FocusEvent("focus"));
      b.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 100));
      const p = document.querySelector(".hint-pop"), open = p.checkVisibility() && p.textContent.startsWith("The repetition time");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      return open; })()`],
    ["expect", "hint buttons have distinct names and stay out of each control's name", `(() => {
      const btns = [...document.querySelectorAll(".hint-btn")], names = btns.map((b) => b.getAttribute("aria-label"));
      const distinct = new Set(names).size === names.length && names.every((n) => n.startsWith("About "));
      const clean = [...document.querySelectorAll("label[for]")].filter((l) => l.querySelector(".hint-btn")).every((l) => {
        const c = document.getElementById(l.htmlFor), ids = (c.getAttribute("aria-labelledby") || "").split(" ").filter(Boolean);
        const name = ids.map((i) => document.getElementById(i)?.textContent ?? "").join(" ");
        return ids.length > 0 && name.trim() !== "" && !name.includes("About") && !name.includes("?"); });
      return distinct && clean; })()`],
    ["expect", "Delay reaches TI values that null long-T1 tissue", `+document.getElementById("delay").max >= 3000`],
    ["expect", "a note under the traces explains the T2 curve versus the signal envelope", `(() => {
      const n = document.getElementById("tracesNote"); return !!n && n.checkVisibility()
        && n.textContent.includes("T2 decay") && n.textContent.includes("dephasing"); })()`],
    ["expect", "the time slider keeps its width whatever the readout says (dragging must not bounce)", `(() => {
      const t = document.getElementById("time"), widths = [];
      for (const v of [0, 40, 200, 400, 900]) { t.value = v; t.dispatchEvent(new Event("input")); widths.push(t.getBoundingClientRect().width); }
      t.value = 0; t.dispatchEvent(new Event("input"));
      return Math.max(...widths) - Math.min(...widths) < 1; })()`],
    ["expect", "the 3D view keeps its orientation when the tool changes from orbital rotation to pan", `(async () => {
      const el = document.getElementById("scene"), wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const eye = () => { const e = el._fullLayout.scene._scene.getCamera().eye; return [e.x, e.y, e.z]; };
      const tool = async (v) => { const b = el.querySelector('.modebar-btn[data-attr="scene.dragmode"][data-val="' + v + '"]');
        b.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); b.click(); await wait(400); };
      const start = eye();
      await tool("orbit");
      const cv = el._fullLayout.scene._scene.glplot.canvas, r = cv.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const ev = (t, dx, dy, b) => cv.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x + dx, clientY: y + dy, buttons: b, view: window }));
      ev("mousedown", 0, 0, 1);
      for (let k = 1; k <= 10; k++) { ev("mousemove", k * 12, k * 6, 1); await wait(30); }
      ev("mouseup", 120, 60, 0); await wait(600);
      const turned = eye();
      if (Math.hypot(...turned.map((v, i) => v - start[i])) < 0.3) return "the drag did not turn the view";
      await tool("pan");
      const after = eye(), moved = Math.hypot(...after.map((v, i) => v - turned[i]));
      await tool("turntable");
      return moved < 0.05 || "the view moved by " + moved.toFixed(2) + " when the tool changed"; })()`],
    ["nowebgl"], ["expect", "with WebGL off, the 3D panel says so and the signal plots still draw", NO_WEBGL_OK(["scene"])],
    ["click", "play"], ["wait", 1000], ["click", "play"],
    ["expect", "with WebGL off, playback still moves the time readout", `!document.getElementById("readout").textContent.startsWith("0.00 ms")`],
    ["cycle", "program"], ["set", "frame", "lab"], ["click", "reset"],
  ] },
  { name: "coil", path: "coil/", steps: [
    ["cycle", "geometry"], ["set", "radius", 8],
    ["click", "tabBtnRf"], ["cycle", "b0axis"], ["click", "flip_standard"], ["click", "b1_full"], ["click", "tabBtnCoil"],
    ["nowebgl"], ["expect", "with WebGL off, the coil geometry panel says so and the field maps still draw", NO_WEBGL_OK(["geom3d"])],
    ["cycle", "geometry"], ["click", "tabBtnRf"], ["click", "tabBtnCoil"],
  ] },
  { name: "signal", path: "signal/", steps: [["cycle", "field"], ["cycle", "kind"], ["set", "tbw", 8]] },
  { name: "phantom", path: "phantom/", steps: [
    ["cycle", "mode"], ["cycle", "window"], ["set", "zpos", 20], ["click", "lesions"], ["cycle", "res"],
    ["expect", "Colin27 is the phantom shown, with its credit; BrainWeb is offered only when its data is present", `(async () => {
      const ok = (await fetch("../data/brainweb/subject04_labels_1mm.json")).ok;
      const c27 = (await fetch("../data/colin27/colin27_labels_0.5mm.json")).ok;
      for (let i = 0; i < 80 && c27 && document.body.dataset.phantom !== "colin27"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      const s = document.getElementById("phantomSrc"), o = s.querySelector('[value="brainweb"]');
      if (s.hidden !== !(ok || c27) || o.disabled !== !ok) return false;
      return !c27 || (document.body.dataset.phantom === "colin27" && s.value === "colin27" && document.getElementById("bwCredit").hidden
        && document.getElementById("c27Credit").checkVisibility() && document.getElementById("c27Credit").textContent.includes("Copyright (C) 1993")
        && document.getElementById("c27Cite").textContent.includes("Holmes")); })()`],
    ["set", "zpos", 14],
    ["expect", "the Colin27 head is centred in the sagittal frame (skipped without data)", `(async () => {
      if (document.body.dataset.phantom !== "colin27") return true;
      await new Promise((r) => setTimeout(r, 300));
      // the data's middle is at z = 22 mm: z = 14 -> (22 + 125 - 14) / 250 = 53.2 % from the top
      const top = parseFloat(document.getElementById("frame_sagittal").querySelector(".xh.h").style.top);
      return Math.abs(top - 53.2) < 0.5 || "line at " + top + " %"; })()`],
    ["expect", "BrainWeb draws with its credit (skipped without data)", `(async () => {
      const s = document.getElementById("phantomSrc"); if (s.hidden || s.querySelector('[value="brainweb"]').disabled) return true;
      s.value = "brainweb"; s.dispatchEvent(new Event("input", { bubbles: true }));
      for (let i = 0; i < 50 && document.body.dataset.phantom !== "brainweb"; i++) await new Promise((r) => setTimeout(r, 100));
      return document.body.dataset.phantom === "brainweb" && document.getElementById("bwStatus").textContent === ""
        && !document.getElementById("bwStatus").offsetParent
        && !document.getElementById("bwCredit").hidden && document.getElementById("seed").disabled
        && document.getElementById("bwCite").checkVisibility() && document.getElementById("bwCite").textContent.includes("Collins")
        && !document.querySelector("h1").innerText.includes("Procedural") && !document.body.innerText.includes("not a segmentation of a real person")
        && !document.body.innerText.includes("no stored data"); })()`],
    ["expect", "back to Generated restores the procedural wording and hides the citations (skipped without data)", `(async () => {
      const s = document.getElementById("phantomSrc"); if (s.hidden) return true;
      s.value = "generated"; s.dispatchEvent(new Event("input", { bubbles: true }));
      for (let i = 0; i < 50 && document.body.dataset.phantom !== "generated"; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      return document.body.dataset.phantom === "generated" && !document.getElementById("bwCite").checkVisibility()
        && !document.getElementById("c27Credit").checkVisibility() && !document.getElementById("seed").disabled
        && document.querySelector("h1").innerText === "Procedural head phantom" && document.body.innerText.includes("not a segmentation of a real person"); })()`],
    ["set", "xpos", 5], ["set", "ypos", 0], ["set", "zpos", 14],
    ["expect", "linked slice lines mark the other two slices on each view", `(async () => {
      await new Promise((r) => setTimeout(r, 200));
      const pct = (el, prop) => parseFloat(el.style[prop]);
      const ax = document.getElementById("frame_axial"), sag = document.getElementById("frame_sagittal");
      // axial: x = 5 -> (5 + 125) / 250 = 52 % from the left; y = 0 -> (8 + 125 - 0) / 250 = 53.2 % from the top
      // sagittal: y = 0 -> screen-right 0 -> (0 + 8 + 125) / 250 = 53.2 %; z = 14 -> (-25 + 125 - 14) / 250 = 34.4 %
      return Math.abs(pct(ax.querySelector(".xh.v"), "left") - 52) < 0.5 && Math.abs(pct(ax.querySelector(".xh.h"), "top") - 53.2) < 0.5
        && Math.abs(pct(sag.querySelector(".xh.v"), "left") - 53.2) < 0.5 && Math.abs(pct(sag.querySelector(".xh.h"), "top") - 34.4) < 0.5; })()`],
    ["expect", "clicking an image moves the other two slices to that point", `(async () => {
      const f = document.getElementById("frame_axial"), r = f.getBoundingClientRect();
      // the centre of the axial view is screen (0, 8) mm: patient x = 0, y = 8
      f.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      f.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
      await new Promise((r) => setTimeout(r, 200));
      return +document.getElementById("xpos").value === 0 && +document.getElementById("ypos").value === 8
        && +document.getElementById("zpos").value === 14 && document.getElementById("xposV").textContent === "0"; })()`],
  ] },
  { name: "tuning", path: "tuning/", steps: [
    ["click", "auto"], ["expect", "Tune & match gives a matched coil", `!!document.querySelector("#status .ok")`],
    ["set", "loading", 0.5], ["expect", "patient loading detunes the coil", `!document.querySelector("#status .ok")`],
    ["click", "auto"], ["expect", "the loaded coil can be re-matched", `!!document.querySelector("#status .ok")`],
  ] },
  // slow: left out of a plain run; `node tools/smoke.mjs kspace-sweep` runs it alone, `--full` runs every page and this
  { name: "kspace-sweep", path: "kspace/", slow: true, tagErrors: true, steps: PAGE_CASES.flatMap(sweepCase) },
];

// ---- a static file server for the repo ---------------------------------------------------------------------------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".md": "text/plain" };
function serve() {
  const server = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = normalize(join(ROOT, p));
    if (!file.startsWith(ROOT + sep) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

// ---- Chrome over the DevTools protocol ---------------------------------------------------------------------------
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const fixed = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  for (const f of fixed) if (existsSync(f)) return f;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    try { return execFileSync("which", [name], { encoding: "utf8" }).trim(); } catch { /* not this one */ }
  }
  throw new Error("Chrome not found; set CHROME_PATH");
}

async function launch() {
  const profile = mkdtempSync(join(tmpdir(), "smoke-chrome-"));
  const args = ["--headless=new", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb",
    // sets navigator.webdriver, so shared/clarity.js skips Microsoft Clarity and test runs are not recorded as visits
    "--enable-automation",
    // Chrome no longer falls back to software WebGL on its own (seen 2026-12-19); without this the Bloch 3D view never draws
    "--enable-unsafe-swiftshader", "about:blank"];
  if (process.env.CI) args.push("--no-sandbox");
  const proc = spawn(findChrome(), args, { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 80 && !existsSync(portFile); i++) await sleep(250);
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(250); } }
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });

  let id = 0;
  const pending = new Map(), listeners = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method) for (const l of listeners) l(m);
  };
  const send = (method, params = {}, timeout = 30000) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(new Error(`${method} timed out`)); }, timeout);
    pending.set(i, (m) => { clearTimeout(t); m.error ? rej(new Error(m.error.message)) : res(m.result); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const close = () => { ws.close(); proc.kill(); setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500); };
  return { send, on: (f) => listeners.push(f), close };
}

// ---- running one page --------------------------------------------------------------------------------------------
async function runPage(cdp, base, page, outDir) {
  const problems = [], warnings = [], speed = [], urls = new Map();
  let where = ""; // with page.tagErrors: the address open when an error arrives, so it can be opened by hand
  // Visitor analytics (Cloudflare's beacon, Microsoft Clarity) is not part of the page and is blocked or unreachable on test machines.
  const external = (url) => /^https?:\/\/([^/]*\.)?(cloudflareinsights\.com|clarity\.ms)\//.test(url ?? "");
  const record = (m) => {
    if (m.method === "Network.requestWillBeSent") {
      urls.set(m.params.requestId, m.params.request.url);
    } else if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails;
      problems.push(`JS error${where}: ${(d.exception?.description ?? d.text).split("\n")[0]}`);
    } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      problems.push(`console error${where}: ${m.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    } else if (m.method === "Network.responseReceived" && m.params.response.status >= 400 && !m.params.response.url.endsWith("favicon.ico") && !external(m.params.response.url)
      // The BrainWeb file is git-ignored until permission to redistribute it is granted, so pages probe for it and a 404 is expected.
      && !(m.params.response.status === 404 && m.params.response.url.includes("/data/brainweb/"))) {
      problems.push(`HTTP ${m.params.response.status}: ${m.params.response.url}`);
    } else if (m.method === "Network.loadingFailed" && !m.params.canceled && !external(urls.get(m.params.requestId))) {
      problems.push(`failed to load (${m.params.errorText}): ${urls.get(m.params.requestId) ?? m.params.requestId}`);
    }
  };
  let active = true;
  cdp.on((m) => active && record(m));

  const evaluate = async (expr) => {
    const r = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const load = async (query = "", url = `${base}/${page.path}${query}`) => {
    await cdp.send("Page.navigate", { url });
    // wait for the load event, then until the number of drawn plots stops changing
    for (let i = 0; i < 60 && (await evaluate("document.readyState")) !== "complete"; i++) await sleep(150);
    let last = -1;
    for (let i = 0; i < 30; i++) {
      await sleep(300);
      const n = await evaluate(COUNT_PLOTS);
      if (n === last && n > 0) break;
      last = n;
    }
    await sleep(300);
  };
  const shoot = async (metrics, file) => {
    await cdp.send("Emulation.setDeviceMetricsOverride", metrics);
    await load();
    const { cssContentSize: s } = await cdp.send("Page.getLayoutMetrics");
    const height = Math.min(Math.ceil(s.height), 6000);
    const r = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: metrics.width, height, scale: 1 } });
    writeFileSync(file, Buffer.from(r.data, "base64"));
  };

  // phone first, so the page is left at desktop size for the steps
  await shoot(PHONE, join(outDir, "phone", `${page.name}.png`));
  if (await evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth + 1")) {
    warnings.push("scrolls sideways at phone width");
  }
  await shoot(DESKTOP, join(outDir, "desktop", `${page.name}.png`));
  const plots = await evaluate(COUNT_PLOTS);
  if (page.plots !== false && plots === 0) problems.push("no plots or images drew");
  const alert = await evaluate(VISIBLE_ALERTS);
  if (alert) problems.push(`alert on load: ${alert.slice(0, 200)}`);

  let noGl = null;
  for (const [kind, a, b] of page.steps) {
    try {
      if (kind === "wait") await sleep(a);
      else if (kind === "url") { if (page.tagErrors) where = ` (with ${a} open)`; await load(a); }
      else if (kind === "nowebgl") {
        ({ identifier: noGl } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
          const get = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
            return /webgl/i.test(type) ? null : get.call(this, type, ...rest); }; }` }));
        await load();
      }
      else if (kind === "open") await load("", await evaluate(a));
      else if (kind === "viewport") await cdp.send("Emulation.setDeviceMetricsOverride", { ...DESKTOP, width: a }); // resizes the window (K3)
      else if (kind === "click") await evaluate(`(() => { const e = document.getElementById(${JSON.stringify(a)});
        if (!e) throw new Error("no element #${a}"); e.click(); })()`);
      else if (kind === "set") await evaluate(`(() => { const e = document.getElementById(${JSON.stringify(a)});
        if (!e) throw new Error("no element #${a}"); e.value = ${JSON.stringify(String(b))};
        e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); })()`);
      else if (kind === "cycle") await evaluate(`(async () => { const e = document.getElementById(${JSON.stringify(a)});
        if (!e) throw new Error("no element #${a}"); const start = e.value;
        for (const v of [...[...e.options].map((o) => o.value), start]) {
          e.value = v; e.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 500));
        } })()`);
      else if (kind === "expect") {
        const v = await evaluate(b);
        if (v !== true) problems.push(`check failed: ${a}${typeof v === "string" ? ` (${v})` : ""}`);
      }
      else if (kind === "speed") {
        const v = await evaluate(b);
        const { line, problem } = judgeSpeed(a, v?.ok === true, String(v?.detail ?? v), STRICT_SPEED);
        speed.push(line);
        if (problem) problems.push(problem);
      }
      if (kind !== "wait" && kind !== "expect" && kind !== "speed") await sleep(250);
    } catch (err) {
      problems.push(`step ${kind} ${a ?? ""}: ${err.message.split("\n")[0]}`);
    }
  }
  if (noGl) await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: noGl });
  await sleep(400); // let late errors arrive
  active = false;
  return { name: page.name, plots, problems: [...new Set(problems)], warnings, speed };
}

// Plotly plots that have drawn, plus 2D canvases (the phantom) that are not blank.
const COUNT_PLOTS = `(() => {
  const plotly = document.querySelectorAll(".js-plotly-plot .main-svg").length ? document.querySelectorAll(".js-plotly-plot").length : 0;
  let canvases = 0;
  for (const c of document.querySelectorAll("canvas")) {
    if (c.closest(".js-plotly-plot") || !c.width || !c.height) continue;
    const ctx = c.getContext("2d"); if (!ctx) continue;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4 * 97) if (d[i] || d[i + 1] || d[i + 2]) { canvases++; break; }
  }
  return plotly + canvases;
})()`;

// ---- comparing against the baseline (done inside Chrome, so no image library is needed) ---------------------------
// threshold: the per-channel difference above which a pixel counts as changed (0: any difference at all).
async function compare(cdp, current, baseline, diffFile, threshold = DIFF_THRESHOLD) {
  const url = (f) => "data:image/png;base64," + readFileSync(f).toString("base64");
  const r = await cdp.send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => {
    const load = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
    const [a, b] = await Promise.all([load(${JSON.stringify(url(baseline))}), load(${JSON.stringify(url(current))})]);
    const w = Math.max(a.width, b.width), h = Math.max(a.height, b.height);
    const px = (img) => { const c = document.createElement("canvas"); c.width = w; c.height = h;
      const x = c.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h); };
    const A = px(a), B = px(b), out = new ImageData(w, h);
    let changed = 0;
    for (let i = 0; i < A.data.length; i += 4) {
      const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
      const g = (B.data[i] + B.data[i + 1] + B.data[i + 2]) / 12; // the current page, dimmed
      if (d > ${threshold}) { changed++; out.data.set([255, 40, 40, 255], i); } else out.data.set([g, g, g, 255], i);
    }
    const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").putImageData(out, 0, 0);
    return { pct: (100 * changed) / (w * h), changed, was: [a.width, a.height], now: [b.width, b.height],
      resized: a.width !== b.width || a.height !== b.height, png: changed ? c.toDataURL() : null };
  })()` }, 120000);
  const v = r.result.value;
  if (v.png) writeFileSync(diffFile, Buffer.from(v.png.split(",")[1], "base64"));
  return v;
}

// ---- approved pictures (docs/superpowers/plans/2026-12-27-kspace-pictures.md) -------------------------------------
// The states of tools/pictures.js, photographed (whole page) and compared with tools/reference/kspace/, which holds
// only pictures the owner has looked at and approved. `--sheet` runs this for the k-space explorer and writes one HTML
// sheet; `--approve=<run>` (only on the owner's word) saves as the reference the pictures of the run the owner looked
// at (the name of its folder in qc-out/), and only if this run's pictures are the same files, byte for byte.
// A picture is "changed" if any pixel differs at all from its reference.
const REFERENCE = join(ROOT, "tools", "reference", "kspace");
const ON_CI = /^(1|true)$/i.test(process.env.CI ?? ""); // GitHub sets CI=true

// Photographs every picture into dir. Returns [{ ...picture, file, problem }]: problem is null when the picture was taken.
async function takePictures(cdp, base, pictures, dir) {
  mkdirSync(dir, { recursive: true });
  let errors = [];
  let active = true;
  cdp.on((m) => {
    if (!active) return;
    if (m.method === "Runtime.exceptionThrown") { const d = m.params.exceptionDetails; errors.push(`JS error: ${(d.exception?.description ?? d.text).split("\n")[0]}`); }
    else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(`console error: ${m.params.args.map((a) => a.value ?? a.description).join(" ")}`);
  });
  const evaluate = async (expr) => {
    const r = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const capture = async (width) => {
    const { cssContentSize: s } = await cdp.send("Page.getLayoutMetrics");
    const r = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height: Math.min(Math.ceil(s.height), 6000), scale: 1 } });
    return r.data;
  };
  const out = [];
  for (const p of pictures) {
    const width = p.width ?? DESKTOP.width, file = join(dir, `${p.id}.png`);
    let problem = null;
    errors = [];
    try {
      // a fresh load at this width and the normal text size, so nothing is left over from the picture before
      await cdp.send("Emulation.setDeviceMetricsOverride", { ...DESKTOP, width });
      await evaluate("(() => { try { localStorage.clear(); } catch {} })()"); // a text size chosen by an earlier page or picture
      await cdp.send("Page.navigate", { url: `${base}/kspace/${p.address}` });
      for (let i = 0; i < 60 && (await evaluate("document.readyState")) !== "complete"; i++) await sleep(150);
      let last = -1;
      for (let i = 0; i < 30; i++) { await sleep(300); const n = await evaluate(COUNT_PLOTS); if (n === last && n > 0) break; last = n; }
      // Colin27 loads after the page has drawn, and when it arrives the page starts the scan again: wait for it before the steps
      if (!(await evaluate(ANATOMY_READY(p.address)))) throw new Error("the Colin27 anatomy did not load");
      for (const [kind, a, b] of p.steps) {
        if (kind === "click") await evaluate(`(() => { const e = document.getElementById(${JSON.stringify(a)}); if (!e) throw new Error("no element #${a}"); if (e.hidden) throw new Error("#${a} is hidden"); e.click(); })()`);
        else if (kind === "set") await evaluate(`(() => { const e = document.getElementById(${JSON.stringify(a)}); if (!e) throw new Error("no element #${a}");
          e.value = ${JSON.stringify(String(b))}; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); })()`);
        else if (kind === "do") await evaluate(`(() => { ${a}; })()`);
        else throw new Error(`unknown step kind ${kind}`);
        await sleep(250);
      }
      if ((await evaluate(`document.getElementById("phantomSrc")?.value ?? ""`)) === "brainweb") problem = "BrainWeb is showing: not photographed";
      else {
        // taken only when two captures 300 ms apart are identical (Colin27 and the strip's small k-spaces arrive late)
        let shot = await capture(width), settled = false;
        for (let i = 0; i < 20 && !settled; i++) { await sleep(300); const next = await capture(width); settled = next === shot; shot = next; }
        if (!settled) problem = "the page did not stop changing";
        else writeFileSync(file, Buffer.from(shot, "base64"));
      }
    } catch (err) { problem = `${err.message.split("\n")[0]}`; }
    if (!problem && errors.length) problem = [...new Set(errors)].join("; ");
    out.push({ ...p, file, problem });
  }
  await cdp.send("Emulation.setDeviceMetricsOverride", DESKTOP);
  active = false;
  return out;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const git = (...a) => { try { return execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim(); } catch { return ""; } };

// Takes the pictures, compares them with the reference (not on GitHub, whose fonts differ), writes the sheet, and
// returns a result in the shape of a page's. approve: the folder name in qc-out/ of the run the owner looked at, whose
// pictures are saved as the reference (null: compare only).
async function picturesRun(cdp, base, outDir, approve) {
  const dir = join(outDir, "pictures", "kspace"), problems = [], notes = [];
  const shots = await takePictures(cdp, base, KSPACE_PICTURES, dir);
  const refs = existsSync(REFERENCE) ? readdirSync(REFERENCE).filter((f) => f.endsWith(".png")) : [];
  const comparing = !ON_CI && !approve;
  if (ON_CI) notes.push("comparison with the reference skipped (CI is set: fonts differ on GitHub)");
  for (const s of shots) {
    s.verdict = s.problem ? `not taken: ${s.problem}` : "taken";
    if (s.problem) { problems.push(`picture ${s.id}: ${s.problem}`); continue; }
    if (!comparing) continue;
    const ref = join(REFERENCE, `${s.id}.png`);
    if (!existsSync(ref)) { s.verdict = "new, not approved"; problems.push(`picture ${s.id}: new, not approved`); continue; }
    if (readFileSync(s.file).equals(readFileSync(ref))) { s.verdict = "same"; continue; }
    let d;
    try { d = await compare(cdp, s.file, ref, join(dir, `${s.id}.diff.png`), 0); }
    catch (err) { s.verdict = "could not be compared with its reference"; s.problem = `${s.verdict}: ${err.message.split("\n")[0]}`; problems.push(`picture ${s.id}: ${s.problem}`); continue; }
    if (d.resized) s.verdict = `changed (size ${d.now.join("×")}, was ${d.was.join("×")})`;
    else if (d.changed > 0) s.verdict = `changed (${d.changed} pixel${d.changed > 1 ? "s" : ""})`;
    else { s.verdict = "same"; continue; }
    s.changed = true; s.hasDiff = !!d.png;
    cpSync(ref, join(dir, `${s.id}.reference.png`));
    s.approved = git("log", "-1", "--format=%h of %ad", "--date=short", "--", ref);
    problems.push(`picture ${s.id}: ${s.verdict}`);
  }
  const left = comparing ? refs.filter((f) => !shots.some((s) => `${s.id}.png` === f)) : [];
  for (const f of left) problems.push(`reference ${f}: left over (no state of that name)`);

  const head = git("rev-parse", "--short", "HEAD"), dirty = git("status", "--porcelain", "--untracked-files=no") !== "";
  const block = (s) => `<section><h2>${esc(s.title)} <small>${esc(s.id)}: ${esc(s.verdict)}</small></h2>
<p><a href="http://localhost:8000/kspace/${esc(s.address)}">kspace/${esc(s.address)}</a>${s.width ? `, window ${s.width} px wide` : ""}</p>
<p class="look">Look at: ${esc(s.look)}</p>
${s.problem ? "" : s.changed ? `<div class="three"><figure><a href="pictures/kspace/${s.id}.reference.png"><img src="pictures/kspace/${s.id}.reference.png"></a><figcaption>reference${s.approved ? ` (commit ${esc(s.approved)})` : ""}</figcaption></figure>
<figure><a href="pictures/kspace/${s.id}.png"><img src="pictures/kspace/${s.id}.png"></a><figcaption>new</figcaption></figure>
${s.hasDiff ? `<figure><a href="pictures/kspace/${s.id}.diff.png"><img src="pictures/kspace/${s.id}.diff.png"></a><figcaption>difference (red: changed pixels)</figcaption></figure>` : ""}</div>`
    : `<img src="pictures/kspace/${s.id}.png">`}</section>`;
  const order = [...shots.filter((s) => s.changed || s.problem || s.verdict.startsWith("new")), ...shots.filter((s) => !(s.changed || s.problem || s.verdict.startsWith("new")))];
  const sheet = join(outDir, "sheet-kspace.html");
  writeFileSync(sheet, `<!doctype html><meta charset="utf-8"><title>K-space explorer pictures</title>
<style>body { font: 15px/1.4 system-ui, sans-serif; margin: 24px; background: #f4f4f4; } section { background: #fff; padding: 12px 16px; margin: 0 0 28px; border: 1px solid #ccc; }
h2 { margin: 0 0 4px; font-size: 19px; } h2 small { font-weight: normal; color: #555; } p { margin: 2px 0; } .look { font-weight: 600; margin-bottom: 10px; }
img { max-width: 100%; border: 1px solid #999; display: block; } .three { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; } figure { margin: 0; } li.bad { color: #b00020; }</style>
<h1>K-space explorer pictures</h1>
<p>Taken ${esc(new Date().toString().slice(0, 24))} from commit ${esc(head)}${dirty ? " with uncommitted changes" : ""}. ${shots.length} pictures.${notes.length ? ` ${esc(notes.join("; "))}.` : ""}</p>
<ul>${problems.map((p) => `<li class="bad">${esc(p)}</li>`).join("") || (comparing ? "<li>Every picture is the same as its reference.</li>" : "<li>Every picture was taken.</li>")}</ul>
${order.map(block).join("\n")}\n`);

  if (approve) {
    // The reference becomes the pictures of the run the owner looked at, and only if the page still gives exactly those
    // pictures now: otherwise something changed since (or a picture was caught in a passing state) and there is a new
    // sheet to look at.
    const seen = join(OUT_ROOT, approve, "pictures", "kspace");
    const differ = shots.filter((s) => !s.problem && !(existsSync(join(seen, `${s.id}.png`)) && readFileSync(join(seen, `${s.id}.png`)).equals(readFileSync(s.file))));
    if (!existsSync(join(OUT_ROOT, approve, "sheet-kspace.html"))) problems.push(`NOT approved: qc-out/${approve} has no sheet`);
    else if (problems.length) problems.push("NOT approved: a picture was not taken");
    else if (differ.length) problems.push(`NOT approved: ${differ.length} picture${differ.length > 1 ? "s are" : " is"} not the same as on the sheet of qc-out/${approve} (${differ.map((s) => s.id).join(", ")}): look at the new sheet`);
    else {
      mkdirSync(REFERENCE, { recursive: true });
      for (const f of refs) if (!shots.some((s) => `${s.id}.png` === f)) { rmSync(join(REFERENCE, f)); notes.push(`removed left-over reference ${f}`); }
      for (const s of shots) cpSync(join(seen, `${s.id}.png`), join(REFERENCE, `${s.id}.png`));
      notes.push(`${shots.length} pictures of qc-out/${approve} saved as the reference in tools/reference/kspace`);
    }
  }
  return { name: "kspace-pictures", plots: shots.filter((s) => !s.problem).length, problems, warnings: notes, speed: [], diffs: {}, sheet };
}

// ---- main --------------------------------------------------------------------------------------------------------
const args = process.argv.slice(2);
const saveBaseline = args.includes("--baseline");
const STRICT_SPEED = speedCounts();
const only = args.filter((a) => !a.startsWith("--"));
// pages marked slow (the k-space sweep) run only when named or with --full
// --sheet: only the k-space explorer's pictures (no page checks); --full: every page, the sweep, then the pictures;
// --approve=<run> (with --sheet, on the owner's word only): save as the reference the pictures of the run the owner
// looked at; <run> is the name of its folder in qc-out/, for example 2026-12-27-19-10-08
const sheetOnly = args.includes("--sheet"), approveArg = args.find((a) => a === "--approve" || a.startsWith("--approve="));
const approve = approveArg ? approveArg.slice("--approve=".length) : null;
if (sheetOnly && only.some((n) => n !== "kspace")) { console.error("--sheet: pictures exist only for kspace"); process.exit(2); }
if (approveArg && !sheetOnly) { console.error("--approve goes with --sheet"); process.exit(2); }
if (approveArg && !/^[\w-]+$/.test(approve)) { console.error("--approve needs the run the owner looked at: --approve=<name of its folder in qc-out/>"); process.exit(2); }
if (sheetOnly && saveBaseline) { console.error("--sheet does not go with --baseline (it takes no page screenshots)"); process.exit(2); }
const pages = sheetOnly ? [] : only.length ? PAGES.filter((p) => only.includes(p.name)) : PAGES.filter((p) => !p.slow || args.includes("--full"));
if (!sheetOnly && only.length && pages.length !== only.length) {
  console.error(`unknown page; choose from: ${PAGES.map((p) => p.name).join(", ")}`);
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
const outDir = join(OUT_ROOT, stamp);
for (const d of ["desktop", "phone", "diff"]) mkdirSync(join(outDir, d), { recursive: true });

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const cdp = await launch();
await cdp.send("Runtime.enable"); await cdp.send("Page.enable"); await cdp.send("Network.enable");
await cdp.send("Network.setBlockedURLs", { urls: ["*://*.cloudflareinsights.com/*", "*://*.clarity.ms/*"] });
await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });

const results = [];
try {
  for (const page of pages) {
    process.stdout.write(`${page.name.padEnd(9)} `);
    let r;
    try { r = await runPage(cdp, base, page, outDir); }
    catch (err) { r = { name: page.name, plots: 0, problems: [`page run failed: ${err.message}`], warnings: [], speed: [] }; }
    r.diffs = {};
    if (existsSync(BASELINE) && !saveBaseline) {
      for (const view of ["desktop", "phone"]) {
        const b = join(BASELINE, view, `${page.name}.png`), c = join(outDir, view, `${page.name}.png`);
        if (existsSync(b) && existsSync(c)) r.diffs[view] = await compare(cdp, c, b, join(outDir, "diff", `${view}-${page.name}.png`));
      }
    }
    const diff = Object.entries(r.diffs).map(([v, d]) => `${v} ${d.pct.toFixed(1)}%${d.resized ? " (size changed)" : ""}`).join(", ");
    console.log(`${r.problems.length ? "FAIL" : "pass"}  plots ${String(r.plots).padStart(2)}${diff ? `  changed vs baseline: ${diff}` : ""}`);
    for (const p of r.problems) console.log(`          - ${p}`);
    for (const w of r.warnings) console.log(`          ~ ${w}`);
    for (const l of r.speed) console.log(`          ${STRICT_SPEED ? "speed" : "speed (information only)"}: ${l}`);
    results.push(r);
  }
  if (sheetOnly || args.includes("--full")) {
    process.stdout.write("kspace-pictures ");
    let r;
    try { r = await picturesRun(cdp, base, outDir, approve); }
    catch (err) { r = { name: "kspace-pictures", plots: 0, problems: [`picture run failed: ${err.message}`], warnings: [], speed: [], diffs: {} }; }
    console.log(`${r.problems.length ? "FAIL" : "pass"}  pictures ${r.plots}`);
    for (const p of r.problems) console.log(`          - ${p}`);
    for (const w of r.warnings) console.log(`          ~ ${w}`);
    if (r.sheet) console.log(`          sheet: ${r.sheet}`);
    results.push(r);
  }
} finally {
  cdp.close();
  server.close();
}

const failed = results.filter((r) => r.problems.length);
const lines = [`# Smoke test ${stamp}`, "", `${results.length - failed.length} of ${results.length} pages passed.`, "",
  "| Page | Result | Plots | Changed vs baseline | Notes |", "|---|---|---|---|---|",
  ...results.map((r) => `| ${r.name} | ${r.problems.length ? "FAIL" : "pass"} | ${r.plots} | ${
    Object.entries(r.diffs).map(([v, d]) => `${v} ${d.pct.toFixed(1)}%`).join(", ") || "—"} | ${
    [...r.problems, ...r.warnings.map((w) => `(warning) ${w}`)].join("; ").replace(/\|/g, "/") || ""} |`)];
const speedLines = results.flatMap((r) => r.speed.map((l) => `- ${r.name}: ${l}`));
if (speedLines.length) lines.push("", STRICT_SPEED ? "## Speed (limits count in this run: --speed)" : "## Speed (information only)", "", ...speedLines);
writeFileSync(join(outDir, "report.md"), lines.join("\n") + "\n");
writeFileSync(join(outDir, "report.json"), JSON.stringify(results, null, 2));

if (saveBaseline) {
  rmSync(BASELINE, { recursive: true, force: true });
  for (const v of ["desktop", "phone"]) cpSync(join(outDir, v), join(BASELINE, v), { recursive: true });
  writeFileSync(join(BASELINE, "from.txt"), `${stamp}\n`);
  console.log(`baseline saved from this run`);
}
console.log(`\n${results.length - failed.length}/${results.length} pages passed. Report and screenshots: ${outDir}`);
process.exit(failed.length ? 1 : 0);
