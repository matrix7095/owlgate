#!/usr/bin/env node
// Panel shots from the real panel code, drawn by Orca's own renderer, used like unit tests.
//
//   pnpm run panel:check            render every panel.check.ts scenario and compare with the baselines
//   pnpm run panel:update           write the renders as the new baselines and redraw the README panel images
//   --only <name>                   just the scenarios whose name contains <name>
//   pnpm run panel:install          once per machine (and after orca.json changes): fetch Orca's renderer
//                                   and the toolchain into node_modules/.cache/owlgate-panel-render
//
// How a shot is made:
//   1. Node runs src/apps/plugin/panel.check.ts with Orca's own test runtime (orca/testing), the
//      worker and the panel mounted as `orca plugin check` mounts them, and keeps the validated tree.
//   2. esbuild bundles Orca's declarative view (src/renderer/src/components/plugins/declarative)
//      and Tailwind compiles Orca's stylesheet, both from the pinned Orca release in orca.json.
//   3. Headless Chromium draws each tree the way `orca plugin shot --scenario` draws it and takes
//      a PNG, which is compared with the committed baseline pixel by pixel.
//
// Orca (https://github.com/stablyai/orca) is MIT licensed; its source is fetched into
// node_modules/.cache/owlgate-panel-render and not committed here. Baselines are made on Linux
// (the CI runner); fonts are bundled, so other systems differ only in anti-aliasing.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NARROW_VIEWS, README_VIEWS, SHOWCASE_NAMES } from "./views.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const PIN = JSON.parse(readFileSync(join(HERE, "orca.json"), "utf8"));
const CACHE = join(ROOT, "node_modules", ".cache", "owlgate-panel-render");
const ORCA = join(CACHE, `orca-${PIN.commit.slice(0, 12)}`);
const BASELINES = join(ROOT, "tests", "visual", "panel");
const OUT = join(ROOT, ".panel-check");
const NOW = "2026-03-10T06:30:00Z";
const THEMES = ["dark", "light"];
const WIDTH = 480;
// The narrowest panel that the design system promises. The theme changes no layout, so one is enough.
const NARROW_WIDTH = 360;
// A pixel counts as changed past pixelmatch's colour threshold; anti-aliased edges are ignored.
// Shots from the same runner are identical, so a shot fails once more than a few pixels change:
// even a one-letter edit changes dozens.
const PIXEL_THRESHOLD = 0.1;
const MAX_CHANGED_PIXELS = 4;

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: "inherit", ...opts });

function install() {
  mkdirSync(CACHE, { recursive: true });
  if (!existsSync(join(ORCA, ".git"))) {
    console.log(`Fetching Orca ${PIN.tag} (${PIN.commit.slice(0, 12)}) renderer sources ...`);
    rmSync(ORCA, { recursive: true, force: true });
    mkdirSync(ORCA, { recursive: true });
    const git = (...a) => run("git", ["-c", "advice.detachedHead=false", ...a], { cwd: ORCA });
    git("init", "-q");
    git("remote", "add", "origin", PIN.repository);
    git("sparse-checkout", "set", "--no-cone", ...PIN.paths);
    git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", PIN.commit);
    git("checkout", "-q", "FETCH_HEAD");
  }
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ORCA, encoding: "utf8" }).trim();
  if (head !== PIN.commit) throw new Error(`Orca checkout is at ${head}, expected ${PIN.commit}`);

  // The renderer's packages at exactly the versions Orca's lockfile resolves.
  const lock = readFileSync(join(ORCA, "pnpm-lock.yaml"), "utf8");
  // pnpm 10 writes two YAML documents; the project's importers are in the last one.
  const start = lock.indexOf("\n  .:\n", lock.lastIndexOf("\nimporters:\n"));
  const next = lock.slice(start + 6).search(/\n {2}\S|\n\S/);
  const importer = lock.slice(start, next < 0 ? undefined : start + 6 + next);
  const versionOf = (name) => {
    const at = importer.match(new RegExp(`\\n {6}'?${name.replace(/[/.]/g, "\\$&")}'?:\\n {8}specifier: [^\\n]+\\n {8}version: ([^(\\n]+)`));
    if (!at) throw new Error(`${name} is not in Orca's lockfile`);
    return at[1].trim();
  };
  const specs = [...PIN.lockedDependencies.map((n) => `${n}@${versionOf(n)}`), ...Object.entries(PIN.toolDependencies).map(([n, v]) => `${n}@${v}`)];
  writeFileSync(join(CACHE, "package.json"), '{"private":true}\n');
  console.log(`Installing ${specs.length} packages into node_modules/.cache/owlgate-panel-render ...`);
  run("npm", ["install", "--no-audit", "--no-fund", "--no-save", ...specs], { cwd: CACHE, shell: process.platform === "win32" });
  if (!process.env.OWLGATE_CHROMIUM) {
    console.log("Installing Chromium for playwright-core ...");
    const withDeps = process.env.CI && process.platform === "linux" ? ["--with-deps"] : [];
    run(process.execPath, [join(CACHE, "node_modules", "playwright-core", "cli.js"), "install", ...withDeps, "chromium"]);
  }
}

