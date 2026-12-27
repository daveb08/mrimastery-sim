# Regression testing for every simulator: design

Status: approved by the owner 2026-12-25. Stage 0 built 2026-12-25 (local branch, not published). Stage 1: the k-space feature list is written (`docs/testing/kspace-features.md`) and the gaps the owner chose first (information panel, clock and "what is happening now" line, red timing messages, then playback speed and the Dixon controls) were filled 2026-12-26; gaps 7 and 8 (sliders, the page address and the smaller items) were filled 2026-12-27; Stage 2 (the sweep) built 2026-12-27 from `docs/superpowers/plans/2026-12-27-kspace-sweep.md`: 414 combinations in the unit tests, 40 in the browser (`node tools/smoke.mjs kspace-sweep`, or `--full`); one finding, left as a known case by the owner's decision (see the feature list, "Stage 2 sweep"). Stage 3 (the pictures) built 2026-12-27 from `docs/superpowers/plans/2026-12-27-kspace-pictures.md`: 23 pictures of 22 states (`node tools/smoke.mjs kspace --sheet`, or `--full`), the reference in `tools/reference/kspace/` approved by the owner 2026-12-27 (see the feature list, "Stage 3 pictures"). Stages 2 and 3 were read by a second reviewer on 2026-12-27 and the weaknesses it found in the checks were fixed the same day (see the feature list, "Review of stages 2 and 3"). Stage 4 not started.

## Why

On 2026-12-24 the owner found, by playing EPI by hand, that the turns of the EPI path in the k-space explorer were drawn
jagged. No test caught it, and it had been on the live site. It was not a feature that used to work and then broke: it was
never right, and no check ever looked at it.

The owner's worry, in their words: the simulator "now has many different features" and "these features are not being tested
sufficiently". The bigger worry is a fault that reaches the live site and stays there unnoticed, whether it is new or old.

## Where we are today (measured 2026-12-24)

- 561 unit tests (numbers and physics, no browser). 189 page checks in `tools/smoke.mjs` (headless Chrome).
- Page checks per page: k-space explorer 94, contrast 44, Bloch 27, home 13, head phantom 6, tuning 3, coil 1, signal 0.
  The explainers and the guide pages have none.
- Nobody has a list of the features, so nobody can say which features have no check.
- `tools/smoke.mjs` can compare screenshots with a saved reference, but no reference has ever been saved.
- Three checks measure speed. They fail when this computer is busy and pass when it is idle, so a red result is sometimes
  not a real fault.
- GitHub runs both test sets after every push to `main`, but the site is published whether they pass or not.

## Goals

1. For each simulator, a written list of its features, and for each feature either the name of the check that covers it
   or the word "none".
2. Faults of the "never right" kind are found by rules that hold for every setting, not only by checks written for the
   cases someone thought of.
3. Faults that only an eye can judge (a crooked line, a label in the wrong place) are caught by comparing pictures the
   owner has approved.
4. A red result always means a real fault.

## Not goals

- No new simulator features. No changes to how any page looks or behaves.
- Not 100% coverage. The owner decides which gaps are worth a check.
- No new tools or libraries: Node's test runner and `tools/smoke.mjs` stay.

## What would make this a failure

- Checks that pass but would not notice the fault they are named after.
- A full run so slow that it is skipped before a push (today: about 8 minutes; limit proposed below).
- Picture comparisons that go red because of fonts or timing, so that red gets ignored.

## Approaches considered

- **A. Feature inventory.** List every feature of a module, match each to its check, fill the gaps. Finds what is not
  tested at all. Cost: reading and listing; the owner must review the list, because only the owner can say it is complete.
- **B. Sweep with physics rules.** Run every combination of settings and assert rules that must always hold. Finds
  never-right faults in combinations nobody tried. Cost: the rules must be chosen with care; a wrong rule gives false alarms.
- **C. Approved pictures.** Generate a sheet of screenshots for a fixed list of states; the owner approves it once; later
  runs compare with it. Finds visual faults. Cost: the owner's time to look, and the comparison only works on one
  computer because fonts differ between Windows and GitHub's Linux.

**Chosen (owner, 2026-12-25): all three, in the order A, B, C, for the k-space explorer first, then the other modules one
at a time, least covered first.** A comes first because B and C need the list to know what to sweep and what to
photograph.

## Stage 0: make red mean a real fault (small, first)

