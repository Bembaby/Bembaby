// Makes the black hole at the top of my profile README out of my own GitHub.
//   GITHUB_TOKEN=... node scripts/black-hole/render.mjs [outDir]
// Needs Chrome and ffmpeg. Runs once a day in .github/workflows/black-hole.yml.
//
// The disk is written out of the pull requests I've had merged into other
// people's projects, with the biggest ones furthest out, where there's room to
// read them. The gas they float on is my last year of contributions, in ASCII: a
// ring for every week, with this week next to the hole, and a patch for every
// day. The latest few merges fall in. scene.js does the drawing.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2] ?? join(HERE, "..", "..", "dist");
const USER = process.env.GITHUB_USER ?? "Bembaby";
const TOKEN = process.env.GITHUB_TOKEN;
const CHROME =
  process.env.CHROME ??
  ["/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find(existsSync);

const MIN_STARS = 100;
const LATEST = 4;
const FPS = 60;
const SCALE = 1.75;
const QUALITY = 56; // lower is better and bigger
const STILL_AT = 12; // seconds in, for anyone who'd rather nothing moved

// ------------------------------------------------------------------ My GitHub

if (!TOKEN) throw new Error("GITHUB_TOKEN is not set");

async function graphql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `bearer ${TOKEN}`, "user-agent": "profile-black-hole" },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(JSON.stringify(body.errors ?? body));
  return body.data;
}

// Every project that merged something of mine, biggest first, and the last few merges.
async function merged() {
  const pulls = [];
  for (let after = null; ; ) {
    const { search } = await graphql(
      `query($q: String!, $after: String) {
        search(query: $q, type: ISSUE, first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { ... on PullRequest { number mergedAt repository { nameWithOwner stargazerCount } } }
        }
      }`,
      { q: `author:${USER} -user:${USER} is:pr is:merged is:public`, after },
    );
    pulls.push(...search.nodes.filter((pull) => pull.repository.stargazerCount >= MIN_STARS));
    if (!search.pageInfo.hasNextPage) break;
    after = search.pageInfo.endCursor;
  }
  if (!pulls.length) throw new Error("No merged pull requests came back");
  const projects = new Map();
  for (const { number, repository } of pulls.sort((a, b) => a.number - b.number)) {
    const { nameWithOwner: name, stargazerCount: stars } = repository;
    if (!projects.has(name)) projects.set(name, { name, stars, pulls: [] });
    projects.get(name).pulls.push(number);
  }
  return {
    projects: [...projects.values()].sort((a, b) => b.stars - a.stars),
    latest: pulls
      .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))
      .slice(0, LATEST)
      .map(({ number, repository }) => ({ name: repository.nameWithOwner, number })),
  };
}

// Contributions on each day of the last year, a week at a time, this week first.
async function contributions() {
  const { user } = await graphql(
    `query($login: String!) { user(login: $login) { contributionsCollection { contributionCalendar { weeks { contributionDays { contributionCount } } } } } }`,
    { login: USER },
  );
  return user.contributionsCollection.contributionCalendar.weeks.map((week) => week.contributionDays.map((day) => day.contributionCount)).reverse();
}

// ------------------------------------------------------------------- A browser

async function openBrowser(profile) {
  // Only one tab can be in front, and Chrome slows the others down unless it's told not to.
  const awake = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
  const chrome = spawn(CHROME, ["--headless=new", "--no-first-run", "--hide-scrollbars", ...awake, "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  const failed = new Promise((_, reject) => chrome.once("error", reject).once("exit", (code) => reject(new Error(`Chrome stopped with ${code}`))));
  failed.catch(() => {});
  const portFile = join(profile, "DevToolsActivePort");
  const started = Date.now();
  while (!existsSync(portFile) || !readFileSync(portFile, "utf8").includes("\n")) {
    if (Date.now() - started > 30_000) throw new Error("Chrome didn't start");
    await Promise.race([failed, new Promise((resolve) => setTimeout(resolve, 100))]);
  }
  const [port] = readFileSync(portFile, "utf8").split("\n");

  async function openPage() {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
    const waiting = new Map();
    let id = 0;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    };
    return async (expression) => {
      const reply = new Promise((resolve) => waiting.set(++id, resolve));
      socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
      const { result, error } = await Promise.race([reply, failed]);
      if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description);
      return result.result.value;
    };
  }
  const close = () => new Promise((resolve) => chrome.removeAllListeners("exit").once("exit", resolve).kill());
  return { openPage, close };
}

