// Draws one moment of the black hole onto a canvas. render.mjs runs this in a
// browser, once for every frame.
//
// Light bends around the hole the way it would around a real one that isn't
// spinning, which is why the far side of the disk shows up arched over the top.
// Distances are in units of the hole's own radius, and angles on the disk start
// at the right and come round the front first.

const VIEW = { w: 880, h: 408 };
const LOOP = 16; // seconds until it all repeats
const CAMERA = { distance: 21, zoom: 37.5 }; // zoom is pixels per unit at the hole
const DISK = { inner: 3, outer: 9.6 };
const RINGS = 6;
const SPIN = 0.5; // radians a second at the inside of the disk
const TYPE = { size: 8.8, advance: 0.6 }; // size at the hole's distance

const THEMES = {
  dark: {
    paper: "#0d1117",
    // From the gas moving away from us to the gas coming at us.
    heat: ["#5a3fc4", "#7052dc", "#8566f0", "#9a7bfd", "#ab8fff", "#baa2ff", "#c8b4ff", "#d5c6ff", "#e2d7ff", "#eee7ff", "#f8f4ff", "#ffffff"],
    gas: 0.34,
    bloom: 0.75,
    halo: true,
    stars: "#ddd6fe",
  },
  light: {
    paper: "#ffffff",
    heat: ["#9c88e6", "#8f79e0", "#826ad9", "#765bd1", "#6a4dc7", "#5e40ba", "#5234a9", "#462a95", "#3a207f", "#2e1868", "#221150", "#170b38"],
    gas: 0.16,
    bloom: 0,
    halo: false,
    stars: "#a99fc9",
  },
};

const TAU = Math.PI * 2;
const rad = (deg) => (deg * Math.PI) / 180;
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const ease = (t) => ((t) => t * t * (3 - 2 * t))(clamp(t));
const mod = (a, b) => ((a % b) + b) % b;

// The camera drifts round a small loop, so the near and far sides slide past
// each other and it reads as something with depth.
function cameraAt(time) {
  const t = (time / LOOP) * TAU;
  const [elevation, roll] = [rad(14.8 + 1.2 * Math.sin(t)), rad(-6 + 2.4 * Math.cos(t))];
  return {
    time,
    x: VIEW.w / 2 + 3 * Math.cos(t),
    y: 207 - Math.sin(t),
    sinE: Math.sin(elevation),
    cosE: Math.cos(elevation),
    sinR: Math.sin(roll),
    cosR: Math.cos(roll),
  };
}

// ------------------------------------------------------------- Bending light

// Light stays in one flat plane, so a ray only needs following in two numbers:
// how far round the hole it has gone, and one over its distance from it. Each
// row here lists the distance at even steps of the first, for a ray that leaves
// the camera at some angle from the middle of the picture. Once a ray has fallen
// in its distance is 0, and once it has got away it's Infinity.
const TURN = 0.02;
const STEPS = 420;
const RAYS = 6000;
const WIDEST = 0.62; // the furthest any ray points from the middle, in radians
const alphaOf = (i) => ((i + 0.5) / RAYS) * WIDEST;
const reached = new Float32Array(RAYS * STEPS);
let shadow = 0; // the widest ray that falls in
for (let i = 0; i < RAYS; i++) {
  let u = 1 / CAMERA.distance;
  let v = 1 / (Math.tan(alphaOf(i)) * CAMERA.distance);
  const pull = (u) => -u + 1.5 * u * u;
  let k = 0;
  for (; k < STEPS && u > 0 && u < 1; k++) {
    reached[i * STEPS + k] = 1 / u;
    const [k1, l1] = [v, pull(u)];
    const [k2, l2] = [v + (l1 * TURN) / 2, pull(u + (k1 * TURN) / 2)];
    const [k3, l3] = [v + (l2 * TURN) / 2, pull(u + (k2 * TURN) / 2)];
    const [k4, l4] = [v + l3 * TURN, pull(u + k3 * TURN)];
    u += ((k1 + 2 * k2 + 2 * k3 + k4) * TURN) / 6;
    v += ((l1 + 2 * l2 + 2 * l3 + l4) * TURN) / 6;
  }
  if (u >= 1) shadow = i;
  reached.fill(u >= 1 ? 0 : Infinity, i * STEPS + k, (i + 1) * STEPS);
}
function reach(i, turn) {
  const at = turn / TURN;
  const k = Math.floor(at);
  if (k + 1 >= STEPS) return Infinity;
  const [a, b] = [reached[i * STEPS + k], reached[i * STEPS + k + 1]];
  return b === 0 || b === Infinity ? b : a + (b - a) * (at - k);
}
const HOLE = Math.tan(alphaOf(shadow)) * CAMERA.distance * CAMERA.zoom;

