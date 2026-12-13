// Interactive figures for the k-space explainer: one k-space point as a wave, and a 3D k-space block filled line by line.
// DOM-only drawing on canvas, no libraries.
(() => {
  const BLUE = "#4D8DFF", INK = "#1c2430", GRID = "#C9D1DC";

  // ---------- shared 3D helpers: orthographic projection with yaw/pitch, drag to rotate ----------
  function makeView(canvas, yaw, pitch, onChange) {
    const v = { yaw, pitch };
    let drag = null;
    canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, yaw: v.yaw, pitch: v.pitch }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      v.yaw = drag.yaw + (e.clientX - drag.x) * 0.01;
      v.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, drag.pitch + (e.clientY - drag.y) * 0.01));
      onChange();
    });
    const end = () => { drag = null; };
    canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
    return v;
  }
  function project(p, v, scale, cx, cy) {
    // p = [x, y, z] with z up; rotate about z by yaw, then tilt by pitch
    const cyw = Math.cos(v.yaw), syw = Math.sin(v.yaw);
    const x1 = p[0] * cyw - p[1] * syw, y1 = p[0] * syw + p[1] * cyw, z1 = p[2];
    const cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp;   // y2: screen up component from depth-tilt
    return { sx: cx + x1 * scale, sy: cy - (y2 * 0 + z2) * scale, depth: y2 };
  }
  function fitCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || canvas.width, h = Math.round(w * canvas.height / canvas.width);
    if (canvas._w !== w) { canvas._w = w; canvas._h = h; canvas.width = w * dpr; canvas.height = h * dpr; canvas.style.height = h + "px"; }
    const ctx = canvas.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: canvas._w, h: canvas._h };
  }

  // ---------- widget 1: k-space point -> wave surface ----------
  const kpick = document.getElementById("kpick"), wave = document.getElementById("wave");
  const kxIn = document.getElementById("kx"), kyIn = document.getElementById("ky");
  const KMAX = 8, M = 64;   // M x M surface grid
  const wv = makeView(wave, 0, 0.85, () => { drawWave(); drawPick(); });
  function drawPick() {
    // The k-space panel turns with the 3D view's rotation (yaw), so its directions keep matching the wave.
    const ctx = kpick.getContext("2d"), W = kpick.width, H = kpick.height, s = W / (2 * KMAX + 2);
    const cr = Math.cos(wv.yaw), sr = Math.sin(wv.yaw);
    const at = (kx, ky) => [W / 2 + (kx * cr - ky * sr) * s, H / 2 - (kx * sr + ky * cr) * s];
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = GRID; ctx.lineWidth = 1;
    const ax = [at(-KMAX - 3, 0), at(KMAX + 3, 0), at(0, -KMAX - 3), at(0, KMAX + 3)];
    ctx.beginPath(); ctx.moveTo(...ax[0]); ctx.lineTo(...ax[1]); ctx.moveTo(...ax[2]); ctx.lineTo(...ax[3]); ctx.stroke();
    ctx.fillStyle = "#d5dbe3";
    for (let i = -KMAX; i <= KMAX; i++) for (let j = -KMAX; j <= KMAX; j++) { const [x, y] = at(i, j); ctx.beginPath(); ctx.arc(x, y, 1, 0, 7); ctx.fill(); }
    const kx = +kxIn.value, ky = +kyIn.value;
    for (const sg of [1, -1]) {
      const [x, y] = at(sg * kx, sg * ky);
      ctx.beginPath(); ctx.arc(x, y, 5, 0, 7);
      ctx.fillStyle = BLUE; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 0.8; ctx.stroke();
    }
    ctx.fillStyle = "#5a6675"; ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const lx = at(KMAX + 0.2, 0), ly = at(0, KMAX + 0.2);
    ctx.fillText("kx", lx[0], lx[1] - 7); ctx.fillText("ky", ly[0] + 9, ly[1]);
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
    const deg = Math.round(wv.yaw * 180 / Math.PI), note = document.getElementById("rotNote");
    if (Math.abs(deg) >= 2) {
      note.hidden = false;
      note.textContent = `You turned the 3D view by ${Math.abs(deg)}°, so this k-space panel is turned ${deg > 0 ? "counterclockwise" : "clockwise"} by the same amount to stay matched to the wave. Press View from above or Tilted view to line it up with kx and ky again.`;
    } else note.hidden = true;
  }
  kpick.addEventListener("pointerdown", (e) => {
    const r = kpick.getBoundingClientRect(), s = r.width / (2 * KMAX + 2);
    const X = (e.clientX - r.left - r.width / 2) / s, Y = -(e.clientY - r.top - r.height / 2) / s;
    const cr = Math.cos(wv.yaw), sr = Math.sin(wv.yaw);   // undo the panel's rotation
    kxIn.value = Math.round(X * cr + Y * sr);
    kyIn.value = Math.round(-X * sr + Y * cr);
    update();
  });
  function drawWave() {
    const { ctx, w, h } = fitCanvas(wave);
    ctx.clearRect(0, 0, w, h);
    const kx = +kxIn.value, ky = +kyIn.value, amp = 0.16, scale = Math.min(w, h) * 0.62, cx = w / 2, cy = h / 2 + 10;
    const P = [];
    for (let j = 0; j <= M; j++) { const row = []; for (let i = 0; i <= M; i++) {
      const x = i / M - 0.5, y = j / M - 0.5, val = Math.cos(2 * Math.PI * (kx * x + ky * y));
      row.push({ p: project([x, y, amp * val], wv, scale, cx, cy), val }); } P.push(row); }
    const quads = [];
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      const a = P[j][i], b = P[j][i + 1], c = P[j + 1][i + 1], d = P[j + 1][i];
      quads.push({ pts: [a, b, c, d], depth: (a.p.depth + b.p.depth + c.p.depth + d.p.depth) / 4, val: (a.val + b.val + c.val + d.val) / 4 });
    }
    quads.sort((q1, q2) => q2.depth - q1.depth);
    ctx.fillStyle = "#5a6675"; ctx.font = "13px system-ui, sans-serif"; ctx.fillText("Image side: height = brightness", 8, 18);
    for (const q of quads) {
      const g = Math.round(40 + 190 * (q.val + 1) / 2);
      ctx.fillStyle = `rgb(${g},${g},${g})`;
      ctx.beginPath(); q.pts.forEach((pt, k) => k ? ctx.lineTo(pt.p.sx, pt.p.sy) : ctx.moveTo(pt.p.sx, pt.p.sy)); ctx.closePath();
      ctx.fill(); ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.6; ctx.stroke();
    }
    // axis labels along the base edges
    const lab = (txt, p3) => { const q = project(p3, wv, scale, cx, cy); ctx.fillStyle = "#5a6675"; ctx.font = "13px system-ui, sans-serif"; ctx.fillText(txt, q.sx, q.sy); };
  }
  function update() {
    drawPick(); drawWave();
    const kx = +kxIn.value, ky = +kyIn.value, k = Math.hypot(kx, ky);
    document.getElementById("waveReadout").textContent = k === 0
      ? "kx = 0, ky = 0: the very center. No stripes at all: this point sets the overall brightness of the whole image."
      : `kx = ${kx}, ky = ${ky}: ${k.toFixed(1)} cycles across the field of view. With a 250 mm field of view, the stripes repeat every ${(250 / k).toFixed(0)} mm.`;
  }
  kxIn.addEventListener("input", update); kyIn.addEventListener("input", update);
  document.getElementById("viewTop").onclick = () => { wv.yaw = 0; wv.pitch = Math.PI / 2; drawWave(); drawPick(); };
  document.getElementById("viewSide").onclick = () => { wv.yaw = 0; wv.pitch = 0.85; drawWave(); drawPick(); };

  // ---------- widget 2: 3D k-space block filled line by line ----------
  const cube = document.getElementById("cube"), Nn = 8, half = (Nn - 1) / 2;
  const cv = makeView(cube, -0.7, 0.45, drawCube);
  let line = -1, timer = null;
  const order = []; for (let kz = 0; kz < Nn; kz++) for (let ky = 0; ky < Nn; ky++) order.push([ky, kz]);
  function drawCube() {
    const { ctx, w, h } = fitCanvas(cube);
    ctx.clearRect(0, 0, w, h);
    const scale = Math.min(w, h) * 0.068, cx = w / 2, cy = h / 2;
    const showFilled = document.getElementById("showFilled").checked;
    const items = [];
    const P = (i, j, k) => project([i - half, j - half, k - half], cv, scale, cx, cy);
    // block outline
    const corners = [[-.6,-.6,-.6],[Nn-.4,-.6,-.6],[Nn-.4,Nn-.4,-.6],[-.6,Nn-.4,-.6],[-.6,-.6,Nn-.4],[Nn-.4,-.6,Nn-.4],[Nn-.4,Nn-.4,Nn-.4],[-.6,Nn-.4,Nn-.4]].map(c => P(...c));
    const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
    ctx.strokeStyle = GRID; ctx.lineWidth = 1;
    for (const [a, b] of edges) { ctx.beginPath(); ctx.moveTo(corners[a].sx, corners[a].sy); ctx.lineTo(corners[b].sx, corners[b].sy); ctx.stroke(); }
    for (let n = 0; n < order.length; n++) {
      const [ky, kz] = order[n];
      const state = n === line ? "now" : (n < line && showFilled ? "done" : "todo");
      for (let kx = 0; kx < Nn; kx++) items.push({ p: P(kx, ky, kz), state });
      if (state !== "todo") items.push({ seg: [P(-.3, ky, kz), P(Nn - .7, ky, kz)], state, depth: P(half, ky, kz).depth });
    }
    for (const it of items) if (!it.seg) it.depth = it.p.depth;
    items.sort((a, b) => b.depth - a.depth);
    for (const it of items) {
      if (it.seg) {
        ctx.strokeStyle = it.state === "now" ? BLUE : "rgba(77,141,255,0.35)"; ctx.lineWidth = it.state === "now" ? 3 : 1.5;
        ctx.beginPath(); ctx.moveTo(it.seg[0].sx, it.seg[0].sy); ctx.lineTo(it.seg[1].sx, it.seg[1].sy); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(it.p.sx, it.p.sy, it.state === "now" ? 4 : 2.4, 0, 7);
        ctx.fillStyle = it.state === "now" ? BLUE : it.state === "done" ? "rgba(77,141,255,0.55)" : "#b8c2cf"; ctx.fill();
      }
    }
    const lab = (txt, p3) => { const q = project(p3, cv, scale, cx, cy); ctx.fillStyle = INK; ctx.font = "14px system-ui, sans-serif"; ctx.fillText(txt, q.sx, q.sy); };
    lab("kx (readout)", [-1.5, -half - 1.4, -half - 1.4]);
    lab("ky (phase)", [half + 1.2, -1, -half - 1.6]);
    lab("kz (partition)", [-half - 1.6, -half - 1.6, half + 0.6]);
    const done = Math.max(0, line + 1);
    document.getElementById("cubeReadout").textContent = line < 0
      ? `${Nn * Nn} lines to record (${Nn} ky lines × ${Nn} kz partitions). Press Play or Next TR.`
      : `TR ${done} of ${Nn * Nn}: recording the line at ky = ${order[line][0] - Nn / 2}, kz = ${order[line][1] - Nn / 2} (counted from the center). With TR 10 ms this grid would take ${(Nn * Nn * 10 / 1000).toFixed(2)} s; a 256 × 256 × 128 grid takes 256 × 128 × 10 ms ≈ 5.5 min.`;
  }
  const step = () => { line = (line + 1) % (Nn * Nn); drawCube(); if (line === Nn * Nn - 1) stop(); };
  const stop = () => { clearInterval(timer); timer = null; document.getElementById("play").textContent = "Play"; };
  document.getElementById("play").onclick = () => { if (timer) return stop(); if (line >= Nn * Nn - 1) line = -1; timer = setInterval(step, 140); document.getElementById("play").textContent = "Pause"; };
  document.getElementById("step").onclick = () => { stop(); step(); };
  document.getElementById("reset").onclick = () => { stop(); line = -1; drawCube(); };
  document.getElementById("showFilled").onchange = drawCube;
  window.addEventListener("resize", () => { drawWave(); drawCube(); });
  update(); drawCube();
})();
