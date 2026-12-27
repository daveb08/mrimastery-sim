# Approved pictures of the k-space explorer

Each PNG here is a picture of one state of the k-space explorer that the owner has looked at and approved. The states
are listed in `tools/pictures.js`.

- `node tools/smoke.mjs kspace --sheet` photographs every state, compares it with the picture here, and writes one HTML
  sheet in `qc-out/`. A picture in which any pixel differs at all from its reference is reported, with the reference,
  the new picture and the difference side by side. `node tools/smoke.mjs --full` includes this.
- The comparison runs on the owner's computer only. It is skipped when `CI` is set (GitHub), because fonts differ there.
- **Only the owner approves a picture.** `node tools/smoke.mjs kspace --sheet --approve=<run>` replaces the pictures
  here with those of the run the owner looked at (`<run>` is the name of its folder in `qc-out/`, for example
  `2026-12-27-19-10-08`). It takes the pictures again first and refuses unless every one is the same file, byte for
  byte, as on that sheet. It is run only after the owner has looked at the sheet and said so; nobody else replaces a
  reference, and no file here is edited by hand.
- An update of Chrome, or a change of fonts on this computer, can change how text is drawn and so change every
  picture at once without any change to the page. The sheet then shows all of them as changed, and the owner approves
  the new set.
- No picture shows the BrainWeb phantom: the picture run refuses to photograph a page that shows it.