function project(cam, out, across, up) {
  const size = Math.hypot(across, up) || 1;
  const [x, y] = [(across / size) * out, (up / size) * out];
  return [cam.x + x * cam.cosR - y * cam.sinR, cam.y - (x * cam.sinR + y * cam.cosR)];
}

// Where a point on the disk shows up in the picture: find the ray that has come
// down to its distance by the time it has gone far enough round to meet it.
function seen(cam, r, angle) {
  const turn = Math.acos(Math.sin(angle) * cam.cosE);
  let [low, high] = [0, RAYS - 1];
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (reach(mid, turn) < r) low = mid;
    else high = mid;
  }
  const [a, b] = [reach(low, turn), reach(high, turn)];
  const alpha = alphaOf(low + (a > 0 && b < Infinity ? (r - a) / (b - a) : 1));
  return project(cam, Math.tan(alpha) * CAMERA.distance * CAMERA.zoom, Math.cos(angle), -Math.sin(angle) * cam.sinE);
}
const near = (cam, r, angle) => CAMERA.distance / (CAMERA.distance - r * Math.sin(angle) * cam.cosE); // how much bigger things look there

// Gas coming towards us looks brighter and hotter, gas moving away dimmer and
// redder, and all of it redder for having climbed away from the hole.
function shift(r, across) {
  const speed = Math.sqrt(0.5 / (r - 1));
  return Math.sqrt(1 - 1.5 / r) / (1 - speed * across * 0.977);
}
const heatOf = (r, across) => (shift(r, across) * Math.sqrt(DISK.inner / r) - 0.2) / 1.05;
const orbit = (r) => SPIN * (DISK.inner / r) ** 1.5; // radians a second

// ------------------------------------------------------------------ The waves

// Two spiral arms wind into the hole for ever, and every merge sends a shock
// back out through the disk. Both light up the gas and lift what's floating on it.
const arms = (r, angle, time) => Math.cos(2 * angle + 7.5 * Math.log(r) + (time / LOOP) * TAU * 4);
function shock(r, time) {
  const every = LOOP / latest.length;
  const since = mod(time - 0.8 * every, every);
  const front = DISK.inner - 0.6 + since * 3.4;
  return Math.exp(-(((r - front) / 0.55) ** 2)) * ease(since / 0.2) * ease((3 - since) / 2);
}
function floating(cam, r, angle) {
  const [x, y] = seen(cam, r, angle);
  const swell = Math.sin(2 * angle + 0.35 * r + (cam.time / LOOP) * TAU * 3);
  const lift = 0.13 * (r / 6) * swell + 0.1 * shock(r, cam.time);
  return [x, y - lift * CAMERA.zoom * near(cam, r, angle)];
}

// -------------------------------------------------------------------- Colours

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
for (const theme of Object.values(THEMES)) {
  const ramp = theme.heat.map(rgb);
  theme.table = Array.from({ length: 256 }, (_, i) => {
    const at = (i / 255.01) * (ramp.length - 1);
    const [a, b] = [ramp[Math.floor(at)], ramp[Math.floor(at) + 1]];
    return a.map((v, k) => v + (b[k] - v) * (at % 1));
  });
}
// In light mode, whatever crosses in front of the hole is lit like it is in dark
// mode, or it would be dark ink on black.
const over = (theme, cam, x, y) => (Math.hypot(x - cam.x, y - cam.y) < HOLE ? THEMES.dark : theme);
const colour = (theme, heat) => theme.table[Math.round(clamp(heat) * 255)];
const css = (theme, heat, alpha) => {
  const [r, g, b] = colour(theme, heat);
  return `rgba(${r | 0},${g | 0},${b | 0},${alpha.toFixed(3)})`;
};

