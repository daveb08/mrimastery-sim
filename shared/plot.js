// Shared Plotly dark-theme helpers.
export const COLORS = { gold: "#FFD700", blue: "#6699FF", green: "#66DD66", red: "#FF4444", orange: "#FFAA44" };

export const axisStyle = (extra = {}) => ({
  gridcolor: "rgba(170,170,170,0.15)", zerolinecolor: "rgba(170,170,170,0.3)",
  linecolor: "#555", mirror: true, ...extra,
});

export function layout(extra = {}) {
  return {
    paper_bgcolor: "#242424", plot_bgcolor: "#1a1a1a", font: { color: "#ccc", size: 11 },
    margin: { l: 56, r: 14, t: 36, b: 44 },
    legend: { x: 0.99, xanchor: "right", y: 0.99, bgcolor: "rgba(26,26,26,0.85)", font: { size: 10 } },
    uirevision: "keep", // keep the user's zoom/pan across slider updates
    ...extra,
  };
}

// Scroll-wheel zoom starts off so the wheel scrolls the page; clicking a plot turns it on until the pointer leaves.
// No box or lasso select: nothing on the site uses a selection, and the selection outline stays on the plot until a
// double-click, which reads as a box that cannot be removed.
export const config = { responsive: true, displaylogo: false, scrollZoom: false, modeBarButtonsToRemove: ["select2d", "lasso2d"] };

// The page text scale set by shared/text-size.js (1, 1.15 or 1.3).
export function textScale() {
  if (typeof document === "undefined") return 1;
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1;
}

// Copy of a Plotly layout or trace list with every font size multiplied by s. Data arrays are shared, not copied.
const FONT_KEYS = new Set(["font", "textfont", "tickfont", "titlefont", "insidetextfont", "outsidetextfont"]);
export function scaleFonts(obj, s) {
  if (s === 1 || obj === null || typeof obj !== "object" || ArrayBuffer.isView(obj)) return obj;
  if (Array.isArray(obj)) return obj.length && obj[0] !== null && typeof obj[0] === "object" ? obj.map((v) => scaleFonts(v, s)) : obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (FONT_KEYS.has(k) && v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = { ...v };
      if (typeof v.size === "number") out[k].size = v.size * s;
      else if (Array.isArray(v.size)) out[k].size = v.size.map((x) => x * s);
    } else out[k] = scaleFonts(v, s);
  }
  return out;
}

// 3D plots need WebGL. Some browsers have it switched off (no graphics acceleration, school or work policy, a crashed
// GPU process); Plotly then prints its own banner at the top of the page and draws nothing.
const GL_TYPES = new Set(["scatter3d", "surface", "mesh3d", "cone", "streamtube", "isosurface", "volume"]);
let webgl;
export function hasWebGL() {
  if (webgl === undefined) {
    try {
      const c = document.createElement("canvas");
      webgl = !!(c.getContext("webgl2") || c.getContext("webgl") || c.getContext("experimental-webgl"));
    } catch { webgl = false; }
  }
  return webgl;
}
export const NO_WEBGL_TEXT = "This 3D view needs WebGL, which this browser has turned off. Turn on graphics acceleration "
  + "in the browser's settings (or restart the browser), then reload. The rest of the page still works.";

// Draw with fonts at the current text size, and remember the call so a text-size change can redraw it.
const lastDraw = new Map();
export function draw(id, traces, lay, cfg = config) {
  lastDraw.set(id, [traces, lay, cfg]);
  const el = document.getElementById(id);
  if (traces.some((t) => GL_TYPES.has(t.type)) && !hasWebGL()) {
    el.classList.add("no-webgl");
    el.textContent = NO_WEBGL_TEXT;
    return Promise.resolve(el);
  }
  const s = textScale();
  const result = Plotly.react(el, scaleFonts(traces, s), withLiveCameras(el, scaleFonts(lay, s)), { ...cfg, scrollZoom: el.classList.contains("plot-active") });
  wireScrollZoom(el);
  wireCameraSave(el);
  return result;
}

