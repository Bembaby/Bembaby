// Draws the card at the top of the profile README. My name is filled with the
// names of the open source projects that have merged my pull requests, and each
// project in the list lights up inside the letters in turn, with the last thing
// it merged underneath. Below that, my commit streak and recent contributions.
//   GITHUB_TOKEN=... node scripts/card.mjs [outDir]
// Runs in .github/workflows/cards.yml, which publishes to the output branch.
// Writes a wide and a narrow layout, each in dark and light.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] ?? join(ROOT, "dist");
const USER = process.env.CARD_USER ?? "Bembaby";
const TOKEN = process.env.GITHUB_TOKEN;
// Leaves out class exercises and friends' repos.
const MIN_STARS = 100;
const FEATURED = 8;
const SECONDS_EACH = 4;

if (!TOKEN) throw new Error("GITHUB_TOKEN is not set");
const headers = { authorization: `bearer ${TOKEN}`, "user-agent": `${USER}-profile-card` };

// ---------------------------------------------------------------- GitHub data

async function graphql(query, variables) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch("https://api.github.com/graphql", { method: "POST", headers, body: JSON.stringify({ query, variables }) });
      const text = await res.text();
      if (!res.ok) throw new Error(`GitHub answered ${res.status}: ${text.slice(0, 200)}`);
      const body = JSON.parse(text);
      if (body.errors) throw new Error(JSON.stringify(body.errors));
      return body.data;
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((done) => setTimeout(done, attempt * 3000));
    }
  }
}

const CALENDAR = `query($login: String!, $from: DateTime, $to: DateTime) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }
  }
}`;

async function calendar(from, to) {
  const data = await graphql(CALENDAR, { login: USER, from, to });
  const cal = data.user.contributionsCollection.contributionCalendar;
  return { total: cal.totalContributions, days: cal.weeks.flatMap((w) => w.contributionDays) };
}

const MERGED = `query($search: String!, $after: String) {
  search(query: $search, type: ISSUE, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { title number mergedAt files(first: 20) { nodes { path } } repository { name nameWithOwner isPrivate stargazerCount } } }
  }
}`;

// Public pull requests merged into other people's projects, newest first
// within each project.
async function mergedProjects() {
  const projects = new Map();
  let after = null;
  do {
    const { search } = await graphql(MERGED, { search: `author:${USER} is:pr is:merged is:public -user:${USER}`, after });
    for (const pr of search.nodes) {
      const { name, nameWithOwner, isPrivate, stargazerCount: stars } = pr.repository;
      if (isPrivate || stars < MIN_STARS) continue;
      if (!projects.has(nameWithOwner)) projects.set(nameWithOwner, { name, stars, prs: [] });
      projects.get(nameWithOwner).prs.push(pr);
    }
    after = search.pageInfo.hasNextPage ? search.pageInfo.endCursor : null;
  } while (after);
  for (const p of projects.values()) p.prs.sort((a, b) => b.mergedAt.localeCompare(a.mergedAt));
  return [...projects.values()].sort((a, b) => b.stars - a.stars);
}

// The last year, as the profile counts it, then a year further back at a
// time while the streak runs off the start.
const year = await calendar();
let days = year.days;
let streak = 0;
let start = null;
for (;;) {
  streak = 0;
  start = null;
  // Today doesn't break a streak until it's over.
  const run = days.at(-1).contributionCount === 0 ? days.slice(0, -1) : days;
  for (let i = run.length - 1; i >= 0 && run[i].contributionCount > 0; i--) {
    streak++;
    start = run[i].date;
  }
  if (streak < run.length) break;
  const to = new Date(`${days[0].date}T00:00:00Z`);
  const from = new Date(to.getTime() - 364 * 864e5);
  const earlier = await calendar(from.toISOString(), new Date(to.getTime() - 1000).toISOString());
  days = [...earlier.days, ...days];
}
const streakFrom = streak ? days.length - (days.at(-1).contributionCount === 0 ? 1 : 0) - streak : Infinity;

const projects = await mergedProjects();
if (projects.length < FEATURED) throw new Error(`Only found ${projects.length} projects, keeping the last card`);
const mergedCount = projects.reduce((sum, p) => sum + p.prs.length, 0);

// Well known projects, and ones I keep going back to.
const featured = [...projects]
  .sort((a, b) => b.stars * Math.sqrt(b.prs.length) - a.stars * Math.sqrt(a.prs.length))
  .slice(0, FEATURED)
  .sort((a, b) => b.stars - a.stars);

// --------------------------------------------------------------------- Words

const short = (n) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);
const date = (iso) => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

