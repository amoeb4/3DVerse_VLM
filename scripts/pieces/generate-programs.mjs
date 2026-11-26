// The part programs of Simulation Training's generated pieces, the large plate and the dome, in the
// dialect of the tube's (mpf_files/tube, from the cell's CAM), so the app plays them alike
// (src/preview/mpf.ts):
//
//   node scripts/pieces/generate-programs.mjs
//
// Writes mpf_files/large_plate/PL_1.mpf and mpf_files/dome/DM_1.mpf. Then
// `npx tsx scripts/pieces/render-thumbnails.mts` draws each piece's picture.
//
// Both are built as PB_1 builds the tube's base: on the plate's top face (G54 Z 20), the torch
// upright, the positioner still (cradle level, DD 0; turntable at FF 90), the arm going round. The
// robot reaches all of it there, as it does PB_1. A bead is a run between ARC_ON and ARC_OFF, laid at
// F220 (mm/min), the torch moving at F2000 between two; a layer starts with its MSG.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The plate's top face, in G54: the first layer's height (PB_1's). */
const BASE_Z = 20;
/** The CAM's bead height: one layer. */
const LAYER_MM = 2.45;
/** Above the bead, the torch's way in and out. */
const CLEARANCE_MM = 15;
/** Points along a bead, at most this far apart. */
const STEP_MM = 2;

//------------------------------------------------------------------------------
/** One program, line by line, numbered as the CAM numbers them (N10, N20…). */
class Program {
  #lines = [];
  #operation;
  #layer = 0;

  constructor(operation) {
    this.#operation = operation;
    this.#block("DEF REAL _camtolerance");
    this.#block("SIMU_MODE(1)");
    this.#block("_camtolerance=0.01");
    this.#block("TRAFOOF");
    this.#block('T="SO_15" M6');
    this.layer();
    this.#block("TRAORI");
    this.#block("ROBOT_VIREUR_TORCHE");
    this.#block("ROBX_TORCHE_TPSI");
    this.#block("CYCLE832(_camtolerance,_ORI_ROUGH,1)");
    this.#block("G54");
    this.first = true;
  }

  #block(text) {
    this.#lines.push(`N${(this.#lines.length + 1) * 10} ${text}`);
  }

  /** The next layer starts. */
  layer() {
    this.#layer += 1;
    const distance = ((this.#layer - 1) * LAYER_MM).toFixed(3);
    this.#block(
      `MSG("Operation=${this.#operation}     Layer=${this.#layer}     Layer_distance=${distance}")`,
    );
  }

  /** A move to `p` (G54, mm), the torch upright, at `feed` mm/min. */
  #move([x, y, z], feed) {
    const head = this.first ? "G17 G94 G1 G90 CP " : "";
    const tool = this.first ? " D1" : "";
    this.first = false;
    this.#block(
      `${head}X${num(x)} Y${num(y)} Z${num(z)} A3=0 B3=0 C3=1 AN3=1 BN3=0 CN3=0 DD=0. FF=90.${tool} F${feed}.`,
    );
  }

  /** A bead along `points`: in from above, the arc on along them, out above. */
  bead(points) {
    const [x, y, z] = points[0];
    this.#move([x, y, z + CLEARANCE_MM], 2000);
    this.#move(points[0], 2000);
    this.#lines.push(
      `N${(this.#lines.length + 1) * 10} ; DEPOSITION WIDTH=1.2000`,
    );
    this.#block("JOB(10)");
    this.#block("BALAYAGE(1.50,6.70)");
    this.#block("ARC_ON ;Deposition ON");
    for (const p of points.slice(1)) this.#move(p, 220);
    this.#block("ARC_OFF ;Deposition OFF");
    this.#block("BALAYAGE(,)");
    const [ex, ey, ez] = points[points.length - 1];
    this.#move([ex, ey, ez + CLEARANCE_MM], 2000);
  }

  text() {
    this.#block("M30");
    return this.#lines.join("\n") + "\n";
  }
}