const cacheRequire = () => createRequire(join(CACHE, "package.json"));

// Step 1: trees from the real panel code, on Orca's stand-in host, with a fixed clock.
function renderTrees(jobs) {
  const manifest = JSON.parse(readFileSync(join(ROOT, "orca-plugin.json"), "utf8"));
  const panel = manifest.contributes.panels.find((p) => p.ui === "components");
  const fixture = panel.entry.replace(/\.[^./]+$/, ".check.ts");
  const runtime = join(ORCA, "resources", "plugins", "declarative");
  const input = {
    panel: panel.id,
    entry: pathToFileURL(join(ROOT, panel.entry)).href,
    fixture: pathToFileURL(join(ROOT, fixture)).href,
    main: manifest.main ? pathToFileURL(join(ROOT, manifest.main)).href : null,
    jobs,
  };
  const child = spawnSync(process.execPath, [
    "--import", pathToFileURL(join(HERE, "fixed-clock.mjs")).href,
    "--import", pathToFileURL(join(runtime, "orca-test-register.mjs")).href,
    join(HERE, "trees-child.mjs"),
  ], {
    cwd: ROOT, encoding: "utf8", maxBuffer: 256 << 20,
    env: { ...process.env, TZ: "UTC", OWLGATE_PANEL_NOW: NOW, ORCA_PLUGIN_TEST_ROOT: ROOT, OWLGATE_PANEL_JOBS: JSON.stringify(input) },
  });
  const marker = child.stdout.lastIndexOf("__OWLGATE_TREES__");
  if (child.status !== 0 || marker < 0) throw new Error(`scenario run failed:\n${child.stderr || child.stdout}`);
  const results = JSON.parse(child.stdout.slice(marker + "__OWLGATE_TREES__".length));
  const broken = results.filter((r) => r.issues.length || !r.tree);
  if (broken.length) throw new Error(broken.map((r) => `${r.id}: ${r.issues.join("; ") || "drew nothing"}`).join("\n"));
  return results;
}

function scenarioNames() {
  const src = readFileSync(join(ROOT, "src", "apps", "plugin", "panel.check.ts"), "utf8");
  const block = src.slice(src.indexOf("export default defineCheck({"));
  return [...block.matchAll(/^\s+([a-z0-9_]+): DEFAULT_SCENARIOS\./gm)].map((m) => m[1]);
}