// "fix(useForm): keep reset values (#12)" reads as "Keep reset values".
function headline(pr) {
  const t = pr.title
    .replace(/^(fix|feat|perf|docs|test|refactor|chore)(\([^)]*\))?!?:\s*/i, "")
    .replace(/^\[[^\]]*\]\s*/, "")
    .replace(/\s*\(#\d+\)$/, "");
  return t[0].toUpperCase() + t.slice(1);
}
// Prefer showing a change to the code itself over one to docs or tests.
const isCode = (pr) => !/^(docs?|document|test)\b/i.test(pr.title) && pr.files.nodes.some(({ path }) => !/(^|\/)(docs?|tests?|examples?|\.github)\/|\.(md|mdx|rst|txt)$/i.test(path));
const latest = (p) => p.prs.find(isCode) ?? p.prs[0];

function wrap(text, width, maxLines) {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    const line = lines.at(-1);
    if (!line) lines[lines.length - 1] = word;
    else if (line.length + 1 + word.length <= width) lines[lines.length - 1] = `${line} ${word}`;
    else lines.push(word);
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, width - 1).trimEnd()}…`;
  return kept;
}

// ---------------------------------------------------------------------- Name

// My name in big letters, filled with a wall of project names. The wall also
// runs on faintly behind the letters. Drawn at this size, then scaled to fit.
const NAME = { w: 480, h: 304 };
const LETTERS = [
  { text: "BELAL", x: -11, y: 174, size: 264, weight: 700 },
  { text: "EMBABY", x: -5, y: 304, size: 176, weight: 900 },
];
const TYPE = 8;
const CELL = TYPE * 0.6;
const LEADING = 8.5;
// How far the wall runs past the letters on each side.
const BLEED = { left: 40, top: 40, right: 60, bottom: 50 };

// The names in the order they fill the wall. The featured ones come round
// more often so there's always a handful to light up.
const others = projects.filter((p) => !featured.includes(p));
const order = [];
for (let i = 0, f = 0; i < others.length * FEATURED; i++) {
  order.push(others[(i * 11) % others.length]);
  if (i % 3 === 2) order.push(featured[f++ % FEATURED]);
}

const wall = [];
{
  const from = -BLEED.left;
  const to = NAME.w + BLEED.right;
  const rows = Math.ceil((NAME.h + BLEED.top + BLEED.bottom) / LEADING);
  let next = 0;
  for (let row = 0; row < rows; row++) {
    // Start each row partway through a word so the names don't line up.
    let x = from - ((row * 37) % 60);
    const y = -BLEED.top + (row + 0.8) * LEADING;
    while (x < to) {
      const project = order[next++ % order.length];
      wall.push({ project, x, y, text: project.name.toUpperCase() });
      x += (project.name.length + 1) * CELL;
    }
  }
}

const words = (pick) => wall.filter(pick).map((w) => `<text x="${+w.x.toFixed(1)}" y="${+w.y.toFixed(1)}">${esc(w.text)}</text>`).join("");

// Bigger projects are set brighter, which also keeps neighbouring names apart.
const tier = (p) => (p.stars >= 25000 ? 0 : p.stars >= 10000 ? 1 : 2);

function name(t, x, y, width) {
  const scale = width / NAME.w;
  const letters = LETTERS.map((l) => `<text class="sofia" x="${l.x}" y="${l.y}" font-size="${l.size}" font-weight="${l.weight}">${l.text}</text>`).join("");
  return `<defs>
