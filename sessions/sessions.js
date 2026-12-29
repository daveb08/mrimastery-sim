/*
 * The guided-sessions page: the four sessions from home/tour-data.js, each step a prediction with a reveal-the-answer
 * button. Steps about flip angle, T1 or T2 set up the Bloch bench at the top of the page (home/benchview.js); the
 * others link to their simulator. No network calls and no AI.
 */
import { MODS, SESS } from "../home/tour-data.js";
import { mountBench } from "../home/benchview.js";

const $ = (id) => document.getElementById(id);
const MOD = (id) => MODS.find((m) => m.id === id);
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const { setBench, play } = mountBench();
setTimeout(play, 600);

$("sl").innerHTML = SESS.map((x) => `<article class="sess" id="s-${x.id}"><h3>${x.n}</h3><p class="who">${x.w}</p><ol>${x.s.map((st, k) => `<li><div><b>${st.b}</b><span class="q">${st.q}</span><div class="acts">${st.m === "bench"
  ? `<button type="button" data-try="${x.id}|${k}">Try it on the bench</button>`
  : `<a href="../${MOD(st.m).u}">Open ${MOD(st.m).n}</a>`}<button type="button" data-ans="${x.id}|${k}" aria-expanded="false" aria-controls="a-${x.id}-${k}">Show answer</button></div><div class="ans" id="a-${x.id}-${k}">${st.a}</div></div></li>`).join("")}</ol></article>`).join("");

$("sl").addEventListener("click", (e) => {
  const t = e.target.closest("[data-try]"), a = e.target.closest("[data-ans]");
  if (t) {
    const [id, k] = t.dataset.try.split("|"), step = SESS.find((s) => s.id === id).s[+k];
    setBench(step.set); play();
    $("bn").textContent = `On the bench: ${step.b}. ${step.q}`;
    $("bh").scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }
  if (a) {
    const el = $("a-" + a.dataset.ans.replace("|", "-"));
    const open = el.classList.toggle("open");
    a.textContent = open ? "Hide answer" : "Show answer";
    a.setAttribute("aria-expanded", String(open));
  }
});
