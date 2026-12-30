import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";
import { base, file, layout, topics } from "../docs/site/layout.mjs";

const root = resolve(import.meta.dirname, "..");
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const slug = (text) =>
  text
    .replace(/<[^>]+>/g, "")
    .toLowerCase()
    .replace(/&[a-z]+;/g, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replaceAll(" ", "-");

// Keep the Markdown browsable in the repository. The site supplies its own language switcher.
function readPage(content, key, zh) {
  const source = resolve(content, file(key, zh).replace(".html", ".md"));
  const md = readFileSync(source, "utf8").replaceAll("\r\n", "\n");
  const header = md.match(/^<!-- (.+) -->\n\n# (.+)\n\n(\[.+)\n\n/);
  const sibling = file(key, !zh).replace(".html", ".md");
  if (!header || !header[3].includes("](./" + sibling + ")"))
    throw Error("Missing description, title or language link in " + source);
  const [, description, title] = header;
  const tokens = marked.lexer(md.slice(header[0].length));
  const examples = [];
  marked.walkTokens(tokens, (token) => {
    if (token.type === "code") examples.push([token.lang, token.text]);
  });
  const body = marked
    .parser(tokens, { async: false })
    .replaceAll("<table>", '<table tabindex="0">')
    .replace(/<p>(<a id="[\w-]+"><\/a>)<\/p>/g, "$1")
    .replace(/<h([23])>(.*?)<\/h\1>/g, (_, level, text) => `<h${level} id="${slug(text)}">${text}</h${level}>`)
    .replace(/href="\.\/([\w-]+)\.md(#[^"]*)?"/g, (_, name, suffix) => `href="${name}.html${suffix ?? ""}"`)
    .replaceAll('"../../media/', '"media/')
    .replaceAll('"../../../skills/owlgate/examples/', '"examples/');
  return {
    title: escape(title),
    description: escape(description),
    html: `<h1>${escape(title)}</h1>\n${body}`,
    examples,
  };
}

export function buildSite(content, out) {
  const pages = new Map();
  const assets = new Map([
    ["icon.png", "assets/icon.png"],
    ["cover.png", "assets/cover.png"],
    ["site.css", "docs/site/site.css"],
    ["site.js", "docs/site/site.js"],
    ["llms.txt", "llms.txt"],
    ["media/branch.svg", "docs/media/branch.svg"],
    ["media/branch-dark.svg", "docs/media/branch-dark.svg"],
  ]);

  for (const key of topics) {
    const en = readPage(content, key, false);
    const zh = readPage(content, key, true);
    if (JSON.stringify(en.examples) !== JSON.stringify(zh.examples))
      throw Error("Different commands or prompts in " + key);
    pages.set(file(key, false), layout(key, false, en));
    pages.set(file(key, true), layout(key, true, zh));
  }

  // Validate against this build's inputs. A stale dist directory must never hide a broken link.
  for (const [name, html] of pages) {
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    if (new Set(ids).size !== ids.length) throw Error("Duplicate anchor in " + name);
    for (const [, target] of html.matchAll(/(?:src|srcset|href)="([^"]+)"/g)) {
      if (target.startsWith("https://")) continue;
      const [path, anchor] = target.split("#");
      const page = pages.get(path || name);
      if (/^media\/[\w-]+\.png$/.test(path)) assets.set(path, "docs/" + path);
      if (/^examples\/(?:rubrics\/)?[\w-]+\.(md|yaml)$/.test(path)) assets.set(path, "skills/owlgate/" + path);
      if (!page && !assets.has(path)) throw Error(`Missing ${target} in ${name}`);
      if (anchor && !page?.includes('id="' + decodeURIComponent(anchor) + '"'))
        throw Error(`Missing anchor ${target} in ${name}`);
    }
  }
  mkdirSync(out, { recursive: true });
  for (const [dest, src] of assets) cpSync(resolve(root, src), resolve(out, dest));
  for (const [name, html] of pages) writeFileSync(resolve(out, name), html);
  const urls = [...pages.keys()].map((name) => `  <url><loc>${base}${name}</loc></url>`);
  writeFileSync(
    resolve(out, "sitemap.xml"),
    ['<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, "</urlset>", ""].join("\n"),
  );
  return pages.size;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const count = buildSite(resolve(root, "docs/site/pages"), resolve(root, "dist/site"));
  console.log("Built and checked " + count + " pages.");
}
