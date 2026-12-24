// Draws one moment of the black hole onto a canvas. render.mjs runs this in a
// browser, once for every frame.
//
// Light bends around the hole the way it would around a real one that isn't
// spinning, which is why the far side of the disk shows up arched over the top.
// Distances are in units of the hole's own radius, and angles on the disk start
// at the right and come round the front first.

const VIEW = { w: 880, h: 408 };
const LOOP = 24; // seconds until it all repeats
const CAMERA = { distance: 21, zoom: 37.5 }; // zoom is pixels per unit at the hole
const DISK = { inner: 3, outer: 9.6 };
const RINGS = 10;
const SPIN = 0.5; // radians a second at the inside of the disk
const TYPE = { front: 8.5, back: 6.7, advance: 0.6 }; // font sizes at the hole's distance

const THEMES = {
  dark: {
    paper: "#0d1117",
    // From the gas moving away from us to the gas coming at us.
    heat: ["#5a3fc4", "#7052dc", "#8566f0", "#9a7bfd", "#ab8fff", "#baa2ff", "#c8b4ff", "#d5c6ff", "#e2d7ff", "#eee7ff", "#f8f4ff", "#ffffff"],
    gas: 0.9,
    bloom: 0.75,
    halo: true,
    stars: "#ddd6fe",
  },
  light: {
    paper: "#ffffff",
    heat: ["#9c88e6", "#8f79e0", "#826ad9", "#765bd1", "#6a4dc7", "#5e40ba", "#5234a9", "#462a95", "#3a207f", "#2e1868", "#221150", "#170b38"],
    gas: 0.6,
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
  const [elevation, roll] = [rad(13.1 + 1.8 * Math.sin(t)), rad(-6 + 1.6 * Math.cos(t))];
  return {
    x: VIEW.w / 2 + 3 * Math.cos(t),
    y: 217 - Math.sin(t),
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

let weeks, rings, latest, brightness;

function setup(data) {
  weeks = data.weeks;
  latest = data.latest;

  // How bright each week's part of the disk is. Counts run from none to nearly a
  // thousand, so this goes by how many digits they have, not the count itself.
  const totals = weeks.map((days) => days.reduce((a, b) => a + b, 0));
  const busiest = Math.log1p(Math.max(1, ...totals));
  const levels = totals.map((count) => 0.3 + 0.7 * (Math.log1p(count) / busiest) ** 1.5);
  brightness = Float32Array.from({ length: 512 }, (_, k) => {
    const at = Math.min(weeks.length - 1.001, (k / 511) * (weeks.length - 1));
    const i = Math.floor(at);
    return levels[i] + (levels[i + 1] - levels[i]) * ease(at - i);
  });

  // Deal the projects out from the outside, where the writing is biggest. It goes
  // round exactly once a loop, so the faster rings further in need more of it.
  const radii = Array.from({ length: RINGS }, (_, i) => DISK.inner + 0.25 + (DISK.outer - DISK.inner - 0.4) * (i / (RINGS - 1)) ** 0.92).reverse();
  const words = data.projects.map(({ name, pulls }) => [
    ...[...name].map((char) => ({ char, dim: false })),
    ...[...` ${pulls.map((p) => `#${p}`).join(" ")}   `].map((char) => ({ char, dim: true })),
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
// Long streaks: fine across the disk, stretched out around it.
const streaks = (r, turn, seed) =>
  0.36 * noise(r * 1.9, turn, 5, seed) + 0.32 * noise(r * 5, turn, 9, seed + 1) + 0.2 * noise(r * 12, turn, 17, seed + 2) + 0.12 * noise(r * 26, turn, 31, seed + 3);

// The inside goes round faster than the outside, so one pattern would wind
// itself up for ever. Two copies take turns fading in and out, half a loop
// apart, and the end of the loop runs straight into the start.
const COPIES = [[0, 11], [0.5, 47]];
const life = (time, offset) => {
  const t = mod(time / LOOP + offset, 1);
  return { age: (t - 0.5) * LOOP, strength: Math.sin(Math.PI * t) ** 2 };
};

const GAS = { w: 1320, h: 612 };
const light = new Float32Array(GAS.w * GAS.h);
const heat = new Float32Array(GAS.w * GAS.h);

function traceGas(cam, time) {
  const copies = COPIES.map(([offset, seed]) => ({ ...life(time, offset), seed }));
  const scale = VIEW.w / GAS.w;
  for (let i = 0; i < light.length; i++) {
    const [sx, sy] = [((i % GAS.w) + 0.5) * scale - cam.x, cam.y - (Math.floor(i / GAS.w) + 0.5) * scale];
    const [x, y] = [sx * cam.cosR + sy * cam.sinR, -sx * cam.sinR + sy * cam.cosR];
    const size = Math.hypot(x, y) || 1;
    const ray = Math.min(RAYS - 1, Math.floor((Math.atan(size / (CAMERA.distance * CAMERA.zoom)) / WIDEST) * RAYS));
    let [sum, hot, through] = [0, 0, 1];
    // It meets the plane of the disk every half turn. The first two are the disk
    // itself and its underside; any after that are too thin to see.
    let turn = Math.atan2(cam.sinE, (-y / size) * cam.cosE);
    for (let times = 0; times < 2; times++, turn += Math.PI) {
      const r = reach(ray, turn);
      if (!(r > DISK.inner && r < DISK.outer)) continue;
      const towards = Math.cos(turn) * cam.cosE - Math.sin(turn) * (y / size) * cam.sinE;
      const angle = Math.atan2(towards, Math.sin(turn) * (x / size));
      let pattern = 0;
      for (const { age, strength, seed } of copies) pattern += strength * streaks(r, (angle - orbit(r) * age) / TAU, seed);
      const contrast = clamp((pattern - 0.3) / 0.4);
      const edge = ease((r - DISK.inner) / 0.3) * ease((DISK.outer - r) / 4.6);
      const across = Math.cos(angle);
      const week = brightness[Math.floor(((r - DISK.inner) / (DISK.outer - DISK.inner)) * 511)];
      const g = edge * through * (DISK.inner / r) * week * (0.22 + 1.25 * contrast ** 1.5) * shift(r, across) ** 2;
      sum += g;
      hot += g * (heatOf(r, across) + 0.12 * (contrast - 0.5));
      through *= 1 - edge * (0.35 + 0.5 * contrast);
    }
    light[i] = sum;
    heat[i] = sum ? hot / sum : 0;
  }
}

// --------------------------------------------------------------- The writing

// The picture of half a ring, left to right, with how many letters fit up to
// each point. Things further away are smaller, so more of them fit.
function halfRing(cam, r, side) {
  const points = [];
  for (let k = 0; k <= 160; k++) {
    const angle = (side === "front" ? 1 : -1) * Math.PI * (1 - k / 160);
    const [x, y] = seen(cam, r, angle);
    const size = TYPE[side] * near(cam, r, angle);
    const last = points.at(-1);
    points.push({ x, y, angle, size, at: last ? last.at + Math.hypot(x - last.x, y - last.y) / (size * TYPE.advance) : 0 });
  }
  const middle = points[80].at;
  for (const p of points) p.at -= middle;
  return points;
}

function letter(ctx, theme, char, x, y, slope, size, warmth, alpha) {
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

function writeRing(ctx, theme, cam, time, { r, text }, side) {
  const points = halfRing(cam, r, side);
  // The front comes round from the right, and the back goes the other way.
  const moved = (side === "front" ? -1 : 1) * (time / LOOP) * text.length + Math.round(r * 137.5);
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
    const alpha = (side === "back" ? 0.85 : 1) * (dim ? 0.66 : 1) * ease((1 - Math.abs(across)) / 0.17) * clamp(0.66 + 0.6 * warmth);
    if (alpha < 0.01) continue;
    const [x, y] = [mix("x"), mix("y")];
    letter(ctx, over(theme, cam, x, y), char, x, y, Math.atan2(b.y - a.y, b.x - a.x), mix("size"), warmth, alpha);
  }
}

// ---------------------------------------------------------------- The commits

// Each week is an orbit and each day is a streak on it, longer the more I did.
function drawCommits(ctx, theme, cam, time) {
  const busiest = Math.log1p(Math.max(1, ...weeks.flat()));
  ctx.lineCap = "butt";
  weeks.forEach((days, w) => {
    const r = DISK.inner + 0.06 + ((DISK.outer - DISK.inner - 0.1) * w) / (weeks.length - 1);
    const orbitPoints = Array.from({ length: 240 }, (_, k) => seen(cam, r, (k / 240) * TAU));
    const place = (angle) => {
      const at = mod(angle / TAU, 1) * 240;
      const [a, b] = [orbitPoints[Math.floor(at) % 240], orbitPoints[(Math.floor(at) + 1) % 240]];
      return [a[0] + (b[0] - a[0]) * (at % 1), a[1] + (b[1] - a[1]) * (at % 1)];
    };
    const fade = ease((DISK.outer + 0.4 - r) / 5);
    for (const [c, [offset]] of COPIES.entries()) {
      const { age, strength } = life(time, offset);
      days.forEach((count, d) => {
        if (!count) return;
        const long = (0.12 + 0.8 * (Math.log1p(count) / busiest)) * (TAU / 7);
        const head = orbit(r) * age + (d / 7) * TAU + w * 2.39996 + c * 1.1;
        const pieces = Math.max(4, Math.ceil(long / 0.05));
        let from = place(head - long);
        for (let p = 1; p <= pieces; p++) {
          const angle = head - long * (1 - p / pieces);
          const to = place(angle);
          const across = Math.cos(angle);
          // They're brightest round the sides, where the writing turns away and
          // fades, and stay faint behind it everywhere else.
          const alpha = strength * fade * (p / pieces) ** 1.4 * (0.2 + 0.8 * Math.abs(across) ** 3) * clamp(0.35 + 0.65 * shift(r, across) ** 1.6, 0, 1.4);
          ctx.strokeStyle = css(over(theme, cam, ...to), heatOf(r, across) + 0.08, clamp(alpha));
          ctx.lineWidth = 1.15 * near(cam, r, angle);
          ctx.beginPath();
          ctx.moveTo(...from);
          ctx.lineTo(...to);
          ctx.stroke();
          from = to;
        }
      });
    }
  });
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

function drawFalling(ctx, theme, cam, time) {
  const path = plunge(cam);
  const length = path.at(-1).at;
  const every = LOOP / latest.length;
  const size = 10.4;
  latest.forEach(({ name, number }, i) => {
    const text = [...`${name} #${number}`];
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
      letter(ctx, { ...THEMES.dark, halo: false }, char, from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f, slope, size * (1 - 0.15 * p), 0.76 - 0.62 * p ** 1.4, alpha);
    });
  });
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
    const [x, y] = [(hash(i, 4) - 0.5) * VIEW.w * 1.1 + (cam.x - VIEW.w / 2) * 7, (hash(i, 5) - 0.5) * VIEW.h * 1.2 + (cam.sinE - 0.227) * 420];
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
const gasCanvas = canvas(GAS.w, GAS.h);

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

  const gas = gasCanvas.getContext("2d");
  const image = gas.createImageData(GAS.w, GAS.h);
  for (let i = 0; i < light.length; i++) {
    if (!light[i]) continue;
    const lit = over(theme, cam, (((i % GAS.w) + 0.5) * VIEW.w) / GAS.w, ((Math.floor(i / GAS.w) + 0.5) * VIEW.h) / GAS.h);
    const [r, g, b] = colour(lit, heat[i]);
    image.data.set([r, g, b, 255 * lit.gas * (1 - Math.exp(-1.35 * light[i]))], i * 4);
  }
  gas.putImageData(image, 0, 0);
  ctx.drawImage(gasCanvas, 0, 0, VIEW.w, VIEW.h);

  drawCommits(ctx, theme, cam, time);
  for (const ring of rings) writeRing(ctx, theme, cam, time, ring, "back");
  drawFalling(ctx, theme, cam, time);
  for (const ring of [...rings].reverse()) writeRing(ctx, theme, cam, time, ring, "front");

  // Whatever is bright bleeds a little light into everything around it.
  if (theme.bloom) {
    const copy = canvas(target.width / 4, target.height / 4);
    const small = copy.getContext("2d");
    small.filter = "brightness(1.15) contrast(1.35)";
    small.drawImage(target, 0, 0, copy.width, copy.height);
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
