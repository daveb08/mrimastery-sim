// The k-space explorer's approved pictures (docs/superpowers/plans/2026-12-27-kspace-pictures.md): the states that
// `node tools/smoke.mjs kspace --sheet` photographs and compares with tools/reference/kspace/. A state is an address
// and a few control moves (never Play, so no picture depends on timing). `look` is what the owner checks in it.
const FILL = ["click", "fillAll"];
const tr = (n) => ["set", "trJump", n], time = (v) => ["set", "time", v];
const ZOOM = ["do", `document.querySelector('input[name=view][value=echo]').click()`];
const LARGE_TEXT = ["do", `document.querySelector("button.text-size-xlarge").click()`]; // the A++ button, as a reader presses it
const FIVE = { title: "Spin echo, 5 slices, filled", address: "?seq=SE&slices=5", steps: [FILL] };

export const KSPACE_PICTURES = [
  { id: "se-mid", title: "Spin echo, mid-scan", address: "?seq=SE", steps: [tr(64), time(42)],
    look: "The cursor in the diagram, the path and its dot in mid read-out, and a half-built image." },
  { id: "se-full", title: "Spin echo, filled", address: "?seq=SE", steps: [FILL],
    look: "The finished image and a full k-space." },
  { id: "gre-full", title: "Gradient echo, filled", address: "?seq=GRE", steps: [FILL],
    look: "The gradient-echo diagram with its rewinder and spoiler, and the finished image." },
  { id: "fse-tr1", title: "Fast spin echo, first TR at its end", address: "?seq=FSE", steps: [tr(1), time(1000)],
    look: "The echo train's path, with a jump across k-space at each 180° pulse." },
  { id: "fse-full", title: "Fast spin echo, filled", address: "?seq=FSE", steps: [FILL],
    look: "The finished image and the echo train in the diagram." },
  { id: "epi-mid", title: "EPI, mid-scan", address: "?seq=EPI", steps: [time(13)],
    look: "The part of the zigzag drawn so far, and the blips in the diagram." },
  { id: "epi-full", title: "EPI, filled", address: "?seq=EPI", steps: [FILL],
    look: "The whole zigzag and the finished image." },
  { id: "epi-turns", title: "EPI, matrix 32: the turns", address: "?seq=EPI&matrix=32", steps: [time(1000)],
    look: "The turns of the zigzag, large enough to judge: each one smooth and the same shape (the fault of 2026-12-24)." },
  { id: "dixon-ip", title: "Dixon, in-phase", address: "?seq=DIXON", steps: [FILL],
    look: "Two k-spaces, one per echo, and the in-phase image." },
  { id: "dixon-water", title: "Dixon, water", address: "?seq=DIXON", steps: [FILL, ["click", "dix_water"]],
    look: "The water image, with the Water button pressed." },
  { id: "dixon-fat", title: "Dixon, fat", address: "?seq=DIXON", steps: [FILL, ["click", "dix_fat"]],
    look: "The fat image, with the Fat button pressed." },
  { id: "dixon-b0", title: "Dixon, B0 map at 300 Hz", address: "?seq=DIXON&b0=300", steps: [FILL, ["click", "dix_b0"]],
    look: "The B0 map, with the B0 map button pressed." },
  { id: "slices-5", ...FIVE,
    look: "The strip of five slices, the small k-space under each, and the slice profiles." },
  { id: "slices-5-narrow", ...FIVE, title: "Spin echo, 5 slices, filled, window 1100 pixels wide", width: 1100,
    look: "The same page in a narrower window: nothing overlaps or is cut off." },
  { id: "passes-2", title: "Gradient echo, 8 slices in 2 passes, second pass", address: "?seq=GRE&slices=8&conc=2&sel=1", steps: [tr(64), time(500)],
    look: "The second pass is shown, and the slices of the other pass are marked as such." },
  { id: "flair-stack", title: "Fast spin echo with one inversion, 5 slices", address: "?seq=FSE&inv=IR&slices=5", steps: [FILL],
    look: "The inversions in the diagram, and the strip." },
  { id: "ir-one", title: "Spin echo with one inversion", address: "?seq=SE&inv=IR", steps: [time(500)],
    look: "One inversion pulse before the excitation, and the red message about TR." },
  { id: "dir", title: "Fast spin echo with two inversions", address: "?seq=FSE&inv=DIR", steps: [FILL],
    look: "Two inversion pulses in the diagram, and the image." },
  { id: "te-too-short", title: "TE too short", address: "?seq=SE&te=1", steps: [],
    look: "The red message, and the sequence drawn at the nearest possible TE." },
  { id: "gradient-over", title: "Read-out gradient over the limit", address: "?seq=GRE&matrix=256&fov=120&bw=3000&gmax=20", steps: [],
    look: "Two red messages, and the gradient values under the Gss and Gfe labels." },
  { id: "zoom-echo", title: "Spin echo, zoomed to the centre echo", address: "?seq=SE", steps: [tr(65), ZOOM, time(42)],
    look: "The zoomed diagram around the echo of the centre line, with the cursor in the read-out: labels outside the window are not drawn." },
  { id: "text-large", title: "Dixon, 2 slices, largest text size", address: "?seq=DIXON&slices=2", steps: [LARGE_TEXT, FILL],
    look: "No label is cut off and no captions overlap." },
  { id: "generated", title: "Spin echo, generated phantom", address: "?seq=SE&phantom=generated", steps: [FILL],
    look: "The generated phantom's image." },
];
