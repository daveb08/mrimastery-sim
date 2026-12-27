// The k-space explorer sweep's cases (docs/superpowers/plans/2026-12-27-kspace-sweep.md). Every case is a page
// address, so a failing one can be opened in the browser as it is: kspace/?seq=EPI&matrix=64&slew=70.
// NUMBER_CASES are built by kspace/sweep.test.js (no browser); PAGE_CASES are opened by `node tools/smoke.mjs kspace-sweep`.
const SEQS = ["SE", "GRE", "FSE", "EPI", "DIXON"];
const groups = new Map();
const add = (group, address) => groups.set(address, group);

// A. matrix
for (const s of SEQS) for (const m of [32, 64, 128, 256]) add("A", `?seq=${s}&matrix=${m}`);
// B. gradient hardware
for (const s of SEQS) for (const g of [20, 80]) for (const w of [70, 200]) add("B", `?seq=${s}&matrix=64&gmax=${g}&slew=${w}`);
// C. geometry
for (const s of SEQS) {
  for (const fov of [120, 400]) for (const bw of [50, 3000]) add("C", `?seq=${s}&matrix=64&fov=${fov}&bw=${bw}`);
  for (const mm of [1, 10]) add("C", `?seq=${s}&matrix=64&slice=${mm}`);
}
// D. echo train (some lengths do not divide the matrix)
for (const etl of [2, 3, 4, 5, 7, 16, 32]) add("D", `?seq=FSE&matrix=64&etl=${etl}`);
for (const etl of [5, 7, 32]) add("D", `?seq=FSE&matrix=128&etl=${etl}`);
for (const te of [10, 200]) add("D", `?seq=FSE&matrix=64&etl=8&te=${te}`);
// E. inversion
for (const s of ["SE", "FSE"]) for (const inv of ["IR", "DIR"]) add("E", `?seq=${s}&matrix=64&inv=${inv}`);
for (const ti of [20, 4000]) add("E", `?seq=SE&matrix=64&inv=IR&ti=${ti}`);
// F. Dixon
add("F", "?seq=DIXON&matrix=64&auto=0&teop=3&teip=9");
add("F", "?seq=DIXON&matrix=64&auto=0&teop=9&teip=3");
add("F", "?seq=DIXON&matrix=64&b0=300");
// G. several slices
for (const s of SEQS) {
  for (const n of [2, 3, 5, 8, 16, 32]) for (const order of ["sequential", "interleaved"]) for (const conc of ["auto", 1, 2, 3, 4])
    add("G", `?seq=${s}&matrix=32&slices=${n}&order=${order}&conc=${conc}`);
  add("G", `?seq=${s}&matrix=32&slices=5&gap=100`);
}
// H. inversion with several slices
for (const s of ["SE", "FSE"]) {
  for (const n of [3, 8]) for (const conc of ["auto", 2]) for (const order of ["sequential", "interleaved"])
    add("H", `?seq=${s}&matrix=32&inv=IR&slices=${n}&order=${order}&conc=${conc}`);
  add("H", `?seq=${s}&matrix=32&inv=IR&slices=5&gap=100`); // not two inversions: the page plays those with one slice only
}

export const NUMBER_CASES = [...groups.keys()];
export const groupOf = (address) => groups.get(address);

// The page cases that must show red messages, and how each message starts. Every other page case must show none.
export const PAGE_MESSAGES = {
  "?seq=EPI&matrix=256": ["TE too short"],
  "?seq=SE&inv=IR": ["TR too short"],
  "?seq=FSE&inv=DIR": ["TR too short"],
  "?seq=SE&inv=IR&slices=8&conc=2": ["TR too short"],
  "?seq=GRE&matrix=256&fov=120&bw=3000&gmax=20": ["Readout gradient", "TE too short"],
  "?seq=SE&te=1": ["TE too short"],
  "?seq=SE&tr=10": ["TR too short"],
};

export const PAGE_CASES = [
  // matrix 32 and 256
  ...SEQS.flatMap((s) => [`?seq=${s}&matrix=32`, `?seq=${s}&matrix=256`]),
  // 5 slices
  ...SEQS.map((s) => `?seq=${s}&slices=5`),
  // 8 slices in 2 concatenations
  "?seq=SE&slices=8&conc=2", "?seq=GRE&slices=8&conc=2", "?seq=DIXON&slices=8&conc=2", "?seq=GRE&slices=8&conc=2&passes=all",
  // inversions
  "?seq=SE&inv=IR", "?seq=FSE&inv=DIR", "?seq=FSE&inv=IR&slices=5", "?seq=SE&inv=IR&slices=8&conc=2",
  // echo trains
  "?seq=FSE&etl=32", "?seq=FSE&etl=3",
  // EPI
  "?seq=EPI&slices=4", "?seq=EPI&gmax=20&slew=70",
  // Dixon
  "?seq=DIXON&b0=300", "?seq=DIXON&auto=0&teop=3&teip=9",
  // many slices
  "?seq=GRE&matrix=32&slices=32",
  // impossible timing (the page shows a red message and still draws)
  "?seq=GRE&matrix=256&fov=120&bw=3000&gmax=20", "?seq=SE&te=1", "?seq=SE&tr=10",
  // generated phantom
  "?seq=SE&phantom=generated", "?seq=DIXON&phantom=generated",
  // first and last slice selected
  "?seq=SE&slices=5&sel=0", "?seq=SE&slices=5&sel=4",
  // interleaved order; 100 % gap
  "?seq=SE&slices=6&order=interleaved", "?seq=SE&slices=5&gap=100",
  // opened from the contrast page
  "?seq=FSE&inv=IR&from=FLAIR&field=1.5T",
];