- The three speed checks in the page checks (80 frames in 2 seconds; two slider redraws under 500 ms) and the seven
  speed limits in the unit tests (cross-talk, slice factors, building the scan) stop deciding pass or fail. They still run and print their measurement under a heading
  "Speed (information only)". `node tools/smoke.mjs --speed` (page checks) or `SPEED=1` in the environment (unit tests) makes them count again, for
  a deliberate speed check on an idle computer. Approved by the owner with the draft.

## Stage 1: feature inventory, k-space explorer

- New file `docs/testing/kspace-features.md`: one table. Columns: feature; how a user reaches it (control or URL
  setting); what "right" means in one sentence; covered by (name of the unit test or page check); gap ("none",
  "partly", or blank).
- Sources for the list: the page's controls (`kspace/index.html`), the settings built in `kspace/settings.js`, the URL
  settings, every k-space spec in `docs/superpowers/specs/`, and `docs/roadmap.md`.
- The owner reads the list and adds what is missing. Then the owner marks which gaps to fill.
- Each gap is filled with one check. For each new check the builder proves it can fail: break the feature on purpose,
  see the check go red, undo the break, see it go green. The commit message says this was done.
- If a new check finds a real fault, the builder reports it to the owner and does not fix it inside this work.

## Stage 2: sweep with rules, k-space explorer

Two parts.

- **Numbers, no browser** (new unit test file beside `kspace/scan.js`): for every sequence, a set of matrix sizes, slice
  counts, concatenations, slice orders and options (inversion, Dixon, EPI), build the scan and assert:
  1. every ADC sample lies on a grid point of k-space (within a stated tolerance);
  2. every row of every slice is sampled exactly once in a full scan;
  3. the drawn path stays on the exact path, and repeated shapes (every EPI turn, every readout line) get the same
     number of points. Tolerance as the owner settled it on 2026-12-27 (in what the eye can see, since each curved
     stretch is drawn as 8 straight pieces): in a read-out, within the larger of 5% of a grid step and 0.1% of the
     width of the sampled box; elsewhere, within 0.25% of the path's whole extent (about one pixel);
  4. no two events on one axis overlap in time, and no event is outside its TR;
  5. the image rebuilt from the full k-space matches the phantom slice within a stated tolerance.
  The exact list of combinations and tolerances is written in the plan and reviewed by the owner, who knows the physics.
- **Page, in the browser** (new entry in `tools/smoke.mjs`, run with its own name so it can be left out of a quick run):
  open about 40 combinations by URL; for each: no page error, the k-space canvas and the image are not blank, and the
  time slider reaches the end of the scan.

## Stage 3: approved pictures, k-space explorer

- A fixed list of about 20 states (taken from the inventory: one per sequence, EPI turns enlarged, several slices,
  passes, Dixon images, text sizes).
- `node tools/smoke.mjs kspace --sheet` writes one HTML page with all the pictures, in `qc-out/`.
- The owner looks at the sheet. On approval the pictures are saved as the reference in `tools/reference/kspace/`
  (committed, so they have a history). *(My call: committed small PNG files, not the git-ignored `qc-out/baseline/`.)*
- Later runs on this computer compare with the reference and show old, new and difference side by side for anything
  that changed. GitHub's run skips the comparison, because its fonts differ.
- When a change is meant to alter a picture, the owner approves the new picture; nobody else replaces a reference.

## Stage 4: the other modules

The same three steps for each, in this order: signal, coil, tuning, head phantom, Bloch, contrast, home page, then the
explainers and guide pages (for those: every link works, every embedded figure loads, no page error). Each module gets
its own short plan and the owner's go-ahead.

## Limits

- Quick run (unit tests and today's page checks): no slower than today, about 8 minutes.
- Full run (with the page sweep and pictures): at most 20 minutes; run before a push to `main`.

## Open question for the owner

Should a failed test run on GitHub stop the site from being published? Today it does not. Stopping it means changing
how GitHub Pages is set up (publish from a workflow instead of straight from `main`), which the project rules say needs
the owner's decision. My recommendation: decide after stage 0, when red is trustworthy; until then, keep the rule that
the full run passes on this computer before every push.

## Left to the builder

File and function names inside the new tests, the wording of failure messages, and how the sheet page is laid out.

## Rules that still apply

Every stage starts only with the owner's go-ahead. Every push to `main` needs its own go-ahead. Work happens on a branch
in `.worktrees/`.