// --------------------------------------------------------------------- Setup

function hash(x, y, seed = 0) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// "sveltejs/svelte" says the same thing twice, "mdn/data" doesn't.
function short(name) {
  const [owner, repo] = name.split("/");
  const [a, b] = [owner, repo].map((part) => part.toLowerCase().replace(/[^a-z0-9]/g, ""));
  return a.includes(b) || b.includes(a) ? repo : name;
}

let days, rings, latest;

function setup(data) {
  latest = data.latest;

  // How bright each day is, a week to a row. Counts run from none to hundreds, so
  // this goes by how many digits they have, not the count itself.
  const busiest = Math.log1p(Math.max(1, ...data.weeks.flat()));
  days = data.weeks.map((week) => Array.from({ length: 7 }, (_, d) => Math.log1p(week[d] ?? 0) / busiest));

  // Deal the projects out from the outside, where the writing is biggest. It goes
  // round exactly once a loop, so the faster rings further in need more of it.
  const radii = Array.from({ length: RINGS }, (_, i) => 5.5 + 3.85 * (i / (RINGS - 1)) ** 0.95).reverse();
  const words = data.projects.map(({ name, pulls }) => [
    ...[...short(name)].map((char) => ({ char, dim: false })),
    ...[...` #${pulls.at(-1)}${pulls.length > 1 ? ` +${pulls.length - 1}` : ""}   `].map((char) => ({ char, dim: true })),
  ]);
  const share = radii.map((r) => (r * orbit(r)) / near(cameraAt(0), r, Math.PI / 2));
  const [all, letters] = [share.reduce((a, b) => a + b), words.reduce((sum, word) => sum + word.length, 0)];
  rings = radii.map((r) => ({ r, text: [] }));
  let [i, used, limit] = [0, 0, (share[0] / all) * letters];
  for (const word of words) {
    if (used + word.length / 2 > limit && i < RINGS - 1) limit += (share[++i] / all) * letters;
    rings[i].text.push(...word);
    used += word.length;
  }
}

// ------------------------------------------------------------------- The gas

function noise(r, turn, around, seed) {
  const a = mod(turn, 1) * around;
  const [i, j] = [Math.floor(r), Math.floor(a)];
  const [f, g] = [ease(r - i), ease(a - j)];
  const j1 = (j + 1) % around;
  return (hash(i, j, seed) * (1 - f) + hash(i + 1, j, seed) * f) * (1 - g) + (hash(i, j1, seed) * (1 - f) + hash(i + 1, j1, seed) * f) * g;
}
// The gas is my contribution graph wound round the hole: a ring for every week,
// with this week on the inside, and a patch for every day, brighter the more I
// did. A bit of finer grain on top makes it look like it's flowing.
function graph(r, turn) {
  const week = clamp((r - DISK.inner) / (DISK.outer - DISK.inner), 0, 0.9999) * (days.length - 1);
  const w = Math.floor(week);
  const day = mod(turn + w * 0.38197, 1) * 7;
  const next = mod(turn + (w + 1) * 0.38197, 1) * 7;
  const on = (row, at) => row[Math.floor(at)] + (row[(Math.floor(at) + 1) % 7] - row[Math.floor(at)]) * ease(at % 1);
  return on(days[w], day) + (on(days[w + 1], next) - on(days[w], day)) * ease(week - w);
}
const texture = (r, turn, seed) => 0.62 * graph(r, turn) ** 1.4 + 0.24 * noise(r * 2.2, turn, 5, seed) + 0.14 * noise(r * 9, turn, 17, seed + 1);

// The inside goes round faster than the outside, so one pattern would wind
// itself up for ever. Two copies take turns fading in and out, half a loop
// apart, and the end of the loop runs straight into the start.
const COPIES = [[0, 11], [0.5, 47]];
const life = (time, offset) => {
  const t = mod(time / LOOP + offset, 1);
  return { age: (t - 0.5) * LOOP, strength: Math.sin(Math.PI * t) ** 2 };
};

