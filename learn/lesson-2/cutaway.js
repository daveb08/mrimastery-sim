/*
 * The Lesson 2 scanner drawing: a side-on cross-section cut along the bore, as an SVG string. DOM-free; lesson.js puts
 * it on the page and handles clicks. Schematic, not to scale, but the order is real: main magnet outermost (primary and
 * shield windings), then shim, gradient coils and the body RF transmit coil, with the patient's head and the receive
 * coil at isocenter. Each part is a <g class="part" data-k="..."> and its label a <g class="lab" data-k="...">;
 * the rings of the end-on inset carry the same data-k. Units are viewBox pixels (1000 x 560), bore axis at y = AXIS.
 */
export const AXIS = 290, ISOCENTER_X = 430;
export const PART_IDS = ["magnet", "shim", "gradients", "transmit", "receive", "computer"];

// A layer of the bore appears twice in the section: above the axis and mirrored below it. r0 and r1 are radii.
const band = (x0, x1, r0, r1, attrs) => [AXIS - r1, AXIS + r0]
  .map((y) => `<rect x="${x0}" y="${y}" width="${x1 - x0}" height="${r1 - r0}" ${attrs}/>`).join("");
const conductors = (x0, x1, r, color) => {
  let s = "";
  for (let x = x0; x < x1; x += 14) for (const y of [AXIS - r, AXIS + r]) s += `<circle cx="${x}" cy="${y}" r="3" fill="${color}"/>`;
  return s;
};

