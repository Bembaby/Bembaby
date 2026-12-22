// Draws a spinning black hole out of text, for the top of my profile README.
//   node scripts/black-hole.mjs [outDir]
//
// Every ray is traced backwards from the camera through the curved space around
// a black hole that isn't rotating, so the disk behind it shows up bent over the
// top and under the bottom. Distances are in units of the hole's own radius.
// Each character is then picked by where its ink falls inside its cell, not just
// by how dark it is; scripts/glyphs.json holds that for IBM Plex Mono.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] ?? join(ROOT, "images");

const COLS = 168;
const ROWS = 42;
const SIZE = 8.4; // font size
const CELL = { w: SIZE * 0.6, h: 8.8 };
const FRAMES = 60;
const FPS = 12;
const SUB = { x: 3, y: 4 }; // parts of a character's cell that get matched
const FINE = 2; // rays each way in each part, so the thin ring of light isn't missed

const CAMERA = { distance: 40, elevation: 8.5, roll: -7, halfWidth: 10.6, down: 0.42 };
const DISK = { inner: 3, outer: 9.4 };

// ------------------------------------------------------------- Bending light

const rad = (deg) => (deg * Math.PI) / 180;
const W = COLS * SUB.x;
const H = ROWS * SUB.y;
const RAYS = { x: W * FINE, y: H * FINE };

// Where one ray meets the disk, nearest first. Light can loop round the hole and
// meet it again and again; past the second time it's too thin to draw in text.
function trace(px, py) {
  const e = rad(CAMERA.elevation);
  const roll = rad(CAMERA.roll);
  const pixel = (CAMERA.halfWidth * 2) / (COLS * CELL.w);
  const u0 = ((px + 0.5) / (SUB.x * FINE) - COLS / 2) * CELL.w * pixel;
  const v0 = (ROWS / 2 - (py + 0.5) / (SUB.y * FINE)) * CELL.h * pixel + CAMERA.down;
  const u = u0 * Math.cos(roll) - v0 * Math.sin(roll);
  const v = u0 * Math.sin(roll) + v0 * Math.cos(roll);
  const D = CAMERA.distance;
  // The camera sits at +z, raised by the elevation, looking at the middle.
  let [x, y, z] = [0, D * Math.sin(e), D * Math.cos(e)];
  let [dx, dy, dz] = [u, v * Math.cos(e) - D * Math.sin(e), -v * Math.sin(e) - D * Math.cos(e)];
  const len = Math.hypot(dx, dy, dz);
  dx /= len; dy /= len; dz /= len;
  const h2 = (y * dz - z * dy) ** 2 + (z * dx - x * dz) ** 2 + (x * dy - y * dx) ** 2;
  const hits = [];
  for (let i = 0; i < 1200; i++) {
    const r2 = x * x + y * y + z * z;
    const r = Math.sqrt(r2);
    if (r < 1.01 || (r > D + 1 && x * dx + y * dy + z * dz > 0)) break;
    const step = Math.min(0.045 * r, Math.max(0.02, 0.4 * Math.abs(y) + 0.02));
    const pull = (-1.5 * h2) / (r2 * r2 * r);
    dx += pull * x * step; dy += pull * y * step; dz += pull * z * step;
    const [nx, ny, nz] = [x + dx * step, y + dy * step, z + dz * step];
    if (y * ny < 0) {
      const k = y / (y - ny);
      const [cx, cz] = [x + (nx - x) * k, z + (nz - z) * k];
      const cr = Math.hypot(cx, cz);
      if (cr > DISK.inner && cr < DISK.outer) {
        // Gas coming towards us looks brighter, gas moving away dimmer.
        const speed = Math.sqrt(0.5 / (cr - 1));
        const d = Math.hypot(dx, dy, dz);
        const towards = (speed * (-cz * -dx + cx * -dz)) / (cr * d);
        const shift = Math.sqrt(1 - 1.5 / cr) / (1 - towards);
        hits.push({ r: cr, angle: Math.atan2(cz, cx), shift });
        if (hits.length === 2) break;
      }
    }
    [x, y, z] = [nx, ny, nz];
  }
  return hits;
}

const rays = Array.from({ length: RAYS.x * RAYS.y }, (_, i) => trace(i % RAYS.x, Math.floor(i / RAYS.x)));

// ------------------------------------------------------------------ The disk