<clipPath id="letters">${letters}</clipPath>
<linearGradient id="fx"><stop offset="0.8" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
<linearGradient id="fy" x2="0" y2="1"><stop offset="0.8" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000"/></linearGradient>
<mask id="fade" maskUnits="userSpaceOnUse" x="-40" y="-40" width="580" height="394"><rect x="-40" y="-40" width="580" height="394" fill="url(#fx)"/><rect x="-40" y="-40" width="580" height="394" fill="url(#fy)"/></mask>
${[0, 1, 2].map((k) => `<g id="tier${k}">${words((w) => tier(w.project) === k)}</g>`).join("\n")}
${featured.map((p, i) => `<g id="lit${i}">${words((w) => w.project === p)}</g>`).join("\n")}
</defs>
<g clip-path="url(#card)"><g class="mono" font-size="${TYPE}" transform="translate(${x} ${y}) scale(${scale.toFixed(4)})">
<g mask="url(#fade)"><g fill="${t.field}"><use href="#tier0"/><use href="#tier1"/><use href="#tier2"/></g>
<g fill="${t.lit}" opacity="0.5">${featured.map((_, i) => `<use class="turn" href="#lit${i}" style="${turn(i)}"/>`).join("")}</g></g>
<g clip-path="url(#letters)"><rect x="-10" y="-10" width="${NAME.w + 20}" height="${NAME.h + 20}" fill="${t.letter}"/>
${t.tiers.map((color, k) => `<use href="#tier${k}" fill="${color}"/>`).join("")}
${featured.map((p, i) => `<g class="turn" style="${turn(i)}">${wall.filter((w) => w.project === p).map((w) => `<rect x="${(w.x - 1.5).toFixed(1)}" y="${(w.y - 6.9).toFixed(1)}" width="${(w.text.length * CELL + 3).toFixed(1)}" height="${LEADING}" fill="${t.lit}"/>`).join("")}<use href="#lit${i}" fill="${t.onLit}"/></g>`).join("")}</g>
</g></g>`;
}

// ---------------------------------------------------------------------- Card

const font = (file) => readFileSync(join(ROOT, "fonts", file)).toString("base64");
const SOFIA = font("sofia-sans-extra-condensed-normal-var.woff2");
const PLEX = font("ibm-plex-mono-normal-500.woff2");

const THEMES = {
  dark: {
    bg: "#15102a",
    border: "#30285a",
    text: "#f7f3ff",
    mute: "#ab9fd0",
    leader: "#4a3f7d",
    lit: "#ffd479",
    bar: "#a88ff7",
    rest: "#342b62",
    field: "#2a2150",
    letter: "#4a3a99",
    tiers: ["#ffffff", "#d9ccff", "#a996f0"],
    onLit: "#2a1a00",
  },
  light: {
    bg: "#f6f3fb",
    border: "#ddd4ec",
    text: "#2c1a66",
    mute: "#6d5aa8",
    leader: "#c4b6e4",
    lit: "#c2410c",
    bar: "#7c5ae6",
    rest: "#ddd2f3",
    field: "#e4dbf6",
    letter: "#6a4bd0",
    tiers: ["#ffffff", "#ddd2ff", "#b6a2f4"],
    onLit: "#ffffff",
  },
};

const turn = (i) => `animation-delay:${1.8 + i * SECONDS_EACH}s`;

function list(t, x0, x1, y, step, size) {
  const row = (p, i, color, leader) => {
    const at = y + i * step;
    const under = leader ? `<line x1="${x0}" x2="${x1}" y1="${at - 1.5}" y2="${at - 1.5}" stroke="${t.leader}" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="0 6"/>` : "";
    // The outline in the background colour clears the dots around each word.
    return `${under}<g class="sofia over" font-size="${size}" fill="${color}" stroke="${t.bg}"><text x="${x0}" y="${at}">${esc(p.name)}</text><text x="${x1 - size * 3.1}" y="${at}" text-anchor="end">${p.prs.length}</text><text x="${x1}" y="${at}" text-anchor="end">${short(p.stars)}</text></g>`;
  };
  const head = `<g class="sofia" font-size="${size * 0.74}" fill="${t.mute}" text-anchor="end"><text x="${x1 - size * 3.1}" y="${y - step}">merged</text><text x="${x1}" y="${y - step}">stars</text></g>`;
  return head + featured.map((p, i) => row(p, i, t.text, true) + `<g class="turn" style="${turn(i)}">${row(p, i, t.lit, false)}</g>`).join("");
}

// What the project lit up right now merged: one line, or stacked when narrow.
function detail(t, x0, x1, y, size, chars) {
  return featured
    .map((p, i) => {
      const pr = latest(p);
      const lines = chars ? wrap(headline(pr), chars, 2) : wrap(headline(pr), 74, 1);
      const title = lines.map((line, k) => `<text x="${x0}" y="${y + k * size * 1.12}" fill="${t.text}">${esc(line)}</text>`).join("");
      const note = `<tspan fill="${t.lit}">${esc(p.name)}</tspan> #${pr.number}, merged ${esc(date(pr.mergedAt))}`;
      const where = chars ? `x="${x0}" y="${y + lines.length * size * 1.12}"` : `x="${x1}" y="${y}" text-anchor="end"`;
      return `<g class="turn${i ? "" : " first"} sofia" font-size="${size}" style="${turn(i)}">${title}<text ${where} fill="${t.mute}">${note}</text></g>`;
    })
    .join("");
}

// Widths of 0 to 9 in the thin weight, so the words sit right after the number.
const DIGITS = [0.354, 0.272, 0.323, 0.333, 0.322, 0.311, 0.347, 0.31, 0.344, 0.351];
function streakCount(t, x, base, size) {
  const after = x + [...String(streak)].reduce((sum, d) => sum + DIGITS[d] * 80, 0) + 6;
  return `<text class="sofia" x="${x - 3}" y="${base}" font-size="80" font-weight="250" fill="${t.text}">${streak}</text>
<text class="sofia" x="${after.toFixed(1)}" y="${base - size * 1.15}" font-size="${size}" fill="${t.text}">day streak</text>
<text class="sofia" x="${after.toFixed(1)}" y="${base - 1}" font-size="${size}" fill="${t.mute}">${start ? `since ${esc(date(start))}` : ""}</text>`;
}

