import { WEIGHTINGS, labelLut } from "../../home/showcase.js";
import { markDone } from "../progress.js";

const $ = id => document.getElementById(id);
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");
const visited = new Set();
const events = new Set();
function track(name) {
  if (events.has(name)) return;
  events.add(name);
  window.clarity?.("event", "ptp01_" + name);
}
function show(id) {
  for (const section of document.querySelectorAll("#task section")) section.hidden = section.id !== id;
  const title = $(id).querySelector("h2");
  title.focus({preventScroll:true});
  if (id !== "done") document.querySelector("figure").scrollIntoView({block:"start"});
  else title.scrollIntoView({block:"start"});
}
let labels, prediction;
function draw(id) {
  const w = WEIGHTINGS.find(w => w.id === id);
  const lut = labelLut(w, {field:"3.0T"});
  const frame = ctx.createImageData(256,256);
  labels.forEach((label,i) => {
    const value = lut[label]*255;
    frame.data.set([value,value,value,255],4*i);
  });
  ctx.putImageData(frame,0,0);
  $("mode").textContent = w.name;
  canvas.setAttribute("aria-label", w.name + " simulated brain. Ventricular fluid is " +
    (id === "t2" ? "brighter" : "darker") + " than nearby brain.");
  for (const w of WEIGHTINGS) $(w.id).setAttribute("aria-pressed",w.id === id);
  visited.add(id);
  const remaining = WEIGHTINGS.filter(w => !visited.has(w.id));
  const observation = {
    t1: "On T1, the fluid looks darker than nearby brain tissue.",
    t2: "On T2, the fluid looks brighter than nearby brain tissue.",
    flair: "FLAIR suppresses the fluid signal, so the fluid looks very dark."
  };
  const prompt = remaining.length ? "Next, try " + remaining.map(w => w.name).join(" and ") + "." : "";
  $("seen").textContent = visited.size === 1 ? prompt : [observation[id], prompt].join(" ").trim();
  $("check").hidden = remaining.length > 0;
  if (!remaining.length) track("compared");
}
$("mark").onclick = () => {
  const on = $("marks").toggleAttribute("hidden") === false;
  $("mark").setAttribute("aria-pressed",on);
  $("mark").textContent = on ? "Hide markers" : "Show markers";
};
for (const id of ["yes","no","unsure"]) $(id).onclick = () => {
  prediction = id;
  track("predicted");
  show("experiment");
};
for (const w of WEIGHTINGS) $(w.id).onclick = () => {
  if ($("mode").textContent !== w.name) track("changed");
  draw(w.id);
};
$("check").onclick = () => {
  draw("flair");
  show("quiz");
};
$("again").onclick = () => {
  $("hint").textContent = "";
  show("experiment");
};
for (const id of ["gone","slice","signal"]) $(id).onclick = () => {
  if (!events.has("first_retry") && !events.has("first_correct")) track("first_" + (id === "signal" ? "correct" : "retry"));
  if (id !== "signal") {
    $("hint").textContent = id === "gone" ? "The fluid stayed in place. Think about what determines brightness." :
      "The slice position stayed fixed. Try comparing the markers again.";
    return;
  }
  $("response").textContent = prediction === "yes" ? "Your prediction held up." :
    "Yes, scan settings alone can change the appearance of the fluid.";
  $("feedback").hidden = false;
  markDone(1);
  track("complete");
  show("done");
};
$("repeat").onclick = () => {
  $("feedback").hidden = true;
  $("feedback-form").removeAttribute("src");
  showFeedbackForm(false);
  if ($("marks").hasAttribute("hidden")) $("mark").click();
  visited.clear();
  draw("t1");
  $("hint").textContent = "";
  show("predict");
};
// Contact Google only when the learner chooses to give feedback.
function showFeedbackForm(open) {
  const frame = $("feedback-form");
  if (open && !frame.hasAttribute("src")) {
    const url = new URL($("feedback-link").href);
    url.searchParams.set("embedded", "true");
    frame.src = url.href;
  }
  frame.hidden = !open;
  $("give-feedback").setAttribute("aria-expanded", String(open));
  $("give-feedback").textContent = open ? "Hide feedback form" : "Give anonymous feedback";
  if (open) frame.scrollIntoView({ block: "center" });
}
$("give-feedback").onclick = () => showFeedbackForm($("feedback-form").hidden);
try {
  const res = await fetch("../../data/colin27/home-axial-slice.u8.gz");
  if (!res.ok) throw Error("Slice unavailable");
  const bytes = new Uint8Array(await res.arrayBuffer());
  const raw = bytes[0] === 31 ? new Uint8Array(await new Response(new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()) : bytes;
  if (raw.length !== 81920 || raw.some(x=>x>7)) throw Error("Invalid slice");
  labels = raw.subarray(0,65536);
  draw("t1");
  $("load").hidden = true;
  $("task").hidden = false;
  track("ready");
} catch (error) {
  $("load").textContent = "Slice unavailable. Reload in a current browser or open the Head Phantom below.";
  $("marks").setAttribute("hidden","");
  $("mark").hidden = true;
  console.error(error);
}