// How much light the gas gives off along one line of sight, how hot it looks, and
// where on the disk most of it comes from.
function gasAt(cam, time, copies, px, py) {
  const [sx, sy] = [px - cam.x, cam.y - py];
  const [x, y] = [sx * cam.cosR + sy * cam.sinR, -sx * cam.sinR + sy * cam.cosR];
  const size = Math.hypot(x, y) || 1;
  const ray = Math.min(RAYS - 1, Math.floor((Math.atan(size / (CAMERA.distance * CAMERA.zoom)) / WIDEST) * RAYS));
  let [light, hot, through, most, from] = [0, 0, 1, 0, 0];
  // It meets the plane of the disk every half turn. The first two are the disk
  // itself and its underside; any after that are too thin to see.
  let turn = Math.atan2(cam.sinE, (-y / size) * cam.cosE);
  for (let times = 0; times < 2; times++, turn += Math.PI) {
    if (times && size < HOLE * 1.14) break; // the ring of light covers the underside here
    const r = reach(ray, turn);
    if (!(r > DISK.inner && r < DISK.outer)) continue;
    const towards = Math.cos(turn) * cam.cosE - Math.sin(turn) * (y / size) * cam.sinE;
    const angle = Math.atan2(towards, Math.sin(turn) * (x / size));
    let pattern = 0;
    for (const { age, strength, seed } of copies) pattern += strength * texture(r, (angle - orbit(r) * age) / TAU, seed);
    const contrast = clamp((pattern - 0.14) / 0.42);
    const edge = ease((r - DISK.inner) / 0.3) * ease((DISK.outer - r) / 3.4);
    const across = Math.cos(angle);
    const wave = 0.5 + 0.5 * arms(r, angle, time);
    const jolt = shock(r, time);
    const g = edge * through * (DISK.inner / r) ** 0.8 * (0.1 + 0.34 * contrast + 1.9 * wave ** 3 * (0.35 + 0.65 * contrast) + 1.3 * jolt) * shift(r, across) ** 1.8;
    light += g;
    hot += g * (heatOf(r, across) + 0.14 * (wave - 0.5) + 0.2 * jolt);
    if (g > most) [most, from] = [g, r];
    through *= 1 - edge * (0.35 + 0.4 * contrast);
  }
  return { light, heat: light ? hot / light : 0, r: from };
}

// A soft glow for the characters to sit in.
const GLOW = { w: 330, h: 153 };
const glow = Array(GLOW.w * GLOW.h);

// The gas itself is drawn in text, on a grid that never moves. Dim gas gets light
// characters and bright gas heavy ones, and in between they lean the way it flows.
const GRID = { size: 8.8, w: 8.8 * 0.6, h: 8.5 };
GRID.cols = Math.floor(VIEW.w / GRID.w);
GRID.rows = Math.floor(VIEW.h / GRID.h);
const LEAN = ["-", "\\", "|", "/"];
const RAMP = [[0.07, "."], [0.14, ":"], [0.23, null], [0.4, "+"], [0.52, "*"], [0.64, "#"], [0.77, "%"], [0.88, "@"]];
let cells = [];