function bars(t, x0, x1, base, tall) {
  const pitch = 5;
  const recent = days.slice(-Math.floor((x1 - x0 + 2) / pitch));
  const peak = Math.max(1, ...recent.map((d) => d.contributionCount));
  return recent
    .map((d, i) => {
      const n = d.contributionCount;
      const h = n === 0 ? 2 : 4 + (tall - 4) * Math.sqrt(n / peak);
      const x = x1 - 3 - (recent.length - 1 - i) * pitch;
      const fill = days.length - recent.length + i >= streakFrom ? t.bar : t.rest;
      return `<rect class="bar" x="${x}" y="${(base - h).toFixed(1)}" width="3" height="${h.toFixed(1)}" rx="1.5" fill="${fill}" style="animation-delay:${300 + i * 6}ms"/>`;
    })
    .join("");
}

const LAYOUTS = {
  wide: {
    W: 900,
    H: 520,
    draw: (t) => `
${name(t, 38, 40, 480)}
<text class="sofia" x="566" y="56" font-size="23" fill="${t.mute}">Software engineer in Newark, New Jersey</text>
<text class="sofia" x="566" y="92" font-size="23" fill="${t.text}">${mergedCount} pull requests merged into</text>
<text class="sofia" x="566" y="117" font-size="23" fill="${t.text}">${projects.length} open source projects</text>
${list(t, 566, 862, 176, 24, 22)}
${detail(t, 38, 862, 396, 24)}
${streakCount(t, 38, 486, 21)}
${bars(t, 226, 862, 486, 54)}`,
  },
  narrow: {
    W: 440,
    H: 888,
    draw: (t) => `
${name(t, 24, 28, 392)}
<text class="sofia" x="24" y="327" font-size="26" fill="${t.mute}">Software engineer in Newark, New Jersey</text>
<text class="sofia" x="24" y="364" font-size="26" fill="${t.text}">${mergedCount} pull requests merged into</text>
<text class="sofia" x="24" y="393" font-size="26" fill="${t.text}">${projects.length} open source projects</text>
${list(t, 24, 416, 460, 29, 26)}
${detail(t, 24, 416, 710, 26, 50)}
${streakCount(t, 24, 862, 23)}
${bars(t, 220, 416, 862, 54)}`,
  },
};

function svg({ W, H, draw }, t) {
  const total = FEATURED * SECONDS_EACH;
  const pct = (s) => `${((s / total) * 100).toFixed(2)}%`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t">
<title id="t">Belal Embaby, software engineer in Newark, New Jersey. ${mergedCount} pull requests merged into ${projects.length} open source projects, including ${esc(featured.map((p) => p.name).join(", "))}. ${streak} day commit streak.</title>
<style>
@font-face { font-family: "Sofia"; font-weight: 1 1000; src: url(data:font/woff2;base64,${SOFIA}) format("woff2"); }
@font-face { font-family: "Plex"; font-weight: 500; src: url(data:font/woff2;base64,${PLEX}) format("woff2"); }
.sofia { font-family: "Sofia", "Arial Narrow", sans-serif; }
.sofia:not([font-weight]) { font-weight: 420; letter-spacing: 0.2px; }
.mono { font-family: "Plex", ui-monospace, monospace; font-weight: 500; }
.over { paint-order: stroke; stroke-width: 9px; stroke-linejoin: round; }
.bar { transform-box: fill-box; transform-origin: 50% 100%; animation: rise 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
.turn { opacity: 0; animation: turn ${total}s linear infinite; }
@keyframes rise { from { transform: scaleY(0); } }
@keyframes turn { 0% { opacity: 0; } ${pct(0.35)} { opacity: 1; } ${pct(SECONDS_EACH - 0.35)} { opacity: 1; } ${pct(SECONDS_EACH)}, 100% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .bar, .turn { animation: none; } .first { opacity: 1; } }
</style>
<clipPath id="card"><rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="11.5"/></clipPath>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="12" fill="${t.bg}" stroke="${t.border}"/>${draw(t)}
</svg>
`;
}

mkdirSync(OUT, { recursive: true });
for (const [layout, l] of Object.entries(LAYOUTS))
  for (const [theme, t] of Object.entries(THEMES)) writeFileSync(join(OUT, `card-${layout === "wide" ? "" : `${layout}-`}${theme}.svg`), svg(l, t));
console.log(`${mergedCount} merged into ${projects.length} projects, streak ${streak} since ${start}`);
console.log(featured.map((p) => `${p.name} ${p.prs.length} ${p.stars}: ${headline(latest(p))}`).join("\n"));
