# Approved pictures of the k-space explorer

Each PNG here is a picture of one state of the k-space explorer that the owner has looked at and approved. The states
are listed in `tools/pictures.js`.

- `node tools/smoke.mjs kspace --sheet` photographs every state, compares it with the picture here, and writes one HTML
  sheet in `qc-out/`. A picture that differs by even one pixel is reported, with the reference, the new picture and
  the difference side by side. `node tools/smoke.mjs --full` includes this.
- The comparison runs on the owner's computer only. It is skipped when `CI` is set (GitHub), because fonts differ there.
- **Only the owner approves a picture.** `node tools/smoke.mjs kspace --sheet --approve` replaces the pictures here
  with the ones just taken. It is run only after the owner has looked at the sheet and said so; nobody else replaces
  a reference, and no file here is edited by hand.
- No picture shows the BrainWeb phantom: the picture run refuses to photograph a page that shows it.
