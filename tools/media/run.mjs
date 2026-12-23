#!/usr/bin/env node
// Media scaffold: renders the code-drawn images and takes headless screenshots of the docs site for a visual check.
//
//   pnpm run media          re-render the code-drawn images in place (docs/media, assets/cover.png)
//   pnpm run media:check    render into .media-check/, compare with the committed images and screenshot the docs site
//
// Options: --install (fetch the toolchain once), --site-baseline <url> (default: the live Pages site), --no-site.
// The toolchain (@resvg/resvg-js, gifenc, playwright-core and its Chromium) is not a project dependency. --install puts
// it in node_modules/.cache/owlgate-media. Fonts come from the system: Inter for the scenes, JetBrains Mono for code
// (DejaVu Sans Mono is the fallback) and a CJK font with a bold face for Chinese (the first one installed from the
// list in owl.mjs). Add font folders with OWLGATE_FONT_DIRS (path-delimiter list).
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { delimiter, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { coverSvg } from "./cover.mjs";
import { delegationDemo, improveDemo, reviewDemo } from "./demos.mjs";
import { encodeGif } from "./gif.mjs";
import { modelRoutingSvg } from "./model-routing.mjs";
import { CJK, CJK_FAMILIES } from "./owl.mjs";
import { planResultsSvg } from "./plan-results.mjs";
import { pushCheckSvg } from "./push-check.mjs";
import { reviewScopeSvg } from "./review-scope.mjs";
import { screenshotSvg } from "./screenshots.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CACHE = join(ROOT, "node_modules", ".cache", "owlgate-media");
const OUT = join(ROOT, ".media-check");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };

// Each source renders to one committed image. README images are drawn at 2x for sharp text on high-density screens.
// The catalog cover must stay exactly 1600 x 1000 (docs/design/identity.md), so it renders at 1x.
// A source with `frames` is an animated GIF; the others are PNGs. The panel images (host, attention,
// plan, fix, lease, policy) come from the real panel code: see tools/panel-render and `pnpm run panel:update`.
const bilingual = (name, make) => [
  { out: `docs/media/${name}`, lang: "en" },
  { out: `docs/media/${name.replace(/\.(png|gif)$/, "-zh.$1")}`, lang: "zh-CN" },
].map(({ out, lang }) => ({ out, scale: 2, ...make(lang) }));
export const SOURCES = [
  ...bilingual("improve.gif", (lang) => ({ frames: () => improveDemo(lang) })),
  ...bilingual("review.gif", (lang) => ({ frames: () => reviewDemo(lang) })),
  ...bilingual("delegation.gif", (lang) => ({ frames: () => delegationDemo(lang) })),
  ...bilingual("plan-results.png", (lang) => ({ svg: () => planResultsSvg(lang) })),
  ...bilingual("review-scope.png", (lang) => ({ svg: () => reviewScopeSvg(lang) })),
  ...bilingual("push-check.png", (lang) => ({ svg: () => pushCheckSvg(lang) })),
  ...bilingual("model-routing.png", (lang) => ({ svg: () => modelRoutingSvg(lang) })),
  { out: "assets/cover.png", svg: () => coverSvg(), scale: 1 },
  ...["review", "attention", "delegation"].map((name) => ({ out: `assets/screenshots/${name}.png`, svg: () => screenshotSvg(name), scale: 1 })),
];

const SITE_PAGES = ["index", "agents", "improve", "plan", "review", "models"].flatMap((name) => [name, `${name}-zh`]);

function loadTool(name) {
  for (const base of [ROOT, CACHE]) {
    try { return createRequire(join(base, "package.json"))(name); } catch {}
  }
  return null;
}

function install() {
  mkdirSync(CACHE, { recursive: true });
  if (!existsSync(join(CACHE, "package.json"))) writeFileSync(join(CACHE, "package.json"), '{"private":true}\n');
  console.log("Installing @resvg/resvg-js, gifenc and playwright-core into node_modules/.cache/owlgate-media ...");
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "@resvg/resvg-js@2", "gifenc@1", "playwright-core@1"], { cwd: CACHE, stdio: "inherit", shell: process.platform === "win32" });
  console.log("Installing Chromium for playwright-core ...");
  execFileSync(process.execPath, [join(CACHE, "node_modules", "playwright-core", "cli.js"), "install", "chromium"], { stdio: "inherit" });
}

