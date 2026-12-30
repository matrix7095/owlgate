import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildSite } from "../../tools/build-docs.mjs";
import { discoverySvg } from "../../tools/media/discovery.mjs";
import { checkDocsConsistency } from "../../tools/showcase-sync.js";

const dir = mkdtempSync(join(tmpdir(), "owlgate-pages-"));
const content = join(process.cwd(), "docs/site/pages");
const output = join(dir, "dist");
const read = (file: string) => readFileSync(join(output, file), "utf8");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("GitHub Pages", () => {
  it("allows only the linked Chinese homepage description at the end of the default README", () => {
    const link = "[简体中文](./README.zh-CN.md)";
    const intro = `**${link}** · 你定方向。`;
    const languageErrors = (footer: string) => checkDocsConsistency({
      cliCommands: ["review"],
      manifest: {},
      readmeEn: `English · ${link}\n\n${footer}\n\n<!-- owlgate:showcase-synced 1.0.0 -->\n`,
      sitePages: { "docs/site/pages/index-zh.md": "<!-- 你定方向。 -->\n\n# OwlGate" },
    }).errors.filter((e) => /CJK|Chinese homepage/.test(e));

    expect(languageErrors(intro)).toEqual([]);
    for (const invalid of [
      "", intro + "其他内容", intro.replace("方向", "计划"), intro.replace("zh-CN", "wrong"),
      `<!-- ${intro} -->`, `<!--\n\n${intro}`, `~~~\n\n${intro}`,
      `${intro}\n\n${intro}`, `正文\n\n${intro}`,
    ]) {
      expect(languageErrors(invalid), invalid).not.toEqual([]);
    }
  });

  it("publishes searchable topic pairs, working bookmarks and the repository's agent index", () => {
    expect(buildSite(content, output)).toBe(26);
    const map = read("sitemap.xml");
    for (const [, topic] of map.matchAll(/\/owlgate\/([a-z]+)\.html<\/loc>/g)) {
      for (const zh of [false, true]) {
        const name = topic + (zh ? "-zh.html" : ".html");
        const page = read(name);
        expect(page).toContain(`<html lang="${zh ? "zh-CN" : "en"}">`);
        expect(page).toContain(`rel="canonical" href="https://matrix7095.github.io/owlgate/${name}"`);
        expect(page).toContain(`hreflang="${zh ? "en" : "zh-CN"}" href="${topic}${zh ? "" : "-zh"}.html"`);
        expect(map).toContain(`/owlgate/${name}</loc>`);
        expect(page).not.toMatch(/http-equiv="refresh"|\/(?:issues|pull)\/\d+|\bPR #\d+/i);
        expect(page.match(/<h1>/g)).toHaveLength(1);
      }
    }
    expect(map.match(/<loc>/g)).toHaveLength(26);
    for (const suffix of ["", "-zh"]) {
      const handoff = `href="improve${suffix}.html#scheduled-handoff"`;
      expect(read(`index${suffix}.html`)).toContain(handoff);
      expect(read(`agents${suffix}.html`)).toContain(handoff);
      expect(read(`improve${suffix}.html`)).toContain('id="scheduled-handoff"');
    }
    expect(read("index.html")).toContain('id="what-if-everything-works"');
    expect(read("index-zh.html")).toContain("无论需求由你还是 Agent 提出");
    expect(read("index.html")).toContain("whether the idea came from you or an agent");
    expect(read("index.html")).toContain('id="how-it-works"');
    expect(read("agents-zh.html")).toContain('id="read-the-answer"');
    expect(read("start.html")).toContain('id="orca-plugin-panel"');
    expect(read("cli.html")).toContain('id="unified-exit-codes"');
    for (const rubric of ["api-compatibility", "editor-save"]) {
      const path = `examples/rubrics/${rubric}.md`;
      expect(read(path)).toBe(readFileSync(join("skills/owlgate", path), "utf8"));
    }
    expect(read("llms.txt")).toBe(readFileSync("llms.txt", "utf8"));
  });

  it("shares the localized discovery diagram and its mobile source with GitHub", () => {
    buildSite(content, output);
    for (const suffix of ["", "-zh"]) {
      const home = read(`index${suffix}.html`);
      const readme = readFileSync(suffix ? "README.zh-CN.md" : "README.md", "utf8");
      for (const [attr, variant] of [["srcset", "-mobile"], ["src", ""]]) {
        const file = `media/discovery${suffix}${variant}.svg`;
        expect(home).toContain(`${attr}="${file}"`);
        expect(readme).toContain(`${attr}="./docs/${file}"`);
        expect(read(file)).toBe(discoverySvg(suffix ? "zh" : "en", variant === "-mobile"));
        expect(read(file)).toContain(suffix ? "开源项目" : "Open source");
      }
      for (const page of [home, readme]) {
        // Search tools can omit image attributes, including the alt text.
        expect(page.replace(/<[^>]+>/g, " ")).toMatch(/\bOrca [Bb]ot\b/);
        expect(page).toMatch(/alt="[^"]*project-improve[^"]*GitHub Issue[^"]*Orca [Bb]ot[^"]*OwlGate/);
      }
    }
  });

  it("rejects a missing mobile diagram even when the fallback exists", () => {
    const source = join(dir, "missing-figure");
    cpSync(content, source, { recursive: true });
    const path = join(source, "index-zh.md");
    writeFileSync(path, readFileSync(path, "utf8").replace("discovery-zh-mobile.svg", "missing-mobile.svg"));
    expect(() => buildSite(source, output)).toThrow("missing-mobile.svg");
  });

  it("rejects a broken topic link or a command that differs in translation", () => {
    const source = join(dir, "pages");
    cpSync(content, source, { recursive: true });
    const path = join(source, "start-zh.md");
    const original = readFileSync(path, "utf8");
    writeFileSync(path, original + "\n[Missing](./agents-zh.md#missing)\n");
    expect(() => buildSite(source, output)).toThrow("Missing anchor agents-zh.html#missing");
    writeFileSync(path, original.replace("owlgate policy test --explain", "owlgate review"));
    expect(() => buildSite(source, output)).toThrow("Different commands or prompts in start");
  });
});