function traceGas(cam, time) {
  const copies = COPIES.map(([offset, seed]) => ({ ...life(time, offset), seed }));
  const scale = VIEW.w / GLOW.w;
  for (let i = 0; i < glow.length; i++) glow[i] = gasAt(cam, time, copies, ((i % GLOW.w) + 0.5) * scale, (Math.floor(i / GLOW.w) + 0.5) * scale);

  cells = [];
  for (let row = 0; row < GRID.rows; row++) {
    for (let col = 0; col < GRID.cols; col++) {
      const [x, y] = [(col + 0.5) * GRID.w, (row + 0.5) * GRID.h];
      const [a, b, c, d] = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => gasAt(cam, time, copies, x + (dx * GRID.w) / 4, y + (dy * GRID.h) / 4));
      const light = (a.light + b.light + c.light + d.light) / 4;
      const far = Math.hypot(x - cam.x, y - cam.y) / HOLE;
      if (far < 1 && light < 0.05) {
        // Inside the hole, the same spiral goes on down for ever.
        const deep = Math.cos(3 * Math.atan2(y - cam.y, x - cam.x) - 8 * Math.log(far + 0.03) - (time / LOOP) * TAU * 6);
        const dim = ease((deep + 0.1) / 1.1) * ease((0.96 - far) / 0.22) * ease((far - 0.05) / 0.25);
        if (dim > 0.08) cells.push({ x, y, char: ".:-+*"[Math.min(4, Math.floor(dim * 5))], heat: 0.02 + 0.26 * dim, alpha: 0.62 * dim });
        continue;
      }
      const bright = (1 - Math.exp(-1.25 * light)) ** 0.9;
      if (bright < RAMP[0][0]) continue;
      // Gas flows along a line of equal distance from the hole.
      const slope = Math.atan2(-(b.r - a.r) / GRID.w, (d.r - c.r) / GRID.h);
      const lean = LEAN[mod(Math.round(slope / (Math.PI / 4)), 4)];
      const heat = (a.heat * a.light + b.heat * b.light + c.heat * c.light + d.heat * d.light) / (4 * light);
      const alpha = clamp(0.3 + 0.85 * bright);
      // Each character fades into the next one up, so nothing flickers.
      const i = RAMP.findLastIndex(([from]) => bright >= from);
      const next = RAMP[i + 1] ? ease((bright - RAMP[i + 1][0] + 0.035) / 0.035) : 0;
      if (next < 1) cells.push({ x, y, char: RAMP[i][1] ?? lean, heat, alpha: alpha * (1 - next) * (i ? 1 : ease((bright - RAMP[0][0]) / 0.03)) });
      if (next > 0) cells.push({ x, y, char: RAMP[i + 1][1] ?? lean, heat, alpha: alpha * next });
    }
  }
}

// --------------------------------------------------------------- The writing

// The front half of a ring, left to right, with how many letters fit up to each
// point. Things further away are smaller, so more of them fit.
function frontOf(cam, r) {
  const points = [];
  for (let k = 0; k <= 160; k++) {
    const angle = Math.PI * (1 - k / 160);
    const [x, y] = floating(cam, r, angle);
    const size = TYPE.size * near(cam, r, angle);
    const last = points.at(-1);
    points.push({ x, y, angle, size, at: last ? last.at + Math.hypot(x - last.x, y - last.y) / (size * TYPE.advance) : 0 });
  }
  const middle = points[80].at;
  for (const p of points) p.at -= middle;
  return points;
}

function letter(ctx, theme, { char, x, y, slope, size, warmth, alpha }) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(slope);
  ctx.font = `500 ${size.toFixed(2)}px Plex`;
  if (theme.halo) {
    // A dark edge keeps it readable over bright gas.
    ctx.strokeStyle = `rgba(8, 5, 8, ${(0.5 * alpha ** 2).toFixed(3)})`;
    ctx.lineWidth = size * 0.26;
    ctx.strokeText(char, 0, 0);
  }
  ctx.fillStyle = css(theme, warmth, alpha);
  ctx.fillText(char, 0, 0);
  ctx.restore();
}

// Names form out of the gas on the right, come round the front and break up again.
function lettersOn(cam, time, { r, text }) {
  const letters = [];
  const points = frontOf(cam, r);
  const moved = Math.round(r * 137.5) - (time / LOOP) * text.length;
  let k = 0;
  for (let i = Math.ceil(points[0].at - moved); i + moved < points.at(-1).at; i++) {
    const { char, dim } = text[mod(i, text.length)];
    if (char === " ") continue;
    while (points[k + 1].at < i + moved) k++;
    const [a, b] = [points[k], points[k + 1]];
    const f = (i + moved - a.at) / (b.at - a.at);
    const mix = (key) => a[key] + (b[key] - a[key]) * f;
    const across = Math.cos(mix("angle"));
    const warmth = heatOf(r, across);
    const formed = ease((1 - Math.abs(across)) / 0.17);
    const alpha = formed * (dim ? 0.68 : 1) * clamp(0.8 + 0.5 * warmth);
    if (formed > 0.01) letters.push({ char, x: mix("x"), y: mix("y"), slope: Math.atan2(b.y - a.y, b.x - a.x), size: mix("size"), warmth: warmth + 0.2, alpha, formed });
  }
  return letters;
}