// Plotly's 3D scene saves a rotated or zoomed camera into the layout object it was created with. draw() hands Plotly a
// new layout object on every redraw, so those saves land in an object nothing reads, and Plotly's next own redraw (a
// modebar tool change, say) snaps the view back to the camera in the current layout. So after each 3D interaction
// (Plotly emits plotly_relayout at the end of a drag or wheel zoom), save the camera into the current layout too.
function wireCameraSave(el) {
  if (el.dataset.cameraWired || !el.on) return;
  el.dataset.cameraWired = "1";
  el.on("plotly_relayout", () => {
    for (const [key, scene] of Object.entries(el._fullLayout ?? {})) {
      if (/^scene\d*$/.test(key) && scene?._scene?.saveLayout) scene._scene.saveLayout(el.layout);
    }
  });
}

// ---- click to enable scroll-wheel zoom ----
function setScrollZoom(el, on) {
  if (!el.data || el.classList.contains("plot-active") === on) return;
  el.classList.toggle("plot-active", on);
  const cfg = lastDraw.get(el.id)?.[2] ?? config;
  Plotly.react(el, el.data, withLiveCameras(el), { ...cfg, scrollZoom: on });
  if (on) document.addEventListener("pointermove", el._zoomWatch);
  else document.removeEventListener("pointermove", el._zoomWatch);
}

// The layout with each 3D scene's camera as it is now. Plotly writes a rotated or zoomed 3D view back to the layout
// only some of the time, so redrawing from el.layout alone can jump back to an older view.
function withLiveCameras(el, base = el.layout) {
  const lay = { ...base };
  for (const [key, scene] of Object.entries(el._fullLayout ?? {})) {
    if (/^scene\d*$/.test(key) && scene?._scene?.getCamera) lay[key] = { ...lay[key], camera: scene._scene.getCamera() };
  }
  return lay;
}

let hint = null, hintTimer = 0;
function showHint(e) {
  if (!hint) {
    hint = document.createElement("div");
    hint.className = "plot-zoom-hint";
    hint.setAttribute("role", "status");
    hint.textContent = "Click the plot to zoom with the scroll wheel";
    document.body.appendChild(hint);
  }
  hint.style.left = `${e.clientX + 14}px`;
  hint.style.top = `${e.clientY + 14}px`;
  hint.classList.add("show");
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => hint.classList.remove("show"), 1400);
}

function wireScrollZoom(el) {
  if (el.dataset.zoomWired) return;
  el.dataset.zoomWired = "1";
  // capture phase: Plotly's drag layer stops mousedown before it would bubble up to the plot element
  el.addEventListener("pointerdown", () => setScrollZoom(el, true), true);
  // Turn it off once the pointer is outside the plot. Not "mouseleave": Plotly covers the page with a drag layer
  // while a button is held, which the browser reports as leaving the plot.
  el._zoomWatch = (e) => {
    if (e.buttons) return;
    const r = el.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) setScrollZoom(el, false);
  };
  el.addEventListener("wheel", (e) => { if (!el.classList.contains("plot-active")) showHint(e); }, { passive: true });
}

if (typeof document !== "undefined") {
  const style = document.createElement("style");
  style.textContent = ".js-plotly-plot.plot-active{outline:1px solid #FFD700;outline-offset:2px;border-radius:2px}"
    + ".plot-zoom-hint{position:fixed;z-index:1000;pointer-events:none;background:rgba(20,20,20,.92);color:#e6e6e6;"
    + "border:1px solid #FFD700;border-radius:6px;padding:5px 9px;font:.85rem system-ui,sans-serif;opacity:0;transition:opacity .2s}"
    + ".plot-zoom-hint.show{opacity:1}"
    + ".no-webgl{display:flex;align-items:center;justify-content:center;text-align:center;padding:1.5em;color:#ccc;"
    + "line-height:1.5;border:1px dashed #666;border-radius:6px;min-height:200px;box-sizing:border-box}";
  document.head.appendChild(style);
}

if (typeof window !== "undefined") {
  window.addEventListener("textsizechange", () => {
    for (const [id, [traces, lay, cfg]] of lastDraw) {
      const el = document.getElementById(id);
      if (el && el.offsetParent !== null) draw(id, traces, lay, cfg); // hidden plots are redrawn when their tab opens
    }
  });
}
