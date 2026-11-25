// The dark theme's skybox: pure black, with a few very blurry blue bokeh, as if out-of-focus lights
// stood far behind the machine. Just enough to feel something is there.
//
//   node scripts/skybox/generate-bokeh-skybox.mjs [outDir]
//
// Writes, in outDir (default: scripts/skybox/out):
//   bokeh-skybox.hdr          the equirectangular Radiance HDR that 3dverse converts into a cubemap
//   bokeh-skybox.png          a preview of the whole panorama
//   bokeh-skybox-view.png     a preview of what a camera looking at the horizon sees
//
// The bokeh are drawn as discs on the sphere of directions, not on the image, so they stay round
// and the panorama has no seam, whichever way it is folded into a cubemap. Seeded: the same file
// every run. Colours are the haze's (`src/components/Haze.tsx`).
// `apply-bokeh-skybox.mjs` uploads it and sets it as the scenes' skybox.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const OUT_DIR = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "out");
const WIDTH = 2048;
const HEIGHT = 1024;
const DEG = Math.PI / 180;

/** The haze's blues (sRGB): its main blue, its lighter top-left glow, its cyan floor glow. */
const PALETTE = [
  { rgb: [31, 110, 255], weight: 0.7 },
  { rgb: [70, 170, 255], weight: 0.22 },
  { rgb: [31, 200, 255], weight: 0.08 },
];

//------------------------------------------------------------------------------
// A small seeded PRNG (mulberry32), so the skybox is reproducible.
let seed = 0x3d5e;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (min, max) => min + (max - min) * random();

const srgbToLinear = (c) => {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const linearToSrgb = (x) =>
  x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;

function pickColor() {
  let r = random();
  const entry = PALETTE.find((p) => (r -= p.weight) < 0) ?? PALETTE[0];
  // A little variation, so no two lights are quite the same blue.
  const jitter = between(0.85, 1.1);
  return entry.rgb.map((c) => srgbToLinear(Math.min(255, c * jitter)));
}

/** The unit direction at a longitude and latitude (radians); y is up. */
function direction(lon, lat) {
  return [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
}

//------------------------------------------------------------------------------
// The lights. Most in a band around the horizon, where a camera orbiting the machine looks; a few
// higher up. Bigger ones are nearer, so more out of focus: dimmer and softer.
const bokeh = [];

function addBokeh({ count, latMin, latMax, radius, intensity, feather }) {
  for (let i = 0; i < count; i++) {
    const r = between(...radius);
    const sizeT = (r - radius[0]) / (radius[1] - radius[0] || 1);
    bokeh.push({
      center: direction(between(-Math.PI, Math.PI), between(latMin, latMax) * DEG),
      radius: r * DEG,
      feather: between(...feather),
      intensity: between(...intensity) * (1 - 0.45 * sizeT),
      color: pickColor(),
    });
  }
}

// Far, small, the crispest (still well out of focus).
addBokeh({ count: 26, latMin: -10, latMax: 20, radius: [2, 3.5], intensity: [0.05, 0.2], feather: [0.65, 0.85] });
// Mid-distance.
addBokeh({ count: 18, latMin: -18, latMax: 30, radius: [4, 7], intensity: [0.03, 0.1], feather: [0.8, 0.95] });
// Near, large and barely there.
addBokeh({ count: 7, latMin: -20, latMax: 40, radius: [10, 16], intensity: [0.012, 0.03], feather: [0.9, 0.98] });

for (const b of bokeh) {
  // Beyond its outer edge, a light adds nothing: skip it by comparing cosines, cheaper than angles.
  b.outer = b.radius * (1 + b.feather);
  b.inner = b.radius * (1 - b.feather);
  b.cosOuter = Math.cos(b.outer);
}

/** A soft-edged disc: full inside, fading out smoothly over its feather. */
function discAt(b, angle) {
  if (angle <= b.inner) return 1;
  const t = (angle - b.inner) / (b.outer - b.inner);
  return 1 - t * t * (3 - 2 * t);
}

function radianceAt(d) {
  let r = 0;
  let g = 0;
  let bl = 0;
  for (const b of bokeh) {
    const cos = d[0] * b.center[0] + d[1] * b.center[1] + d[2] * b.center[2];
    if (cos <= b.cosOuter) continue;
    const k = b.intensity * discAt(b, Math.acos(Math.min(1, cos)));
    r += b.color[0] * k;
    g += b.color[1] * k;
    bl += b.color[2] * k;
  }
  return [r, g, bl];
}

//------------------------------------------------------------------------------
// The panorama: u is the longitude, v the latitude, top row looking straight up.
const pixels = new Float32Array(WIDTH * HEIGHT * 3);
for (let y = 0; y < HEIGHT; y++) {
  const lat = (0.5 - (y + 0.5) / HEIGHT) * Math.PI;
  for (let x = 0; x < WIDTH; x++) {
    const lon = ((x + 0.5) / WIDTH - 0.5) * 2 * Math.PI;
    const [r, g, b] = radianceAt(direction(lon, lat));
    const i = (y * WIDTH + x) * 3;
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
  }
}

/** A camera's view of the horizon, to judge the look: 90° wide, 16:9. */
function renderView(width, height, yaw, pitch) {
  const out = new Float32Array(width * height * 3);
  const tanX = Math.tan(45 * DEG);
  const tanY = (tanX * height) / width;
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = ((2 * (x + 0.5)) / width - 1) * tanX;
      const py = (1 - (2 * (y + 0.5)) / height) * tanY;
      // Pitch about x, then yaw about y.
      let [dx, dy, dz] = [px, py * cp + sp, -py * sp + cp];
      [dx, dz] = [dx * cy + dz * sy, -dx * sy + dz * cy];
      const len = Math.hypot(dx, dy, dz);
      const c = radianceAt([dx / len, dy / len, dz / len]);
      out.set(c, (y * width + x) * 3);
    }
  }
  return out;
}