// resvg uses only the first name of a font list and draws an unknown family with any font that has the character, at one
// weight. So a family is installed with a bold face exactly when its regular and bold text differ.
function findCjkFamily(resvg, font) {
  const draw = (family, weight) => new resvg.Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><text x="4" y="38" font-family="'${family}'" font-size="38" font-weight="${weight}">审</text></svg>`, { font }).render().pixels;
  const found = CJK_FAMILIES.find((family) => !Buffer.from(draw(family, 400)).equals(Buffer.from(draw(family, 700))));
  if (!found) throw new Error(`No Chinese font with a bold face found. Install one of: ${CJK_FAMILIES.join(", ")}, or add its folder with OWLGATE_FONT_DIRS.`);
  console.log(`Chinese text uses ${found}.`);
  return found;
}

function renderAll(resvg, gifenc, targetDir) {
  const fontDirs = (process.env.OWLGATE_FONT_DIRS ?? "").split(delimiter).filter(Boolean);
  const font = { loadSystemFonts: true, fontDirs, defaultFontFamily: "Inter" };
  const cjk = findCjkFamily(resvg, font);
  const render = (svg, scale) => new resvg.Resvg(svg.replaceAll(CJK, `'${cjk}'`), {
    font,
    fitTo: scale === 1 ? { mode: "original" } : { mode: "zoom", value: scale },
  }).render();
  const rendered = [];
  for (const src of SOURCES) {
    const bytes = src.frames ? encodeGif(src.frames(), { render: (svg) => render(svg, src.scale), gifenc }) : render(src.svg(), src.scale).asPng();
    const dest = join(targetDir, src.out);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
    rendered.push({ path: src.out, bytes: bytes.length });
  }
  return rendered;
}

const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const gitShow = (path) => { try { return execFileSync("git", ["show", `HEAD:${path}`], { cwd: ROOT, maxBuffer: 64 << 20 }); } catch { return null; } };

function serve(dir) {
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".gif": "image/gif", ".svg": "image/svg+xml", ".md": "text/plain; charset=utf-8", ".yaml": "text/plain; charset=utf-8" };
  const server = createServer((req, res) => {
    const path = resolve(dir, `.${decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)}`);
    const file = path.endsWith("/") || path === resolve(dir) ? join(path, "index.html") : path;
    if (!file.startsWith(resolve(dir)) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function shootSite(playwright, baseline) {
  const built = spawnSync(process.execPath, [join(ROOT, "tools", "build-docs.mjs")], { cwd: ROOT, stdio: "inherit" });
  if (built.status !== 0) throw new Error("docs build failed");
  const server = await serve(join(ROOT, "dist", "site"));
  const local = `http://127.0.0.1:${server.address().port}/`;
  const browser = await playwright.chromium.launch();
  const shots = [];
  try {
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, colorScheme: theme });
      for (const name of SITE_PAGES) {
        for (const [label, base] of [["after", local], ["before", baseline]]) {
          if (!base) continue;
          try {
            await page.goto(`${base}${name}.html`, { waitUntil: "networkidle", timeout: 30_000 });
            await page.evaluate((t) => { try { localStorage.setItem("theme", t); } catch {} document.documentElement.dataset.theme = t; }, theme);
            const file = join("site", label, `${name}-${theme}.png`);
            mkdirSync(join(OUT, "site", label), { recursive: true });
            await page.screenshot({ path: join(OUT, file), fullPage: true });
            shots.push({ name: `${name}-${theme}`, label, file });
          } catch (err) { console.warn(`  skipped ${label} ${name} (${theme}): ${err.message.split("\n")[0]}`); }
        }
      }
      await page.close();
    }
  } finally { await browser.close(); server.close(); }
  return shots;
}

function report(images, shots) {
  const pair = (title, before, after, note) => `<section><h2>${title}</h2>${note ? `<p>${note}</p>` : ""}
    <div class="pair"><figure><figcaption>before</figcaption>${before ? `<img src="${before}">` : "<p>none</p>"}</figure>
    <figure><figcaption>after</figcaption>${after ? `<img src="${after}">` : "<p>none</p>"}</figure>
    ${before && after ? `<figure class="diff"><figcaption>difference (black = same)</figcaption><div><img src="${before}"><img src="${after}"></div></figure>` : ""}</div></section>`;
  const siteNames = [...new Set(shots.map((s) => s.name))];
  const html = `<!doctype html><meta charset="utf-8"><title>OwlGate media check</title>
<style>body{font:15px system-ui,sans-serif;margin:24px;background:#f6f6f3;color:#17202b}h2{font-size:17px;margin:28px 0 6px}
.pair{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}figure{margin:0}img{width:100%;display:block;border:1px solid #ccc;background:#fff}
.diff div{position:relative}.diff img+img{position:absolute;inset:0;mix-blend-mode:difference}figcaption{font-size:12px;color:#556}</style>
<h1>OwlGate media check</h1><p>Images: ${images.filter((i) => i.changed).length} changed of ${images.length}.</p>
${images.map((i) => pair(i.path, i.before ? `before/${i.path}` : null, i.after ? `after/${i.path}` : null, i.note)).join("")}
${siteNames.map((n) => pair(`site: ${n}`, shots.find((s) => s.name === n && s.label === "before")?.file, shots.find((s) => s.name === n && s.label === "after")?.file)).join("")}`;
  writeFileSync(join(OUT, "index.html"), html);
}

async function main() {
  if (flag("install")) install();
  const resvg = loadTool("@resvg/resvg-js"), gifenc = loadTool("gifenc");
  if (!resvg || !gifenc) { console.error("Missing @resvg/resvg-js or gifenc. Run once: pnpm run media:check --install"); process.exit(1); }

  if (flag("write")) {
    for (const r of renderAll(resvg, gifenc, ROOT)) console.log(`${r.path}  ${r.bytes} bytes`);
    return;
  }

  rmSync(OUT, { recursive: true, force: true });
  const rendered = renderAll(resvg, gifenc, join(OUT, "after"));
  const images = rendered.map(({ path }) => {
    const before = gitShow(path), after = readFileSync(join(OUT, "after", path));
    if (before) { mkdirSync(dirname(join(OUT, "before", path)), { recursive: true }); writeFileSync(join(OUT, "before", path), before); }
    return { path, before: Boolean(before), after: true, changed: !before || sha(before) !== sha(after) };
  });
  let shots = [];
  if (!flag("no-site")) {
    const playwright = loadTool("playwright-core");
    if (!playwright) console.warn("Skipping site screenshots: playwright-core is missing. Run once: pnpm run media:check --install");
    else {
      try { shots = await shootSite(playwright, option("site-baseline", "https://matrix7095.github.io/owlgate/")); }
      catch (err) { console.warn(`Skipping site screenshots: ${err.message.split("\n")[0]}. Run once: pnpm run media:check --install`); }
    }
  }
  report(images, shots);
  for (const i of images.filter((x) => x.after)) console.log(`${i.changed ? "changed  " : "same     "} ${i.path}`);
  console.log(`${shots.length} site screenshots. Open .media-check/index.html to compare.`);
}

await main();
