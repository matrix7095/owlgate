import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve, extname } from "node:path";
const root = resolve("dist/site"), types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".gif": "image/gif" };
const server = createServer((q, r) => { const f = join(root, decodeURIComponent(new URL(q.url, "http://x").pathname)); if (!existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": types[extname(f)] ?? "text/plain; charset=utf-8" }).end(readFileSync(f)); });
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}/`;
const { chromium } = createRequire(resolve("node_modules/.cache/owlgate-media/package.json"))("playwright-core");
const browser = await chromium.launch();
mkdirSync("shots", { recursive: true });
const run = async (label, viewport, scale, theme, names) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale, colorScheme: theme });
  for (const n of names) {
    await page.goto(`${base}${n}.html`, { waitUntil: "networkidle" });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    console.log(`${label} ${n} overflow=${wide}`);
    await page.screenshot({ path: `shots/${n}-${label}.jpg`, type: "jpeg", quality: 78, fullPage: true });
  }
  await page.close();
};
const all = ["index", "start", "agents", "setup", "improve", "scope", "plan", "review", "overnight"], zh = (l) => l.map((n) => `${n}-zh`);
await run("desktop", { width: 1280, height: 900 }, 1, "light", [...all, ...zh(all)]);
await run("phone", { width: 390, height: 844 }, 1.5, "light", [...["index", "agents", "improve", "start"], ...zh(["index", "agents", "improve", "start"])]);
await run("dark", { width: 1280, height: 900 }, 1, "dark", ["index", "index-zh"]);
await browser.close(); server.close();
