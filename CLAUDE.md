# MRI Physics Bench simulators (mrimastery-sim)

Free, browser-based MRI physics simulators: static HTML and ES-module JavaScript, no build step, no framework.
Plotly 2.35.2 (pinned, from jsDelivr) draws the plots. Live at https://mriphysicsbench.com (renamed from MRI Mastery / mrimastery.com on 2026-11-18; the old domain redirects here) (GitHub Pages, domain in
`CNAME`), published from `main`. This repo replaces the old Streamlit app (`daveb08/mri-simulator`, archived on GitHub
2026-11-15; its code, including the AI "Explain contrast" feature, is in that repo's history). `README.md` has the page
table and the BrainWeb details; `docs/roadmap.md` is the agreed order of future work. Nothing on the roadmap starts without
the owner's go-ahead.

## Run / test

```
python -m http.server 8000                       # then open http://localhost:8000/
node --test --test-concurrency=1 "**/*.test.js"  # every unit test; keep the quotes (Node expands the pattern)
node tools/smoke.mjs [page]                      # every page (or one) in headless Chrome, screenshots in qc-out/
node tools/smoke.mjs --baseline                  # run, then save the screenshots as the reference
node tools/smoke.mjs kspace-sweep                # the k-space sweep alone: 40 settings opened in the browser (2-3 min)
node tools/smoke.mjs kspace --sheet              # the k-space pictures alone: 23 photographs compared with the approved reference (1 min)
node tools/smoke.mjs --full                      # every page, the k-space sweep and the pictures; before a push to main
```

- Pass `--test-concurrency=1`: the speed measurements are noisy in parallel runs. On Node 24, pass a file or a
  pattern, not a directory.
- `tools/smoke.mjs` serves the repo root, allows HTTP 404s under `/data/brainweb/`, and each page entry is a list of steps
  (`click`, `url`, `expect`, ...). Backslashes inside the `expect` template strings must be doubled (`\\d`).
- Edit regular expressions in `tools/smoke.mjs` with the editor, not through a shell heredoc: the shell tool halves the
  backslashes. Headless pages never have window focus, so a check that needs a focus event must dispatch it.
- Speed measurements (7 in the unit tests through `speedCheck`, 3 `speed` steps in the k-space page checks) are printed
  as "Speed (information only)" and do not fail a run, because they depend on what else this machine is doing. To make
  the limits count on an idle machine: `node tools/smoke.mjs --speed`, or `SPEED=1` in the environment for the unit
  tests. Helper: `tools/speedcheck.js`.
- K-space sweep: `tools/sweepcases.js` lists the cases as page addresses; `kspace/sweep.test.js` applies five rules to 414
  of them in the unit tests; the browser part is left out of a plain `node tools/smoke.mjs` run. A plain run takes over
  10 minutes: run `kspace` and the other pages separately if a tool limit cuts it off.
- K-space pictures: `tools/pictures.js` lists the states, `tools/reference/kspace/` holds the approved PNGs, and a run
  writes `qc-out/<stamp>/sheet-kspace.html`. Any pixel that differs at all fails the run. **Only the owner approves a reference**:
  `--sheet --approve=<run>` (the folder in `qc-out/` of the sheet they looked at) is run on the owner's word only. In `tools/pictures.js` the
  `time` step is a fraction of TR in thousandths (42 at TR 500 ms is 21 ms), not milliseconds.
- `/qc` (project skill in `.claude/skills/qc`) runs the tests and the smoke test. GitHub Actions runs both on every push but
  does not stop Pages from publishing.

## Layout

`bloch/` Bloch-equation simulator (`bloch.js` engine, `program.js` TR/repetition programs, `labframe.js`, `ui.js`,
`hints.js`) · `coil/` Biot-Savart fields and B1+ maps · `signal/` Fourier, sampling, RF slice profile · `tuning/` coil tuning
and matching · `phantom/` 3D head phantom and viewer: Colin27 tissue classes (default, `data/colin27/`, keep its LICENSE with it), the
procedural phantom, optional BrainWeb · `contrast/` contrast simulator and
multi-slice protocol page (`dixon.js` two-point Dixon timing, water/fat separation and the B0 map) · `kspace/` k-space explorer (`scan.js` shots and rows, `settings.js`, `strip.js`, `ui.js`) ·
`shared/` stylesheet, plot helpers, FFT, `sequence.js` (event-list pulse sequences, incl. `dixonEcho`, the two-echo builder both Dixon pages take their timing limits from), `ktraj.js` (k-space paths),
`seqdiagram.js` (to-scale diagram), `crosstalk.js`, `hint.js` (hover, focus and tap explanations) · `tools/` smoke test and
BrainWeb preparation · `docs/` plans, specs and plans under `docs/superpowers/`.

Each simulator keeps its numbers in DOM-free modules with tests beside them (`*.test.js`); the UI files only draw.
Units: ms, Hz, mT/m, mm. Add physics as pure functions with a test first.

## Rules (the owner's, do not break)

- **Never commit or push `data/brainweb/`** (it is git-ignored) until the owner confirms BrainWeb's permission. The repo is
  public, so committing it publishes it. The BrainWeb option shows only when the data file is present.
- **Pushing `main` publishes the live site.** Do not push, merge a PR, or change `CNAME` or the Pages setup without asking.
  Work on a branch in `.worktrees/<name>` (git-ignored); merge to local `main` only when the owner says so.
- **Offer a local preview after page changes**, and if the owner says yes, start a server on a free port and open Chrome
  yourself. Do not stop servers without the owner's say-so, except old previews when asked to.
- **Robustness before features.** Remind the owner to stabilise and test the current build before significant new
  enhancements.
- Commit messages end with the attribution trailer given in the session's system reminder. PR descriptions end with
  "🤖 Generated with [Claude Code](https://claude.com/claude-code)".

## Conventions and gotchas

- Page checks cover behaviour the unit tests cannot (layout, `hidden`, slider widths). When a control's text can change
  width, keep it off the slider's row, or dragging resizes the slider under the mouse and the cursor jumps (fixed twice:
  Bloch, k-space explorer).
- `shared/seqdiagram.js` is used by both the contrast and k-space pages; new drawing options must be opt-in
  (`opts.ladder`, ...) so the other page's output does not change.
- Bloch convention: `dM/dt = γ M×B` in the rotating frame; +x RF tips Mz toward +y; positive off-resonance precesses clockwise.
  The spoiled-GRE test hard-codes a value from the contrast physics; update it if that equation changes.
- k-space explorer: which slice is "playing" is decided by the excitations only (`excitesOf` in `kspace/strip.js`), never by
  inversions; the small k-spaces in the strip reuse `drawKspace`, so a change to the large panel's drawing changes them too.
- k-space explorer: with several concatenations, slices are split into passes (pass k holds slices k, k + C, ...), passes
  run one after another, and slice order only sets the order within a pass. The page shows one pass (the selected
  slice's); "continue to the next pass" (`passes=all`) makes Play call `selectSlice` on the next pass's slice
  (`passSlice` in `kspace/strip.js`: the pass's middle slice until the visitor has picked one, then its first played slice;
  Restart scan uses the same rule for pass 1).
- Explainers (`explainers/`): links to the simulators and to the contact form open in a new tab (`target="_blank" rel="noopener"`), so readers keep their place in the article.
- Ideas that are paused (not to be started unprompted) are kept in the owner's memory notes: resizable k-space panes, the sequence
  designer, the B1 + E field panel for the Bloch page.
