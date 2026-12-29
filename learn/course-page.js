// The course outline: mark the lessons this visitor has finished and point the main button at the next one.
import { LIVE } from "./course.js";
import { finished, nextLesson } from "./progress.js";

const done = finished();
for (const li of document.querySelectorAll("li.live")) {
  if (!done.has(Number(li.dataset.n))) continue;
  li.classList.add("done");
  li.querySelector(".state").textContent = "Done ✓";
}
const next = LIVE.find((l) => l.n === nextLesson(LIVE.map((l) => l.n), done));
const start = document.getElementById("start");
if (done.size && next) { start.href = next.url; start.textContent = `Continue · Lesson ${next.n} →`; }
if (done.size && !next) {
  start.href = LIVE[0].url; start.textContent = "Replay Lesson 1 →";
  document.getElementById("status").textContent = "You have finished every lesson published so far. More arrive in small releases.";
}
