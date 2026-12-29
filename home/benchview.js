/*
 * The small Bloch bench drawn on the home page's showcase and on the guided-sessions page: the magnetization vector
 * after one RF pulse, with its Mz and Mxy traces, flip angle, T1 and T2 sliders and tissue presets. The physics is in
 * home/bench.js; this file draws into the page's #fig / #sv and wires the controls (#fa, #t1, #t2, #ps, #play and the
 * #rt, #rz, #rxy readouts). mountBench() returns { setBench, play, draw } for the page to drive it.
 */
import { magnetization, windowMs, clampBench, niceStep } from "./bench.js";

export function mountBench() {
  const $ = (id) => document.getElementById(id);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const S = { flip: 90, t1: 780, t2: 90, t: 0 };
  const svg = $("sv"), fig = $("fig");
  const win = () => windowMs(S.t1, S.t2);
  const mag = (t) => magnetization(t, S);

  function draw() {
    const W = fig.clientWidth, H = fig.clientHeight;
    if (!W || !H) return;
    const narrow = W < 520, Tw = win();
    const bw = narrow ? W : W * 0.48, bh = narrow ? H * 0.5 : H;
    const R = Math.min(bw * 0.36, bh * 0.34), cx = bw * 0.48, cy = bh * 0.56;
    const P = (x, y, z) => [cx + R * (0.92 * x - 0.5 * y), cy + R * (0.22 * x + 0.32 * y - 0.95 * z)];
    const f = (n) => n.toFixed(1);
    const ln = (a, b, c, w, d) => `<line x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}" stroke="${c}" stroke-width="${w}"${d ? ` stroke-dasharray="${d}"` : ""}/>`;
    let o = `<defs><marker id="ah" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--signal)"/></marker></defs>`;
    let ring = "";
    for (let i = 0; i <= 48; i++) { const p = P(Math.cos(i / 48 * 2 * Math.PI), Math.sin(i / 48 * 2 * Math.PI), 0); ring += (i ? "L" : "M") + f(p[0]) + " " + f(p[1]); }
    o += `<path d="${ring}" fill="rgba(77,141,255,.07)" stroke="var(--line)"/>`;
    const O = P(0, 0, 0);
    o += ln(P(-1.15, 0, 0), P(1.15, 0, 0), "var(--line)", 1.5) + ln(P(0, -1.15, 0), P(0, 1.15, 0), "var(--line)", 1.5) + ln(O, P(0, 0, 1.25), "var(--cool)", 2);
    const lx = P(1.25, 0, 0), ly = P(0, 1.3, 0), lz = P(0, 0, 1.32);
    o += `<text x="${f(lx[0])}" y="${f(lx[1] + 5)}">x</text><text x="${f(ly[0] - 14)}" y="${f(ly[1] + 8)}">y</text><text x="${f(lz[0] + 8)}" y="${f(lz[1] + 4)}" style="fill:var(--cool)">B0, z</text>`;
    const ph = (t) => 2 * Math.PI * 6 * t / Tw; // six turns across the window: precession slowed so it can be followed
    const tip = (t) => { const m = mag(t); return P(m.xy * Math.cos(ph(t)), m.xy * Math.sin(ph(t)), m.z); };
    if (S.t > 0) {
      let tr = "";
      for (let i = 0; i <= 90; i++) { const p = tip(S.t * i / 90); tr += (i ? "L" : "M") + f(p[0]) + " " + f(p[1]); }
      o += `<path d="${tr}" fill="none" stroke="var(--signal)" stroke-width="1.5" opacity=".45"/>`;
    }
    const m = mag(S.t), T = tip(S.t), F = P(m.xy * Math.cos(ph(S.t)), m.xy * Math.sin(ph(S.t)), 0);
    o += ln(F, T, "var(--muted)", 1, "3 4") + ln(O, F, "var(--signal)", 1.5, "4 3");
    o += `<line x1="${f(O[0])}" y1="${f(O[1])}" x2="${f(T[0])}" y2="${f(T[1])}" stroke="var(--signal)" stroke-width="4" stroke-linecap="round" marker-end="url(#ah)"/>`;
    o += `<text x="${f(T[0] + 10)}" y="${f(T[1] - 8)}" style="fill:var(--signal);font-weight:600">M</text>`;
    // the two traces
    const gx = narrow ? 44 : bw + 44, gw = (narrow ? W : W - bw) - 64, top = narrow ? bh + 8 : 24, gh = (H - top - 36) / 2 - 18;
    const plot = (y0, key, col, label, lo) => {
      const X = (t) => gx + gw * t / Tw, Y = (v) => y0 + gh * (1 - (v - lo) / (1 - lo));
      let s = ln([gx, y0], [gx, y0 + gh], "var(--line)", 1) + ln([gx, Y(0)], [gx + gw, Y(0)], "var(--line)", 1);
      if (lo < 0) s += `<text x="${gx - 8}" y="${f(Y(0) + 5)}" text-anchor="end">0</text>`;
      s += `<text x="${gx - 8}" y="${f(Y(1) + 5)}" text-anchor="end">1</text><text x="${gx + 6}" y="${f(y0 + 14)}" style="fill:${col};font-weight:600">${label}</text>`;
      let full = "", now = "";
      for (let i = 0; i <= 120; i++) {
        const t = Tw * i / 120, p = `${f(X(t))} ${f(Y(mag(t)[key]))}`;
        full += (i ? "L" : "M") + p;
        if (t <= S.t) now += (now ? "L" : "M") + p;
      }
      s += `<path d="${full}" fill="none" stroke="${col}" stroke-width="1.5" opacity=".3"/>`;
      if (now) s += `<path d="${now}" fill="none" stroke="${col}" stroke-width="3"/>`;
      return s + `<circle cx="${f(X(S.t))}" cy="${f(Y(mag(S.t)[key]))}" r="5" fill="${col}"/>`;
    };
    o += plot(top, "z", "var(--teal)", "Mz, T1 recovery", -1);
    o += plot(top + gh + 30, "xy", "var(--signal)", "Mxy, T2 decay", 0);
    const st = niceStep(Tw), yb = top + 2 * gh + 34;
    for (let t = 0; t <= Tw + 1; t += st) {
      if (narrow && (t / st) % 2) continue;
      o += `<text x="${f(gx + gw * t / Tw)}" y="${f(yb + 14)}" text-anchor="middle">${t >= 1000 ? t / 1000 + " s" : t}</text>`;
    }
    svg.innerHTML = o;
    $("rt").textContent = Math.round(S.t) + " ms";
    $("rz").textContent = m.z.toFixed(2);
    $("rxy").textContent = m.xy.toFixed(2);
  }
  const figObserver = new ResizeObserver(draw);
  figObserver.observe(fig);

  let raf = 0;
  function play() {
    cancelAnimationFrame(raf);
    if (reduced) { S.t = win() * 0.35; draw(); return; }
    const t0 = performance.now(), dur = 5500, Tw = win();
    const step = (now) => { const k = Math.min((now - t0) / dur, 1); S.t = Tw * k; draw(); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  }
  function syncControls() {
    $("fa").value = S.flip; $("t1").value = S.t1; $("t2").value = S.t2;
    $("fao").textContent = S.flip + "°"; $("t1o").textContent = S.t1 + " ms"; $("t2o").textContent = S.t2 + " ms";
  }
  function setBench(p) {
    Object.assign(S, clampBench(p, S));
    S.t = Math.min(S.t, win());
    syncControls(); draw();
  }
  for (const [id, key] of [["fa", "flip"], ["t1", "t1"], ["t2", "t2"]]) {
    $(id).addEventListener("input", (e) => { setBench({ [key]: e.target.value }); $("ps").value = ""; });
  }
  $("ps").addEventListener("change", (e) => {
    if (!e.target.value) return;
    const [t1, t2] = e.target.value.split(",");
    setBench({ t1, t2 }); play();
  });
  $("play").addEventListener("click", play);
  syncControls(); S.t = win() * 0.08; draw();
  return { setBench, play, draw };
}