/** parts: { id: { name, color } } for every id in PART_IDS. Returns the whole <svg>. */
export function cutawaySvg(parts) {
  const C = Object.fromEntries(PART_IDS.map((k) => [k, parts[k].color]));
  const part = (k, body) => `<g class="part" data-k="${k}" tabindex="0" role="button" aria-pressed="false" aria-label="Locate ${parts[k].name}" style="--accent:${C[k]}">${body}</g>`;
  const label = (k, x, y, lx, px, py) => `<g class="lab" data-k="${k}"><line x1="${lx}" y1="${y - 6}" x2="${px}" y2="${py}" stroke="${C[k]}" stroke-width="1.5"/>`
    + `<circle cx="${px}" cy="${py}" r="4.5" fill="${C[k]}" stroke="#0b0e17" stroke-width="1.5"/><text x="${x}" y="${y}" fill="${C[k]}">${parts[k].name}</text></g>`;
  const s = [];

  // housing (two halves in section), the open bore and its liner
  for (const y of [55, 368]) s.push(`<rect x="170" y="${y}" width="520" height="157" rx="34" fill="#121829" stroke="#3a4460" stroke-width="1.5"/>`);
  s.push(`<rect x="170" y="212" width="520" height="156" fill="#070a12"/>`);
  for (const y of [212, 368]) s.push(`<line x1="170" x2="690" y1="${y}" y2="${y}" stroke="#55607f" stroke-width="1.5"/>`);

  // main magnet: cryostat outline, six primary windings and two shield windings
  let magnet = band(190, 670, 150, 222, `fill="${C.magnet}14" stroke="${C.magnet}" stroke-width="1.2" rx="10"`);
  for (const x of [200, 275, 350, 455, 530, 605]) magnet += band(x, x + 55, 156, 180, `fill="${C.magnet}aa" rx="3"`);
  for (const x of [205, 585]) magnet += band(x, x + 70, 196, 216, `fill="${C.magnet}77" rx="3"`);
  s.push(part("magnet", magnet));
  s.push(part("shim", band(235, 625, 139, 146, `fill="${C.shim}cc" rx="2"`)));
  s.push(part("gradients", band(215, 645, 100, 134, `fill="${C.gradients}1c" stroke="${C.gradients}" stroke-width="1.2" rx="5"`)
    + conductors(226, 640, 110, C.gradients) + conductors(233, 640, 124, C.gradients + "99")));
  s.push(part("transmit", band(280, 580, 85, 91, `fill="${C.transmit}88" rx="2"`)
    + band(280, 293, 82, 94, `fill="${C.transmit}" rx="2"`) + band(567, 580, 82, 94, `fill="${C.transmit}" rx="2"`)));

  // table and patient: supine, head first, head at isocenter, feet outside the bore
  s.push(`<rect x="60" y="334" width="92" height="191" rx="6" fill="#121829" stroke="#3a4460" stroke-width="1.5"/>`);
  s.push(`<rect x="52" y="324" width="500" height="11" rx="4" fill="#232b40" stroke="#55607f" stroke-width="1.2"/>`);
  s.push(`<g aria-hidden="true"><rect x="404" y="317" width="54" height="7" rx="3.5" fill="#3a4460"/>`
    + `<path d="M98 322 C94 305 96 285 102 274 C106 268 114 270 115 278 C116 290 120 298 130 300 C170 302 200 296 222 292 `
    + `C250 290 280 291 300 289 C315 287 330 282 345 280 C365 278 385 280 395 286 C400 289 404 291 408 290 C409 285 411 281 415 281 `
    + `L419 281 C421 279 423 276 426 274 C428 271 431 273 431 277 C436 276 444 277 449 284 C455 293 454 308 446 315 `
    + `C438 321 424 321 414 317 C408 315 404 317 398 322 Z" fill="rgba(196,204,218,.13)" stroke="#c4ccda" stroke-width="1.5" stroke-linejoin="round"/>`
    + `<path d="M390 295 C360 301 330 303 302 301 C295 301 295 310 302 310 C330 312 362 310 392 304" fill="rgba(196,204,218,.10)" stroke="#c4ccda" stroke-width="1.2" stroke-linecap="round" opacity=".8"/></g>`);

  // isocenter and the direction of B0
  s.push(`<g class="note" aria-hidden="true"><line x1="${ISOCENTER_X}" y1="218" x2="${ISOCENTER_X}" y2="362" stroke="#9499a3" stroke-width="1.2" stroke-dasharray="5 5"/>`
    + `<text x="${ISOCENTER_X + 8}" y="236" class="sm">Isocenter</text>`
    + `<line x1="500" y1="262" x2="566" y2="262" stroke="#c4ccda" stroke-width="2" marker-end="url(#cut-arrow)"/><text x="578" y="268" class="sm">B₀</text></g>`);

  // receive (head) coil
  s.push(part("receive", `<path d="M400 322 L400 284 Q400 266 418 266 L446 266 Q464 266 464 284 L464 322" fill="${C.receive}22" stroke="${C.receive}" stroke-width="3"/>`
    + [416, 432, 448].map((x) => `<line x1="${x}" y1="268" x2="${x}" y2="322" stroke="${C.receive}" stroke-width="1.5" opacity=".7"/>`).join("")));

  // computer: the signal's path from the receive coil, and a screen that lesson.js fills with the reference slice
  s.push(part("computer", `<path d="M464 298 L860 298 L860 398" fill="none" stroke="${C.computer}" stroke-width="1.5" stroke-dasharray="3 6"/>`
    + `<rect x="790" y="400" width="140" height="92" rx="6" fill="#000" stroke="${C.computer}" stroke-width="2"/>`
    + `<image id="cut-screen" x="816" y="402" width="88" height="88" preserveAspectRatio="xMidYMid meet"/>`
    + `<rect x="852" y="492" width="16" height="12" fill="${C.computer}88"/><rect x="826" y="504" width="68" height="6" rx="3" fill="${C.computer}"/>`));

  // end-on inset: the same layers as rings
  const cx = 85, cy = 112;
  let inset = `<circle cx="${cx}" cy="${cy}" r="66" fill="#121829" stroke="#3a4460"/>`;
  for (const [k, r, w] of [["magnet", 54, 12], ["shim", 45, 2.5], ["gradients", 38, 8], ["transmit", 31, 2.5]])
    inset += `<circle class="ring" data-k="${k}" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C[k]}" stroke-width="${w}" opacity=".85"/>`;
  inset += `<circle cx="${cx}" cy="${cy}" r="29" fill="#070a12"/><circle class="ring" data-k="receive" cx="${cx}" cy="${cy}" r="13" fill="none" stroke="${C.receive}" stroke-width="2.5"/>`
    + `<circle cx="${cx}" cy="${cy}" r="8" fill="rgba(196,204,218,.35)" stroke="#c4ccda"/>`
    + `<text x="${cx}" y="200" text-anchor="middle" class="sm">Looking down</text><text x="${cx}" y="220" text-anchor="middle" class="sm">the bore</text>`;
  s.push(`<g class="note" aria-hidden="true">${inset}</g>`);

  // labels, each with a leader to its part
  s.push(label("magnet", 725, 92, 718, 652, 104) + label("shim", 725, 150, 718, 618, 148) + label("gradients", 725, 206, 718, 636, 174)
    + label("transmit", 725, 262, 718, 574, 202) + label("receive", 14, 262, 166, 404, 278)
    + `<g class="lab" data-k="computer"><text x="860" y="536" fill="${C.computer}" text-anchor="middle">${parts.computer.name}</text></g>`);

  return `<svg id="cutaway" viewBox="0 0 1000 560" role="group" aria-label="Side-on cross-section of an MRI scanner, cut along the bore. `
    + `The main magnet surrounds the shim, gradient and transmit coils. The patient lies on the table with the head, inside a receive coil, at the center of the magnet. A separate computer displays the image.">`
    + `<defs><marker id="cut-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#c4ccda"/></marker></defs>`
    + s.join("") + `</svg>`;
}
