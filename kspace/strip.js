// DOM-free helpers for the explorer's slice strip (thumbnails that fill in a few at a time).

// thumbnails use at most 64 x 64 samples so the strip stays cheap
export const thumbMatrix = (ny) => Math.min(64, ny);

// main k-space row -> thumbnail row (the central m rows of the main grid), or -1 outside them
export function thumbRow(row, ny, m) {
  const r = row - ny / 2 + m / 2;
  return r >= 0 && r < m ? r : -1;
}

// memoises the phantom sampling of a slice: it depends on the position, thickness, field of view and matrix only
export function createSampleCache(sampler) {
  const map = new Map();
  return {
    get(zMm, sliceMm, fov, m) {
      const key = [zMm.toFixed(4), sliceMm, fov, m].join("|");
      if (!map.has(key)) map.set(key, sampler(zMm, sliceMm, fov, m));
      return map.get(key);
    },
    clear() { map.clear(); },
    get size() { return map.size; },
  };
}

// runs work(queue.shift()) until the queue is empty or the next item would probably overrun the budget (ms), judged
// by the cost of the item just run; always runs at least one item
export function pump(queue, work, budgetMs, now = () => performance.now()) {
  const start = now();
  let n = 0, prev = start;
  while (queue.length) {
    work(queue.shift()); n++;
    const t = now(), cost = t - prev;
    prev = t;
    if (t - start + cost > budgetMs) break;
  }
  return n;
}

// ---- a small k-space for each slice in the strip ----

// [lo, hi): the slices that get a small k-space. All of them up to the cap; above it, cap consecutive slices centred
// on the selected one and kept inside the stack.
export function kspaceWindow(N, sel, cap) {
  if (N <= cap) return [0, N];
  const lo = Math.min(N - cap, Math.max(0, sel - Math.floor(cap / 2)));
  return [lo, lo + cap];
}

// The slices that get a small k-space, in spatial order. slices: [{ index, pass }], sel: the selected slice.
// All of them up to the cap. Above it: with one pass the selected slice's neighbours (kspaceWindow); with several
// passes the slices of the selected slice's pass, the only ones that fill while it plays (the nearest cap of them).
export function kspaceSlices(slices, sel, cap) {
  const N = slices.length, all = (lo, hi) => Array.from({ length: hi - lo }, (_, i) => lo + i);
  if (N <= cap) return all(0, N);
  if (!slices.some((s) => s.pass > 0)) return all(...kspaceWindow(N, sel, cap));
  const mates = slices.filter((s) => s.pass === slices[sel].pass).map((s) => s.index).sort((a, b) => a - b);
  const [lo, hi] = kspaceWindow(mates.length, mates.indexOf(sel), cap);
  return mates.slice(lo, hi);
}

// The excitations of a TR that name their slice, in time order: [{ t, slice }]. Inversions and refocusing pulses do
// not count: a slice's turn starts at its excitation.
export function excitesOf(events) {
  return events.filter((e) => e.kind === "rf" && e.role === "excite" && e.slice !== undefined)
    .map((e) => ({ t: e.center, slice: e.slice })).sort((a, b) => a.t - b.t);
}

// The slice being played at time t: the latest one excited (before the first excitation, the first slice).
export function playingSlice(excites, t) {
  let s = excites[0]?.slice;
  for (const e of excites) if (e.t <= t) s = e.slice;
  return s;
}

// [from, to): slice j's part of the TR, from its excitation to the next one; null when it is not played in this TR.
export function sliceSpan(excites, j) {
  const i = excites.findIndex((e) => e.slice === j);
  if (i < 0) return null;
  return [i === 0 ? -Infinity : excites[i].t, i + 1 < excites.length ? excites[i + 1].t : Infinity];
}

// The first slice played in the pass after `pass` (full-stack index), or null after the last pass. slices: the
// stack's [{ index, pass, acq }]; pass -1 gives the first slice of the first pass.
export function nextPassSlice(slices, pass) {
  const next = slices.filter((s) => s.pass === pass + 1).sort((a, b) => a.acq - b.acq)[0];
  return next ? next.index : null;
}

// The slice shown when the page itself moves to `pass` (Restart scan, or Play carrying on into the next pass), or null
// when there is no such pass. Once the visitor has picked a slice: the first slice the pass plays. Until then: the
// pass's middle slice, because the first slices of a tall stack lie outside the head and their k-space is empty.
export function passSlice(slices, pass, picked) {
  if (picked) return nextPassSlice(slices, pass - 1);
  const members = slices.filter((s) => s.pass === pass).sort((a, b) => a.index - b.index);
  return members.length ? members[Math.floor((members.length - 1) / 2)].index : null;
}
