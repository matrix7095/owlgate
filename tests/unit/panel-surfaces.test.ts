import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const PANEL = join(import.meta.dirname, "..", "..", "src", "apps", "plugin", "panel");
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? sources(path) : /\.tsx?$/.test(entry.name) ? [path] : [];
});
/** `ui/` is where the looks are defined. A `Chip` picks its own background, which is a prop of ours and no surface. */
const views = sources(PANEL).filter((path) => !relative(PANEL, path).startsWith("ui"));
const offenders = (pattern: RegExp): string[] => views.flatMap((path) =>
  readFileSync(path, "utf8").split("\n").flatMap((line, index) => (pattern.test(line.replace(/<Chip\b[^>]*>/g, "")) ? [`${relative(PANEL, path)}:${index + 1}`] : [])));

const FRAME = /\b(?:radius|background)[=:]\s*["{]|\bborder(?:=|:\s*(?:true|"))|<Box\b[^>]*\sborder[\s/>]/, ARROW = /[▸▾▴▹▿►▼▶]/;

describe("panel surfaces (design system 5.1 and 5.2)", () => {
  it("frames areas only with the looks of ui/surfaces.ts", () => {
    expect(offenders(FRAME)).toEqual([]);
  });
  it("draws no arrow by hand", () => {
    expect(offenders(ARROW)).toEqual([]);
  });
  it("would catch a frame or an arrow written in a view", () => {
    for (const line of ['<Box background="muted" radius="sm">', "<Box border>", "<Box border={true}>", '{ border: "accent", radius: "md" }']) expect(FRAME.test(line)).toBe(true);
    expect(ARROW.test("`${title} ▸`")).toBe(true);
    expect(FRAME.test("<Box {...CARD} shrink={false}>")).toBe(false);
  });
});