// ----------------------------------------------------------------- Falling in

// Inside the disk there's nothing left to orbit, so the latest merges drop. The
// front of each one is pulled harder than the back, and it stretches as it goes.
function plunge(cam) {
  const points = [];
  for (let k = 0; k <= 90; k++) {
    const r = 1.02 + (DISK.inner - 1.3) * (1 - (k / 90) ** 1.9);
    const [x, y] = seen(cam, r, (0.97 * (k / 90) - 0.06) * Math.PI);
    const last = points.at(-1);
    points.push({ x, y, at: last ? last.at + Math.hypot(x - last.x, y - last.y) : 0 });
  }
  return points;
}

function lettersFalling(cam, time) {
  const letters = [];
  const path = plunge(cam);
  const length = path.at(-1).at;
  const every = LOOP / latest.length;
  const size = 10.4;
  latest.forEach(({ name, number }, i) => {
    const text = [...`${short(name)} #${number}`];
    const t = mod(time - i * every, LOOP) / (every * 1.25);
    const head = (length * 0.72 + text.length * size * TYPE.advance) * (0.75 * t + 0.25 * t * t);
    text.forEach((char, k) => {
      const calm = head - k * size * TYPE.advance; // how far along it would be without the stretching
      const at = calm * (1 + 0.55 * (calm / length) ** 2);
      if (char === " " || calm <= 0 || at >= length) return;
      const b = path.findIndex((point) => point.at > at);
      const [from, to] = [path[b - 1], path[b]];
      const f = (at - from.at) / (to.at - from.at);
      const p = at / length;
      // Its light reddens and goes out as it nears the hole, and never quite gets away.
      const alpha = ease(p / 0.12) * ease((0.95 - p) / 0.36);
      if (alpha < 0.01) return;
      const slope = Math.atan2(from.y - to.y, from.x - to.x);
      letters.push({ char, x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f, slope, size: size * (1 - 0.15 * p), warmth: 0.76 - 0.62 * p ** 1.4, alpha, formed: alpha });
    });
  });
  return letters;
}