// Step 2: Orca's declarative view and stylesheet, built once per run.
async function buildPage(dir) {
  const esbuild = createRequire(join(ROOT, "package.json"))("esbuild");
  const renderer = join(ORCA, "src", "renderer", "src");
  mkdirSync(dir, { recursive: true });
  await esbuild.build({
    entryPoints: [join(HERE, "page", "main.tsx")], bundle: true, outfile: join(dir, "main.js"), format: "esm",
    jsx: "automatic", minify: true, logLevel: "warning", nodePaths: [join(CACHE, "node_modules")],
    alias: { "@": renderer }, define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".svg": "dataurl", ".png": "dataurl", ".css": "empty", ".woff2": "empty", ".ttf": "empty" },
    plugins: [{
      name: "orca-shot",
      setup(b) {
        // OwlGate draws no Markdown; Orca's Markdown renderer pulls in the whole app store.
        b.onResolve({ filter: /comment-markdown\/CommentMarkdown$/ }, () => ({ path: join(HERE, "page", "CommentMarkdown.tsx") }));
        // Language catalogs other than English load by URL at runtime; the shots are English UI.
        b.onResolve({ filter: /\?url$/ }, (a) => ({ path: a.path, namespace: "url-stub" }));
        b.onLoad({ filter: /.*/, namespace: "url-stub" }, () => ({ contents: "export default ''", loader: "js" }));
      },
    }],
  });
  // Orca's own stylesheet, with Tailwind told to scan the renderer components.
  const assets = join(renderer, "assets");
  const main = readFileSync(join(assets, "main.css"), "utf8")
    .replace("@import 'tailwindcss';", "@import 'tailwindcss' source(none);\n@source '../components';");
  writeFileSync(join(assets, "owlgate-shot.css"), `${main}\n:root { --app-font-family: 'Geist', 'Noto Sans SC', sans-serif; }\n`);
  run(process.execPath, [join(CACHE, "node_modules", "@tailwindcss", "cli", "dist", "index.mjs"), "-i", join(assets, "owlgate-shot.css"), "-o", join(assets, "owlgate-shot.out.css"), "--minify"], { cwd: CACHE, stdio: "pipe" });
  const noto = [400, 500, 600, 700].map((w) => `<link rel="stylesheet" href="/noto/${w}.css">`).join("");
  writeFileSync(join(dir, "index.html"), `<!doctype html><html><head><meta charset="utf-8">${noto}
<link rel="stylesheet" href="/assets/owlgate-shot.out.css">
<style>html,body{margin:0;background:var(--sidebar)}</style></head>
<body><div id="root" class="flex max-h-screen flex-col overflow-hidden bg-sidebar"></div>
<script type="module" src="/main.js"></script></body></html>`);
}

function serve(page, trees) {
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".json": "application/json" };
  const mounts = [
    ["/assets/", join(ORCA, "src", "renderer", "src", "assets")],
    ["/noto/", join(CACHE, "node_modules", "@fontsource", "noto-sans-sc")],
    ["/plugin/assets/", join(ROOT, "assets")],
    ["/", page],
  ];
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    if (path.startsWith("/trees/")) {
      const tree = trees.get(path.slice(7, -5));
      if (!tree) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "content-type": types[".json"] }).end(JSON.stringify(tree));
      return;
    }
    const [prefix, dir] = mounts.find(([p]) => path.startsWith(p));
    const file = resolve(dir, `.${path.slice(prefix.length - 1)}`.replace(/\/$/, "/index.html"));
    if (!(file === dir || file.startsWith(dir + sep)) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

// Step 3: one PNG per shot.
async function shoot(shots, trees) {
  const page = join(CACHE, "page");
  await buildPage(page);
  const server = await serve(page, trees);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const { chromium } = cacheRequire()("playwright-core");
  // OWLGATE_CHROMIUM points at another Chromium build; its shots then differ slightly from CI's.
  const browser = await chromium.launch(process.env.OWLGATE_CHROMIUM ? { executablePath: process.env.OWLGATE_CHROMIUM } : {});
  const out = new Map();
  try {
    for (const shot of shots) {
      const context = await browser.newContext({
        viewport: { width: shot.width, height: 1000 }, deviceScaleFactor: shot.scale, timezoneId: "UTC", locale: "en-US",
        colorScheme: shot.theme,
      });
      const tab = await context.newPage();
      const problems = [];
      tab.on("pageerror", (e) => problems.push(String(e)));
      tab.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
      await tab.clock.setFixedTime(new Date(NOW));
      await tab.goto(`${base}index.html?id=${encodeURIComponent(shot.id)}&theme=${shot.theme}&width=${shot.width}`);
      await tab.waitForFunction(() => window.__shotReady === true, null, { timeout: 30_000 });
      const error = await tab.evaluate(() => window.__shotError);
      if (error || problems.length) throw new Error(`${shot.file}: ${[error, ...problems].filter(Boolean).join("\n")}`);
      // A matching baseline can still show dark-theme icons on a light background.
      if (/^settings_system(_en)?$/.test(shot.scenario)) {
        const loaded = await tab.evaluate(() => [...document.images]
          .filter((img) => img.naturalWidth > 0).map((img) => new URL(img.currentSrc).pathname));
        const expected = ["openai", "opencode", "pi"].map((brand) => `/plugin/assets/icons/${brand}-${shot.theme}.png`);
        const missing = expected.filter((path) => !loaded.includes(path));
        if (missing.length) throw new Error(`${shot.file}: missing ${missing.join(", ")}; loaded ${loaded.join(", ")}`);
      }
      // The panel fills the sidebar's height. Start short, then grow the window until nothing
      // scrolls, so a shot ends under the footer and grows or shrinks with the content.
      let height = 240;
      for (let round = 0; round < 8; round++) {
        await tab.setViewportSize({ width: shot.width, height });
        await tab.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const overflow = await tab.evaluate(() => Math.max(0, ...[...document.querySelectorAll("#root, #root *")]
          .filter((e) => /(auto|scroll)/.test(getComputedStyle(e).overflowY))
          .map((e) => e.scrollHeight - e.clientHeight)));
        if (overflow <= 1 || height >= 4000) break;
        height = Math.min(4000, height + overflow);
      }
      const options = { animations: "disabled", caret: "hide" };
      out.set(shot.file, shot.clipHeight
        ? await tab.screenshot({ ...options, clip: { x: 0, y: 0, width: shot.width, height: shot.clipHeight } })
        : await tab.locator("#root").screenshot(options));
      // A wider desktop font can clip short names even when the default screenshot matches.
      // Stress the same tree after capture so the platform font never enters the baselines.
      if (shot.width === NARROW_WIDTH && /^(timeline_(host|project|worktree)|settings_policy)(_en)?$/.test(shot.scenario)) {
        const clipped = await tab.evaluate(async () => {
          const root = document.documentElement;
          root.style.setProperty("--app-font-family", "monospace, 'Noto Sans SC'");
          root.style.fontSize = "18px";
          await document.fonts.ready;
          const important = /^(ratfish|amphipod|owlgate|Local|.*blockers left.*|GPT-6\.2-Astra|Claude Opus 5\.5|\d+ fixed|已修复 \d+|\d+ left ·|剩 \d+ ·)$/;
          const labels = [...document.querySelectorAll("#root [data-size]")].filter((node) => important.test(node.textContent.trim()));
          if (!labels.length) throw new Error("No narrow layout labels matched. Check the scenario and text selectors.");
          return labels.filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.textContent);
        });
        if (clipped.length) throw new Error(`${shot.file}: clipped at 360px with larger monospace text: ${clipped.join(", ")}`);
      }
      await context.close();
    }
  } finally { await browser.close(); server.close(); }
  return out;
}

