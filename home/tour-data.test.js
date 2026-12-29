import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MODS, SESS } from "./tour-data.js";
import { clampBench } from "./bench.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const ids = MODS.map((m) => m.id);

test("every simulator links to a page in the repo", () => {
  for (const m of MODS) assert.ok(existsSync(root + m.u + "index.html"), `${m.u}index.html is missing`);
});

test("every simulator has three things to try and says who it suits", () => {
  for (const m of MODS) { assert.equal(m.try.length, 3, m.id); assert.ok(m.good.length > 10, m.id); }
});

test("the home page has a card for every simulator, with its link and its three things to try", () => {
  const home = readFileSync(root + "index.html", "utf8").replaceAll("&amp;", "&");
  for (const m of MODS) {
    const card = home.slice(home.indexOf(`id="card-${m.id}"`));
    assert.ok(home.includes(`id="card-${m.id}"`), m.id);
    assert.ok(card.startsWith(`id="card-${m.id}"><a href="${m.u}"><h3>${m.n}</h3>`), m.id);
    for (const t of m.try) assert.ok(home.includes(`<li>${t}</li>`), `${m.id}: ${t}`);
  }
  assert.equal((home.match(/class="mcard"/g) || []).length, MODS.length);
});

test("the guided sessions have their own page, and the home page links to it", () => {
  assert.ok(existsSync(root + "sessions/index.html"));
  assert.match(readFileSync(root + "index.html", "utf8"), /href="sessions\/"/);
});

test("bench settings in the sessions are already within the bench's limits", () => {
  const sets = SESS.flatMap((x) => x.s).filter((s) => s.m === "bench").map((s) => s.set);
  assert.ok(sets.length > 0);
  for (const b of sets) {
    const { flip, t1, t2 } = b;
    assert.deepEqual(clampBench(b), { flip, t1, t2 });
  }
});

test("every session step points at the bench or a simulator, and has a question and an answer", () => {
  for (const x of SESS) for (const s of x.s) {
    assert.ok(s.m === "bench" || ids.includes(s.m), `${x.id}: ${s.m}`);
    assert.ok(s.q.startsWith("Predict:") && s.a.length > 40, `${x.id}: ${s.b}`);
  }
});