// The background has to match GitHub's or the picture shows up as a box. Dark
// uses the full range of brightness for finer steps near black. Light doesn't, so
// that white can be nudged past the top of it and always comes out pure white.
const LEVELS = {
  dark: { filter: "scale=out_color_matrix=bt709:out_range=full,format=yuv420p10le", range: "pc" },
  light: { filter: "scale=out_color_matrix=bt709:out_range=limited,format=yuv420p10le,lutyuv=y=val+14", range: "tv" },
};

function encode(name) {
  const args = ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "png", "-framerate", FPS, "-i", "-"];
  const { filter, range } = LEVELS[name];
  const colours = ["-vf", filter, "-color_range", range, "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1"];
  // A whole frame every half second. When someone comes back to the tab, the browser
  // has to work forward from the last one, and with only one at the start of the
  // loop that froze the page for over a second.
  const svt = ["-c:v", "libsvtav1", "-preset", 6, "-crf", QUALITY, "-g", FPS / 2, "-loop", 0];
  const ffmpeg = spawn("ffmpeg", [...args, ...colours, ...svt, join(OUT, `black-hole-${name}.avif`)].map(String), { stdio: ["pipe", "ignore", "pipe"] });
  let complaints = "";
  ffmpeg.stderr.on("data", (data) => (complaints += data));
  const done = new Promise((resolve, reject) => ffmpeg.once("error", reject).once("exit", (code) => (code ? reject(new Error(complaints)) : resolve())));
  done.catch(() => {});
  return {
    write: (png) => Promise.race([new Promise((resolve) => (ffmpeg.stdin.write(png) ? resolve() : ffmpeg.stdin.once("drain", resolve))), done]),
    end: () => (ffmpeg.stdin.end(), done),
  };
}

// ------------------------------------------------------------------ All of it

const [work, weeks] = await Promise.all([merged(), contributions()]);
const font = readFileSync(join(HERE, "..", "..", "fonts", "ibm-plex-mono-normal-500.woff2")).toString("base64");
const scene = readFileSync(join(HERE, "scene.js"), "utf8");
mkdirSync(OUT, { recursive: true });

const profile = mkdtempSync(join(tmpdir(), "black-hole-"));
const browser = await openBrowser(profile);
try {
  const pages = await Promise.all(
    Array.from({ length: Math.min(10, availableParallelism()) }, async () => {
      const run = await browser.openPage();
      await run(scene);
      await run(`(async () => {
        document.fonts.add(await new FontFace("Plex", "url(data:font/woff2;base64,${font})", { weight: "500" }).load());
        setup(${JSON.stringify({ ...work, weeks })});
        globalThis.targets = { dark: canvas(VIEW.w * ${SCALE}, VIEW.h * ${SCALE}), light: canvas(VIEW.w * ${SCALE}, VIEW.h * ${SCALE}) };
      })()`);
      return run;
    }),
  );
  const shoot = (run, time, type) =>
    run(`drawFrame(targets, ${time}), Object.fromEntries(Object.entries(targets).map(([name, target]) => [name, target.toDataURL(${type}).split(",")[1]]))`);

  for (const [name, webp] of Object.entries(await shoot(pages[0], STILL_AT, `"image/webp", 0.86`))) writeFileSync(join(OUT, `black-hole-${name}.webp`), webp, "base64");

  // The pages take frames as they're free, and each encoder gets them in order.
  const count = FPS * (await pages[0]("LOOP"));
  const encoders = { dark: encode("dark"), light: encode("light") };
  const frames = Array.from({ length: count }, () => Promise.withResolvers());
  for (const { promise } of frames) promise.catch(() => {});
  let next = 0;
  let written = 0;
  const drawing = pages.map(async (run) => {
    for (let i; (i = next++) < count; ) {
      while (i - written > 60) await new Promise((resolve) => setTimeout(resolve, 20)); // let the encoders catch up
      frames[i].resolve(await shoot(run, i / FPS, `"image/png"`));
    }
  });
  const writing = (async () => {
    for (; written < count; written++) {
      const shots = await frames[written].promise;
      frames[written] = null;
      await Promise.all(Object.entries(encoders).map(([name, encoder]) => encoder.write(Buffer.from(shots[name], "base64"))));
    }
    await Promise.all(Object.values(encoders).map((encoder) => encoder.end()));
  })();
  await Promise.all([...drawing, writing]);
  console.log(`${work.projects.reduce((sum, { pulls }) => sum + pulls.length, 0)} pull requests in ${work.projects.length} projects, ${count} frames`);
} finally {
  await browser.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