function compare(file, actual) {
  if (!existsSync(file)) return { status: "new" };
  const { PNG } = cacheRequire()("pngjs");
  const before = PNG.sync.read(readFileSync(file)), after = PNG.sync.read(actual);
  if (before.width !== after.width || before.height !== after.height) {
    return { status: "changed", note: `size ${before.width}×${before.height} → ${after.width}×${after.height}` };
  }
  const diff = new PNG({ width: after.width, height: after.height });
  const changed = cacheRequire()("pixelmatch").default(before.data, after.data, diff.data, after.width, after.height, { threshold: PIXEL_THRESHOLD });
  return changed > MAX_CHANGED_PIXELS
    ? { status: "changed", note: `${changed} px changed`, diff: PNG.sync.write(diff) }
    : { status: "same", note: changed ? `${changed} px within tolerance` : undefined };
}

function report(rows) {
  const img = (src) => (src ? `<img src="${src}">` : "<p>none</p>");
  const html = `<!doctype html><meta charset="utf-8"><title>OwlGate panel shots</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;background:#f6f6f3;color:#17202b}h2{font-size:15px;margin:24px 0 6px}
.row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start}img{max-width:100%;border:1px solid #ccc;display:block}
figure{margin:0}figcaption{font-size:12px;color:#556}</style>
<h1>OwlGate panel shots</h1><p>${rows.filter((r) => r.status !== "same").length} of ${rows.length} differ from the committed images.
Accept them with <code>pnpm run panel:update</code>, or copy <code>actual/</code> over the committed files. The README panel images this change would draw are in <code>readme/</code>.</p>
${rows.filter((r) => r.status !== "same").map((r) => `<h2>${r.file} — ${r.status}${r.note ? ` (${r.note})` : ""}</h2>
<div class="row"><figure><figcaption>committed</figcaption>${img(r.status === "new" ? null : `before/${r.file}`)}</figure>
<figure><figcaption>this change</figcaption>${img(`actual/${r.file}`)}</figure>
<figure><figcaption>difference (red = changed)</figcaption>${img(r.diff ? `diff/${r.file}` : null)}</figure></div>`).join("")}`;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "index.html"), html);
}

