import { scan, echoEnvelope } from "./model.js";
import { cutawaySvg } from "./cutaway.js";
import { markDone } from "../progress.js";
import { WEIGHTINGS, labelLut, imageFromLabels, kspaceOf } from "../../home/showcase.js";

const $ = id => document.getElementById(id);
const parts = {
  magnet: {
    name: "Main magnet (B₀)", color: "#48afff",
    description: "Hydrogen nuclei behave like tiny magnets. In the strong magnetic field (B₀), slightly more align with the field than against it. Together, they produce a small overall magnetic effect called net magnetization.",
    outcome: "Without B₀ there’s no net magnetization for the radiofrequency pulse to tip in this scan."
  },
  shim: {
    name: "B₀ shim coil", color: "#ffe426",
    description: "The main field can vary slightly across the body. Shim coils add small corrections to make it more uniform. This helps signals from nearby nuclei stay in step.",
    outcome: "The image survives. In this example, uneven fields make some signals drift out of step and cancel. Look for the darker patch at the upper right."
  },
  gradients: {
    name: "Gradient coils", color: "#79ee72",
    description: "Unlike shims, gradients deliberately vary the field with position. Hydrogen nuclei then rotate at slightly different rates in different places. The computer uses these differences to locate the signal.",
    outcome: "The receive coil still picks up a signal. Without gradients, signals from different locations mix together and the computer can’t place them on the image."
  },
  transmit: {
    name: "Body RF transmit coil", color: "#ffac40",
    description: "A brief radiofrequency (RF) pulse tips the net magnetization away from B₀. Its rotating sideways component produces the changing field the receive coil can detect.",
    outcome: "The magnetization stays aligned with B₀. There’s no rotating sideways component to induce a signal in the receive coil."
  },
  receive: {
    name: "RF receive coil", color: "#d08aff",
    description: "The changing magnetic field induces a tiny voltage in this coil. Placing it close to the body helps it pick up the signal from the area being scanned.",
    outcome: "Without a recorded signal, there are no raw MRI data to fill k-space and no image to reconstruct."
  },
  computer: {
    name: "Computer", color: "#49eff2",
    description: "The computer uses the patterns encoded by the gradients to turn recorded signals into a grid of pixels. This step is called image reconstruction.",
    outcome: "The scanner has collected raw MRI data in k-space. Without image reconstruction, these data remain in k-space and cannot be displayed as an anatomical image."
  }
};
const visited = new Set();
const controls = {};
function button(parent, label, color, action) {
  const el = document.createElement("button");
  el.textContent = label;
  el.style.setProperty("--accent", color);
  el.onclick = action;
  el.setAttribute("aria-pressed", false);
  $(parent).append(el);
  return el;
}
function select(parent, key) {
  for (const [id, group] of Object.entries(controls))
    group[parent].setAttribute("aria-pressed", key === id);
}
function explore(id) {
  const {name,color,description} = parts[id];
  visited.add(id);
  select("parts", id);
  select("diagram", id);
  drawing.classList.add("chosen");
  for (const el of drawing.querySelectorAll("[data-k]")) el.classList.toggle("on", el.dataset.k === id);
  controls[id].parts.classList.add("visited");
  $("count").textContent = "Explored " + visited.size + " of 6";
  $("name").textContent = name;
  $("name").style.color = color;
  $("description").textContent = description;
  $("sound").hidden = id !== "gradients";
  $("fields").hidden = !(["shim","gradients"].includes(id) &&
    visited.has("shim") && visited.has("gradients"));
  $("next").hidden = false;
  if (matchMedia("(max-width: 900px)").matches)
    $("info").scrollIntoView({block:"nearest"});
}
// The scanner drawing: each part is a group in the SVG. A click or Enter on a part, or a click on its label, explores it.
$("diagram").innerHTML = cutawaySvg(parts);
const drawing = $("diagram").querySelector("svg");
const inDrawing = (id, kinds) => drawing.querySelectorAll(kinds.map(kind => `.${kind}[data-k="${id}"]`).join());
for (const [id,{name,color}] of Object.entries(parts)) {
  const [group] = inDrawing(id, ["part"]);
  for (const el of inDrawing(id, ["part", "lab"])) {
    el.onclick = () => explore(id);
    el.onmouseenter = () => group.classList.add("light");
    el.onmouseleave = () => group.classList.remove("light");
  }
  group.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); explore(id); } };
  controls[id] = {
    diagram:group,
    parts:button("parts",name,color,()=>explore(id)),
    omit:button("omit",name,color,()=>compare(id)),
    choices:button("choices",name,color,()=>check(id))
  };
}
for (const btn of $("predict").querySelectorAll("button")) btn.onclick = () => {
  $("predict").hidden = true;
  $("answer").textContent = (btn.textContent === "No" ? "Exactly. " : "Let’s test that idea. ") +
    "A magnet alone can’t make an image. It prepares the hydrogen nuclei. We also need to generate a detectable signal, locate it and build the image.";
  $("next").hidden = false;
  controls.magnet.parts.focus({preventScroll:true});
  $("tour").scrollIntoView();
};
for (const btn of document.querySelectorAll("[data-go]")) btn.onclick = () => {
  const target = $(btn.dataset.go);
  target.focus({preventScroll:true});
  target.scrollIntoView();
};
$("restart").onclick = () => { window.scrollTo(0,0); location.reload(); };

