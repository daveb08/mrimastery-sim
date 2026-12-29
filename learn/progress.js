/*
 * Which lessons this visitor has finished, kept in their own browser (localStorage) and nowhere else. A lesson calls
 * markDone(n) at its completion; the course outline and the home page read finished() to show check marks and to offer
 * "Continue". Storage can be missing or blocked, so every call is safe without it.
 */
const KEY = "mpb-lessons";

export function finished() {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter(Number.isInteger) : []);
  } catch { return new Set(); }
}

export function markDone(n) {
  try {
    const done = finished();
    done.add(n);
    globalThis.localStorage?.setItem(KEY, JSON.stringify([...done].sort((a, b) => a - b)));
  } catch { /* not kept */ }
}

/**
 * The lesson to offer next: the first live lesson not yet finished, or null when all are done.
 * `live` is the list of published lesson numbers in order; `done` is a Set of finished numbers.
 */
export function nextLesson(live, done) {
  return live.find((n) => !done.has(n)) ?? null;
}