// Deep string replace for the README showcase only (demo model names).
const rename = (node) => JSON.parse(Object.entries(SHOWCASE_NAMES).reduce((s, [a, b]) => s.split(a).join(b), JSON.stringify(node)));

async function main() {
  if (flag("install") || flag("install-only")) install();
  if (flag("install-only")) return;
  if (!existsSync(join(ORCA, ".git")) || !existsSync(join(CACHE, "node_modules", "playwright-core"))) {
    console.error("Missing Orca's renderer or the toolchain for orca.json's pin. Run once: pnpm run panel:install");
    process.exit(1);
  }
  const only = option("only");
  const names = scenarioNames().filter((n) => !only || n.includes(only));
  // README images are redrawn by --update; the check draws them into the report but compares only
  // the baselines, so a release (which changes the version they show) never fails it.
  const readme = only ? [] : README_VIEWS;
  // The panel chooses image paths at mount time, before Chromium applies the theme.
  const panels = names.flatMap((scenario) => THEMES.map((theme) => ({ id: `${scenario}.${theme}`, scenario, theme })));
  const showcase = readme.map(({ out, theme = "dark", ...view }) => ({ ...view, id: `readme:${out}`, theme, file: out }));
  const jobs = [...panels, ...showcase];
  console.log(`Rendering ${jobs.length} panel trees with Orca ${PIN.tag} ...`);
  const trees = new Map(renderTrees(jobs).map((r) => [r.id, r.id.startsWith("readme:") ? rename(r.tree) : r.tree]));
  const shots = [
    ...panels.map((job) => ({ ...job, width: WIDTH, scale: 1, file: `tests/visual/panel/${job.id}.png` })),
    ...panels.filter(({ theme, scenario }) => theme === "dark" && NARROW_VIEWS.includes(scenario.replace(/_en$/, "")))
      .map((job) => ({ ...job, width: NARROW_WIDTH, scale: 1, file: `tests/visual/panel/${job.scenario}.narrow.png` })),
    ...showcase.map((job) => ({ ...job, width: WIDTH, scale: 2 })),
  ];
  console.log(`Taking ${shots.length} shots ...`);
  const pngs = await shoot(shots, trees);


  if (flag("update")) {
    mkdirSync(BASELINES, { recursive: true });
    const keep = new Set(shots.map((s) => s.file));
    if (!only) for (const f of readdirSync(BASELINES)) if (!keep.has(`tests/visual/panel/${f}`)) rmSync(join(BASELINES, f));
    let written = 0;
    for (const [file, png] of pngs) {
      const dest = join(ROOT, file);
      if (compare(dest, png).status !== "same") { mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, png); written++; }
    }
    console.log(`${written} of ${pngs.size} images updated. Review them with git diff before you commit.`);
    return;
  }

  rmSync(OUT, { recursive: true, force: true });
  const rows = [];
  for (const v of readme) {
    mkdirSync(dirname(join(OUT, "readme", v.out)), { recursive: true });
    writeFileSync(join(OUT, "readme", v.out), pngs.get(v.out));
    pngs.delete(v.out);
  }
  for (const [file, png] of pngs) {
    const result = compare(join(ROOT, file), png);
    rows.push({ file, ...result });
    if (result.status === "same") continue;
    for (const [kind, data] of [["actual", png], ["diff", result.diff], ["before", existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file)) : null]]) {
      if (!data) continue;
      mkdirSync(dirname(join(OUT, kind, file)), { recursive: true });
      writeFileSync(join(OUT, kind, file), data);
    }
  }
  const committed = existsSync(BASELINES) ? readdirSync(BASELINES).map((f) => `tests/visual/panel/${f}`) : [];
  const stale = only ? [] : committed.filter((f) => !pngs.has(f));
  for (const f of stale) rows.push({ file: f, status: "removed", note: "no scenario draws it any more" });
  report(rows);
  for (const r of rows.filter((x) => x.status === "same" && x.note)) console.log(`same     ${r.file}  ${r.note}`);
  const bad = rows.filter((r) => r.status !== "same");
  for (const r of bad) console.log(`${r.status.padEnd(8)} ${r.file}${r.note ? `  ${r.note}` : ""}`);
  console.log(`${rows.length - bad.length} of ${rows.length} panel shots match. Report: .panel-check/index.html`);
  if (bad.length) {
    console.log("If the change is intended, run pnpm run panel:update and commit the images with your change.");
    process.exitCode = 1;
  }
}

await main();