const [reference, test] = document.querySelectorAll("canvas");
const [baseTrace, testTrace] = document.querySelectorAll(".screens path");
const echo = Array.from({length:301}, (_,i) =>
  (i ? "L" : "M") + i + " " + (60 - 54 * echoEnvelope(i / 300)).toFixed(2)).join("");
baseTrace.setAttribute("d", echo);
let omission = null;
function run(id) {
  omission = id;
  const {signal,encoded,image} = scan(id);
  select("omit",id);
  for (const group of drawing.querySelectorAll(".part")) group.classList.toggle("off", group.dataset.k === id);
  for (const prompt of document.querySelectorAll("#investigate button"))
    prompt.setAttribute("aria-pressed", prompt.dataset.part === id);
  $("condition").textContent = id ? "Without " + parts[id].name : "Test · All parts";
  $("test").querySelector("b").textContent = signal ? "Signal recorded" : "No signal recorded";
  const kOnly = encoded && !image;
  $("spectrum").hidden = !kOnly;
  $("resources").hidden = !kOnly;
  $("position").textContent = kOnly ? "Raw data (k-space)" : encoded ? "Position encoded" : signal ? "Location unknown" : "No data";
  testTrace.setAttribute("d",signal ? echo : "M0 60H300");
  test.hidden = !image;
  const empty = $("output").querySelector("span");
  empty.hidden = !!image || kOnly;
  empty.textContent = signal ? "No image" : "No raw data or image";
  const ctx = test.getContext("2d");
  ctx.drawImage(reference,0,0);
  if (image === "uneven") {
    const patch = ctx.createRadialGradient(182,81,4,182,81,70);
    patch.addColorStop(0,"#000e");
    patch.addColorStop(1,"#0000");
    ctx.fillStyle = patch;
    ctx.fillRect(0,0,256,256);
  }
  test.setAttribute("aria-label", image === "uneven" ? "Brain slice with regional signal loss" : "Reference brain slice");
  $("result").textContent = id ? parts[id].outcome : "Both scans use all six parts. Compare the recorded signal and the reconstructed image as you remove one part at a time.";
}
function compare(id) {
  run(id);
  if (matchMedia("(max-width: 900px)").matches)
    document.querySelector(".screens").scrollIntoView({block:"start"});
}
for (const prompt of document.querySelectorAll("#investigate button"))
  prompt.onclick = () => compare(prompt.dataset.part);
$("reset").onclick = () => compare(null);
function check(id) {
  select("choices",id);
  $("hint").textContent = {
    gradients:"Correct! Gradients encode position. To build an image, the computer needs both a recorded signal and information about where it came from.",
    shim:"Shims reduce unwanted field variations. Which coils introduce a controlled variation on purpose?",
    computer:"The computer reads location information. Which coils put it into the signal?",
    transmit:"The transmit coil excites the nuclei. What changes the magnetic field with position?",
    receive:"The receive coil already detected a signal. Which coils help distinguish one location from another?",
    magnet:"The main magnet provides a steady field. Which coils vary it with position?"
  }[id];
  $("hint").scrollIntoView({block:"nearest"});
}
const pairs = document.querySelectorAll("#pairs button");
for (const pair of pairs) {
  pair.setAttribute("aria-pressed", false);
  pair.onclick = () => {
    for (const option of pairs) option.setAttribute("aria-pressed", option === pair);
    if (pair.hasAttribute("data-correct")) markDone(2);
    $("pair-hint").textContent = pair.hasAttribute("data-correct")
      ? "Exactly! The transmit coil delivers the radiofrequency pulse, and the receive coil detects the resulting signal."
      : pair.dataset.hint;
    $("pair-hint").scrollIntoView({block:"nearest"});
  };
}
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

run(null);
try {
  const response = await fetch("../../data/colin27/home-axial-slice.u8.gz");
  if (!response.ok) throw Error("Slice unavailable");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const raw = bytes[0] === 31 ? new Uint8Array(await new Response(new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()) : bytes;
  if (raw.length !== 81920 || raw.some(x=>x>7)) throw Error("Invalid slice");
  const lut = labelLut(WEIGHTINGS.find(w=>w.id==="t2"), {field:"3.0T"});
  const ctx = reference.getContext("2d");
  const frame = ctx.createImageData(256,256);
  const slice = imageFromLabels(raw.subarray(0,65536), lut);
  slice.forEach((value,i) => {
    const v = value*255;
    frame.data.set([v,v,v,255],4*i);
  });
  ctx.putImageData(frame,0,0);
  drawing.querySelector("#cut-screen").setAttribute("href", reference.toDataURL());
  // Log magnitude makes the weaker outer frequencies visible alongside the center.
  const {re, im} = kspaceOf(slice, 256);
  const peak = Math.log1p(re[128*256+128]);
  re.forEach((real,i) => {
    const v = 255 * Math.log1p(Math.hypot(real, im[i])) / peak;
    frame.data.set([v,v,v,255],4*i);
  });
  $("spectrum").getContext("2d").putImageData(frame,0,0);
  $("load").hidden = true;
  run(omission);
} catch {
  $("load").textContent = "Brain slice unavailable. Reload to try again.";
}