//------------------------------------------------------------------------------
// Radiance HDR (RGBE), run-length encoded: nearly all of it is black, so it compresses well.
function toRGBE(r, g, b) {
  const max = Math.max(r, g, b);
  if (max < 1e-32) return [0, 0, 0, 0];
  const e = Math.ceil(Math.log2(max) + 1e-9);
  const scale = 256 / 2 ** e;
  return [
    Math.min(255, Math.floor(r * scale)),
    Math.min(255, Math.floor(g * scale)),
    Math.min(255, Math.floor(b * scale)),
    e + 128,
  ];
}

function encodeRunLength(channel, out) {
  let i = 0;
  while (i < channel.length) {
    let run = 1;
    while (i + run < channel.length && run < 127 && channel[i + run] === channel[i]) run++;
    if (run > 2) {
      out.push(128 + run, channel[i]);
      i += run;
      continue;
    }
    // A literal stretch, up to the next run of 3 or more.
    let end = i;
    while (
      end < channel.length &&
      end - i < 128 &&
      !(end + 2 < channel.length && channel[end] === channel[end + 1] && channel[end] === channel[end + 2])
    ) {
      end++;
    }
    out.push(end - i);
    for (let k = i; k < end; k++) out.push(channel[k]);
    i = end;
  }
}

function encodeHDR(data, width, height) {
  const header = `#?RADIANCE\n# 3DVerse VLM: bokeh skybox\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
  const bytes = [];
  const channels = [0, 1, 2, 3].map(() => new Uint8Array(width));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const rgbe = toRGBE(data[i], data[i + 1], data[i + 2]);
      for (let c = 0; c < 4; c++) channels[c][x] = rgbe[c];
    }
    bytes.push(2, 2, width >> 8, width & 255);
    for (const channel of channels) encodeRunLength(channel, bytes);
  }
  return Buffer.concat([Buffer.from(header, "latin1"), Buffer.from(bytes)]);
}

//------------------------------------------------------------------------------
// PNG previews: linear to sRGB, no tone mapping (the values stay well under 1).
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(data, width, height) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width * 3; x++) {
      const v = linearToSrgb(Math.min(1, data[y * width * 3 + x]));
      raw[y * (width * 3 + 1) + 1 + x] = Math.round(v * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "bokeh-skybox.hdr"), encodeHDR(pixels, WIDTH, HEIGHT));
writeFileSync(join(OUT_DIR, "bokeh-skybox.png"), encodePNG(pixels, WIDTH, HEIGHT));
writeFileSync(
  join(OUT_DIR, "bokeh-skybox-view.png"),
  encodePNG(renderView(1280, 720, 30 * DEG, 8 * DEG), 1280, 720),
);
console.log(`${bokeh.length} bokeh → ${join(OUT_DIR, "bokeh-skybox.hdr")}`);
