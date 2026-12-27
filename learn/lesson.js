import { WEIGHTINGS, labelLut } from "../home/showcase.js";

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
  if (id === "experiment") document.querySelector("figure").scrollIntoView({block:"start"});
  else title.scrollIntoView({block:"nearest"});
}
let labels, prediction, rating;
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
  $("seen").textContent = remaining.length ? "Next, try " + remaining.map(w=>w.name).join(" and ") + "." : "You’ve compared all three settings.";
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
$("check").onclick = () => show("quiz");
$("again").onclick = () => show("experiment");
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
  track("complete");
  show("done");
};
$("repeat").onclick = () => {
  $("feedback").hidden = true;
  visited.clear();
  draw("t1");
  $("hint").textContent = "";
  show("predict");
  document.querySelector("figure").scrollIntoView();
};
function draft() {
  $("email").href = "mailto:dave@davidbennettphd.com?subject=From%20Proton%20to%20Pixel%20Lesson%201&body=" +
    encodeURIComponent((rating ? "Helpful? " + rating + "\n" : "") + $("note").value);
}
$("note").oninput = draft;
for (const button of $("rating").children) button.onclick = () => {
  if (rating) return;
  rating = button.textContent;
  button.setAttribute("aria-pressed",true);
  for (const b of $("rating").children) b.disabled = true;
  track("rating_" + button.id);
  $("rated").textContent = "Thanks for trying the lesson. You can also email a comment below.";
  draft();
};
try {
  const res = await fetch("../data/colin27/home-axial-slice.u8.gz");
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