// The ring of light round the hole flares as each one goes in.
function drawRim(ctx, theme, cam, time) {
  const every = LOOP / latest.length;
  const since = mod(time - 0.75 * every, every);
  const flare = Math.exp(-since * 1.3) * ease(since / 0.25);
  const [tilt, gap] = [-Math.asin(cam.sinR), rad(8)];
  const stroke = ctx.createLinearGradient(cam.x - HOLE, 0, cam.x + HOLE, 0);
  for (const x of [-1, -0.5, 0, 0.5, 1]) stroke.addColorStop(x / 2 + 0.5, css(theme, 0.42 + 0.3 * x + 0.15 * flare, clamp(0.7 + 0.25 * x + 0.3 * flare)));
  ctx.strokeStyle = stroke;
  ctx.lineCap = "round";
  for (let k = 0; k < 12; k++) {
    ctx.globalAlpha = k ? (0.035 + 0.11 * flare) * (1 - k / 12) : 1;
    ctx.lineWidth = 1.4 + 0.8 * flare + k * 1.3;
    ctx.beginPath();
    ctx.arc(cam.x, cam.y, HOLE + 0.8, Math.PI + tilt - gap, tilt + gap);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// ------------------------------------------------------------------ The stars

// The hole's gravity pushes starlight outwards, so as the camera moves the stars
// slide round it instead of going behind.
function drawStars(ctx, theme, cam) {
  const bend = Math.sqrt(2 / CAMERA.distance) * CAMERA.distance * CAMERA.zoom;
  ctx.fillStyle = theme.stars;
  for (let i = 0; i < 90; i++) {
    const [x, y] = [(hash(i, 4) - 0.5) * VIEW.w * 1.1 + (cam.x - VIEW.w / 2) * 7, (hash(i, 5) - 0.5) * VIEW.h * 1.2 + (cam.sinE - 0.255) * 600];
    const from = Math.hypot(x, y) || 1;
    const to = (from + Math.sqrt(from ** 2 + 0.6 * bend ** 2)) / 2;
    ctx.globalAlpha = 0.25 + 0.65 * hash(i, 9);
    ctx.beginPath();
    ctx.arc(cam.x + (x / from) * to, cam.y + (y / from) * to, 0.4 + 0.75 * hash(i, 8) ** 4, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ------------------------------------------------------------------ All of it

const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
const glowCanvas = canvas(GLOW.w, GLOW.h);
const text = canvas(1, 1);

// The gas as characters, thinned out wherever there's a name to read.
function drawCells(target, theme, cam, letters) {
  const scale = target.width / VIEW.w;
  Object.assign(text, { width: target.width, height: target.height });
  const ctx = text.getContext("2d");
  ctx.scale(scale, scale);
  ctx.font = `500 ${GRID.size}px Plex`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const { x, y, char, heat, alpha } of cells) {
    ctx.fillStyle = css(over(theme, cam, x, y), heat, alpha);
    ctx.fillText(char, x, y);
  }
  ctx.globalCompositeOperation = "destination-out";
  for (const { x, y, slope, size, formed } of letters) {
    ctx.globalAlpha = 0.93 * formed;
    ctx.beginPath();
    ctx.arc(x + size * (0.3 * Math.cos(slope) + 0.3 * Math.sin(slope)), y + size * (0.3 * Math.sin(slope) - 0.3 * Math.cos(slope)), size * 0.68, 0, TAU);
    ctx.fill();
  }
  target.getContext("2d").drawImage(text, 0, 0, VIEW.w, VIEW.h);
}

function draw(target, themeName, cam, time) {
  const theme = THEMES[themeName];
  const scale = target.width / VIEW.w;
  const ctx = target.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, target.width, target.height);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingQuality = "high";

  drawStars(ctx, theme, cam);
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.arc(cam.x, cam.y, HOLE, 0, TAU);
  ctx.fill();
  drawRim(ctx, theme, cam, time);

  const small = glowCanvas.getContext("2d");
  const image = small.createImageData(GLOW.w, GLOW.h);
  glow.forEach(({ light, heat }, i) => {
    if (!light) return;
    const lit = over(theme, cam, (((i % GLOW.w) + 0.5) * VIEW.w) / GLOW.w, ((Math.floor(i / GLOW.w) + 0.5) * VIEW.h) / GLOW.h);
    image.data.set([...colour(lit, heat), 255 * lit.gas * (1 - Math.exp(-light))], i * 4);
  });
  small.putImageData(image, 0, 0);
  ctx.drawImage(glowCanvas, 0, 0, VIEW.w, VIEW.h);

  const letters = rings.flatMap((ring) => lettersOn(cam, time, ring));
  const falling = lettersFalling(cam, time);
  drawCells(target, theme, cam, [...letters, ...falling]);
  for (const l of falling) letter(ctx, { ...THEMES.dark, halo: false }, l);
  for (const l of letters.reverse()) letter(ctx, over(theme, cam, l.x, l.y), l);

  // Whatever is bright bleeds a little light into everything around it.
  if (theme.bloom) {
    const copy = canvas(target.width / 4, target.height / 4);
    const bright = copy.getContext("2d");
    bright.filter = "brightness(1.15) contrast(1.35)";
    bright.drawImage(target, 0, 0, copy.width, copy.height);
    ctx.globalCompositeOperation = "screen";
    for (const [size, amount] of [[3, 0.35], [14, 0.6]]) {
      ctx.globalAlpha = theme.bloom * amount;
      ctx.filter = `blur(${size * scale}px)`;
      ctx.drawImage(copy, 0, 0, VIEW.w, VIEW.h);
    }
    ctx.filter = "none";
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
}

function drawFrame(targets, time) {
  const cam = cameraAt(time);
  traceGas(cam, time);
  for (const [name, target] of Object.entries(targets)) draw(target, name, cam, time);
}
