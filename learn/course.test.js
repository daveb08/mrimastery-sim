import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PARTS, LESSONS, LIVE } from "./course.js";
import { nextLesson, finished, markDone } from "./progress.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const page = readFileSync(here + "index.html", "utf8");

test("the course has 25 lessons in five parts, numbered in order", () => {
  assert.equal(PARTS.length, 5);
  assert.deepEqual(LESSONS.map((l) => l.n), Array.from({ length: 25 }, (_, i) => i + 1));
});

test("every live lesson has a page, and the outline links to it", () => {
  assert.ok(LIVE.length >= 2);
  for (const l of LIVE) {
    assert.ok(existsSync(here + l.url + "index.html"), l.url);
    assert.ok(page.includes(`<a class="t" href="${l.url}">${l.title}</a>`), l.title);
  }
});

test("the outline page lists every lesson's title and question, and marks the rest as planned", () => {
  for (const l of LESSONS) { assert.ok(page.includes(l.title), l.title); assert.ok(page.includes(l.ask), l.title); }
  assert.equal((page.match(/class="planned"/g) || []).length, LESSONS.length - LIVE.length);
});

test("nextLesson is the first live lesson not yet finished, or null", () => {
  assert.equal(nextLesson([1, 2], new Set()), 1);
  assert.equal(nextLesson([1, 2], new Set([1])), 2);
  assert.equal(nextLesson([1, 2], new Set([2])), 1);
  assert.equal(nextLesson([1, 2], new Set([1, 2])), null);
});

test("progress is safe without browser storage and round-trips with it", (t) => {
  assert.equal(finished().size, 0);
  markDone(1); // no storage: nothing kept, nothing thrown
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  t.after(() => { delete globalThis.localStorage; });
  markDone(2); markDone(1); markDone(2);
  assert.deepEqual([...finished()], [1, 2]);
  store.set("mpb-lessons", "not json");
  assert.equal(finished().size, 0);
});

test("the outline and every live lesson page are counted: each loads Clarity and the Cloudflare beacon", () => {
  for (const file of ["index.html", ...LIVE.map((l) => l.url + "index.html")]) {
    const html = readFileSync(here + file, "utf8");
    assert.match(html, /<script src="(\.\.\/)+shared\/clarity\.js"/, file + ": Clarity");
    assert.match(html, /static\.cloudflareinsights\.com\/beacon\.min\.js/, file + ": Cloudflare");
  }
});

test("the outline and every live lesson page show the footer with the privacy note", () => {
  for (const file of ["index.html", ...LIVE.map((l) => l.url + "index.html")]) {
    const html = readFileSync(here + file, "utf8");
    assert.match(html, /<footer class="site-foot">[^]*Microsoft Privacy Statement[^]*<\/footer>/, file);
  }
});