/** As the CAM writes numbers: three decimals at most, no trailing zeros, `.5` for 0.5. */
function num(value) {
  let text = (Math.round(value * 1000) / 1000).toFixed(3);
  text = text.replace(/\.?0+$/, "");
  if (text === "-0") text = "0";
  return text.replace(/^(-?)0\./, "$1.");
}

//------------------------------------------------------------------------------
// The large plate: a kitchen plate, wider and shallower, 300 mm across and 36 mm high. Its section
// from the middle out: the flat bottom, laid as concentric rings outwards, then the well curving up,
// then the rim opening out, each ring on the last, one bead height apart along the section (as
// src/components/part/partGeometry.ts's deep plate). Each ring starts a little further round than
// the one before, so the seams do not line up.
//------------------------------------------------------------------------------
function largePlate() {
  const program = new Program("PL_1");
  const rings = along(plateProfile(), LAYER_MM);
  const seam = (53 * Math.PI) / 180;
  rings.forEach(({ r, y }, k) => {
    if (k > 0) program.layer();
    program.bead(ring(r, BASE_Z + y, k * seam));
  });
  return program.text();
}

/** The plate's section, `r` out from its axis and `y` up from its bottom, mm, densely sampled. */
function plateProfile() {
  const points = [];
  // The bottom, from a small centre out.
  for (let r = 3; r < 72; r += 0.5) points.push({ r, y: 0 });
  // The well.
  for (let i = 0; i <= 120; i += 1) {
    points.push(cubic([72, 0], [94, 0], [104, 21], [118, 29], i / 120));
  }
  // The rim, opening out almost flat.
  for (let i = 1; i <= 80; i += 1) {
    points.push(cubic([118, 29], [126, 33.5], [138, 35.2], [150, 36], i / 80));
  }
  return points;
}

/** A cubic Bézier's point at `t`, from `[r, y]` control points. */
function cubic(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  const at = (k) => w[0] * p0[k] + w[1] * p1[k] + w[2] * p2[k] + w[3] * p3[k];
  return { r: at(0), y: at(1) };
}

/** Points `step` apart along a section, by length, from its first. */
function along(profile, step) {
  const out = [profile[0]];
  let carried = 0;
  for (let i = 1; i < profile.length; i += 1) {
    const a = profile[i - 1];
    const b = profile[i];
    const length = Math.hypot(b.r - a.r, b.y - a.y);
    let at = step - carried;
    while (at <= length) {
      const t = at / length;
      out.push({ r: a.r + (b.r - a.r) * t, y: a.y + (b.y - a.y) * t });
      at += step;
    }
    carried = length - (at - step);
  }
  return out;
}

/** A horizontal ring of radius `r` at height `z`, closed, from the angle `start`. */
function ring(r, z, start) {
  const n = Math.max(8, Math.ceil((2 * Math.PI * r) / STEP_MM));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = start + (2 * Math.PI * i) / n;
    return [r * Math.cos(t), r * Math.sin(t), z];
  });
}

//------------------------------------------------------------------------------
// The dome: a hemisphere of 110 mm radius on the plate, laid ring by ring from its base up, one
// bead height apart along its surface, so the rings touch at every height. Each ring starts a little
// further round than the one under it, so the seams do not line up.
//------------------------------------------------------------------------------
function dome() {
  const radius = 110;
  const program = new Program("DM_1");
  const step = LAYER_MM / radius;
  const seam = (47 * Math.PI) / 180;

  for (let k = 0; ; k += 1) {
    const polar = Math.PI / 2 - k * step;
    const r = radius * Math.sin(polar);
    if (polar <= 0 || r < 1) break;
    if (k > 0) program.layer();
    const z = BASE_Z + radius * Math.cos(polar);
    program.bead(ring(r, z, k * seam));
  }
  return program.text();
}

//------------------------------------------------------------------------------
const PIECES = [
  ["large_plate", "PL_1.mpf", largePlate],
  ["dome", "DM_1.mpf", dome],
];

for (const [folder, file, make] of PIECES) {
  const path = join(ROOT, "mpf_files", folder, file);
  mkdirSync(dirname(path), { recursive: true });
  const text = make();
  writeFileSync(path, text);
  console.log(
    `${path.slice(ROOT.length + 1)}: ${text.split("\n").length} lines`,
  );
}
