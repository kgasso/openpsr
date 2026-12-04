// SPDX-License-Identifier: GPL-3.0-or-later
// Draws the app icons (the project's own radio-wave mark, the same shapes as Icon.logo()) into
// web/public/icons. No dependencies: shapes are sampled directly and written as PNG with zlib.
// Run after changing the mark: npm run icons -w web
import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const OUT = new URL("../public/icons/", import.meta.url);

const TEAL = [0x0f, 0x76, 0x6e];
const WHITE = [0xff, 0xff, 0xff];

// The mark, in a 32 x 32 box. Its visual centre is (16, 19).
const HALF = 1.1; // half the stroke width
const ARCS = [10, 6]; // upper half circles around (16, 20)
const DOT = 1.8 + HALF;
const MAST = [22, 28]; // vertical stroke at x = 16

function inMark(x, y) {
  const dx = x - 16;
  const dy = y - 20;
  const d = Math.hypot(dx, dy);
  if (d <= DOT) return true;
  for (const r of ARCS) {
    if (dy <= 0 && Math.abs(d - r) <= HALF) return true;
    if (Math.hypot(Math.abs(dx) - r, dy) <= HALF) return true; // round caps
  }
  return Math.hypot(dx, y - Math.min(MAST[1], Math.max(MAST[0], y))) <= HALF;
}

const RADIUS = 7; // corner radius of the rounded square, in the same units

function inTile(x, y) {
  const cx = Math.min(32 - RADIUS, Math.max(RADIUS, x));
  const cy = Math.min(32 - RADIUS, Math.max(RADIUS, y));
  return Math.hypot(x - cx, y - cy) <= RADIUS;
}

/** RGBA pixels. `bleed` fills the whole square (maskable and Apple icons are cropped by the system). */
function draw(size, { bleed, scale }) {
  const N = 4; // samples per pixel, each way
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let tile = 0;
      let mark = 0;
      for (let sj = 0; sj < N; sj++) {
        for (let si = 0; si < N; si++) {
          const x = ((i + (si + 0.5) / N) / size) * 32;
          const y = ((j + (sj + 0.5) / N) / size) * 32;
          if (!bleed && !inTile(x, y)) continue;
          tile++;
          if (inMark((x - 16) / scale + 16, (y - 16) / scale + 19)) mark++;
        }
      }
      const o = (j * size + i) * 4;
      const white = tile ? mark / tile : 0;
      for (let c = 0; c < 3; c++) px[o + c] = Math.round(TEAL[c] + (WHITE[c] - TEAL[c]) * white);
      px[o + 3] = Math.round((tile / (N * N)) * 255);
    }
  }
  return px;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function png(size, pixels) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1)); // each row starts with filter type 0
  for (let j = 0; j < size; j++) pixels.copy(rows, j * (size * 4 + 1) + 1, j * size * 4, (j + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="${RADIUS}" fill="#0f766e"/>
  <g transform="translate(0 -3)" fill="none" stroke="#fff" stroke-width="${HALF * 2}" stroke-linecap="round">
    <path d="M6 20a10 10 0 0 1 20 0M10 20a6 6 0 0 1 12 0M16 22v6"/>
    <circle cx="16" cy="20" r="1.8" fill="#fff"/>
  </g>
</svg>
`;

mkdirSync(OUT, { recursive: true });
writeFileSync(new URL("icon.svg", OUT), svg);
for (const [name, size, options] of [
  ["icon-192.png", 192, { bleed: false, scale: 1 }],
  ["icon-512.png", 512, { bleed: false, scale: 1 }],
  // Maskable: the mark stays inside the central circle of radius 40% that every mask keeps.
  ["icon-maskable-512.png", 512, { bleed: true, scale: 0.95 }],
  ["apple-touch-icon.png", 180, { bleed: true, scale: 0.95 }],
]) {
  writeFileSync(new URL(name, OUT), png(size, draw(size, options)));
}