function hash(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const ease = (t) => t * t * (3 - 2 * t);
function noise(r, turn, around, seed) {
  const a = (((turn % 1) + 1) % 1) * around;
  const [i, j] = [Math.floor(r), Math.floor(a)];
  const [f, g] = [ease(r - i), ease(a - j)];
  const j1 = (j + 1) % around;
  return (hash(i, j, seed) * (1 - f) + hash(i + 1, j, seed) * f) * (1 - g) + (hash(i, j1, seed) * (1 - f) + hash(i + 1, j1, seed) * f) * g;
}
// Long streaks: fine across the disk, stretched out around it.
const gas = (r, turn, seed) => 0.4 * noise(r * 1.7, turn, 4, seed) + 0.38 * noise(r * 4.2, turn, 7, seed + 1) + 0.22 * noise(r * 9, turn, 13, seed + 2);

// The inside goes round faster than the outside, so one pattern would wind
// itself up for ever. Two copies take turns fading in and out, half a loop
// apart, and the last frame runs straight into the first.
function glow({ r, angle, shift }, time) {
  const spin = (3.4 * (DISK.inner / r) ** 1.5) / (2 * Math.PI);
  let streaks = 0;
  for (const [offset, seed] of [[0, 11], [0.5, 47]]) {
    const t = (time + offset) % 1;
    streaks += (1 - Math.abs(2 * t - 1)) * gas(r, angle / (2 * Math.PI) + spin * (t - 0.5) * 2, seed);
  }
  const contrast = Math.min(1, Math.max(0, (streaks - 0.33) / 0.34));
  const edge = ease(Math.min(1, (r - DISK.inner) / 0.35)) * ease(Math.min(1, (DISK.outer - r) / 3.6));
  const light = edge * (DISK.inner / r) ** 1.05 * (0.1 + 1.1 * contrast) * shift ** 1.7;
  return { light, cover: Math.min(0.92, edge * (0.3 + 0.7 * contrast)) };
}

function brightness(hits, time) {
  let light = 0;
  let through = 1;
  for (const hit of hits) {
    const g = glow(hit, time);
    light += g.light * through;
    through *= 1 - g.cover;
  }
  return (1 - Math.exp(-2.3 * light)) ** 1.35;
}

// ---------------------------------------------------------------- Characters

const ink = JSON.parse(readFileSync(join(ROOT, "scripts", "glyphs.json"), "utf8"));
const total = (list) => list.reduce((a, b) => a + b, 0);
const pickFrom = (chars) => [...chars].map((char) => ({ char, parts: ink[char], sum: total(ink[char]) }));
const SHAPES = pickFrom(" .,:'-_~=+*^/\\|()<>!icvxzsoeaXUO0%8&#$@");
const FULL = 42; // the ink a fully lit part of a cell asks for

function frame(time, last) {
  const lit = new Float32Array(W * H);
  rays.forEach((hits, i) => {
    if (hits.length) lit[Math.floor(Math.floor(i / RAYS.x) / FINE) * W + Math.floor((i % RAYS.x) / FINE)] += brightness(hits, time) / FINE ** 2;
  });
  const want = new Float32Array(SUB.x * SUB.y);
  const cells = Array.from({ length: ROWS * COLS }, (_, cell) => {
    const [col, row] = [cell % COLS, Math.floor(cell / COLS)];
    for (let k = 0; k < want.length; k++) want[k] = FULL * lit[(row * SUB.y + Math.floor(k / SUB.x)) * W + col * SUB.x + (k % SUB.x)];
    const sum = total(want);
    if (sum < 11) return " ";
    // How uneven the light is across the cell decides whether to follow its
    // shape or just match how bright it is overall.
    const mean = sum / want.length;
    const uneven = Math.min(1, Math.sqrt(total(want.map((v) => (v - mean) ** 2)) / want.length) / mean);
    let [best, least, stay] = [" ", Infinity, Infinity];
    for (const { char, parts, sum: weight } of SHAPES) {
      let shape = 0;
      for (let k = 0; k < parts.length; k++) shape += (parts[k] - want[k]) ** 2;
      const m = shape * (0.08 + uneven) + 0.6 * (weight - sum) ** 2 * (1.1 - uneven);
      if (m < least) [least, best] = [m, char];
      if (last && char === last[cell]) stay = m;
    }
    // Keep the old character when it's nearly as good, so still parts hold still.
    return stay < least * 1.15 ? last[cell] : best;
  });
  // A character on its own is a crumb of the thin ring of light, not the disk.
  return cells.map((char, i) => ((cells[i - 1] ?? " ") === " " && (cells[i + 1] ?? " ") === " " ? " " : char));
}

// Run up to the start from the end of the loop first, so the first frame settles
// against the one before it like all the others and the loop has no twitch.
let last;
for (let i = FRAMES - 15; i < FRAMES; i++) last = frame(i / FRAMES, last);
const frames = [];
for (let i = 0; i < FRAMES; i++) frames.push((last = frame(i / FRAMES, last)));

// ----------------------------------------------------------------------- SVG

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const PLEX = readFileSync(join(ROOT, "fonts", "ibm-plex-mono-normal-500.woff2")).toString("base64");
const width = Math.round(COLS * CELL.w);
const height = Math.round(ROWS * CELL.h);

// All the frames sit in one tall column that jumps up a frame at a time.
const strip = frames
  .map((cells, f) =>
    Array.from({ length: ROWS }, (_, row) => {
      const text = cells.slice(row * COLS, (row + 1) * COLS).join("").trimEnd();
      const start = text.length - text.trimStart().length;
      if (!text) return "";
      // The faintest characters are set in a second, quieter grey.
      const shaded = esc(text.trimStart()).replace(/[.,:'_-][ .,:'_-]*/g, (run) => `<tspan>${run}</tspan>`);
      return `<text x="${+(start * CELL.w).toFixed(2)}" y="${+(f * height + (row + 0.79) * CELL.h).toFixed(1)}">${shaded}</text>`;
    }).join(""),
  )
  .join("\n");

const draw = (ink, faint) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="A spinning black hole drawn in text">
<style>
@font-face { font-family: "Plex"; font-weight: 500; src: url(data:font/woff2;base64,${PLEX}) format("woff2"); }
text { font: 500 ${SIZE}px "Plex", monospace; white-space: pre; fill: ${ink}; }
tspan { fill: ${faint}; }
g { animation: spin ${FRAMES / FPS}s steps(${FRAMES}) infinite; }
@keyframes spin { to { transform: translateY(-${height * FRAMES}px); } }
@media (prefers-reduced-motion: reduce) { g { animation: none; } }
</style>
<g>
${strip}
</g>
</svg>
`;

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "black-hole-dark.svg"), draw("#e6edf3", "#7d8590"));
writeFileSync(join(OUT, "black-hole-light.svg"), draw("#1f2328", "#818b98"));
console.log(`${COLS} x ${ROWS} characters, ${FRAMES} frames, ${width} x ${height}`);
