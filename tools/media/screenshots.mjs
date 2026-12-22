import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { backdrop, glow, INK, owlMark, text } from "./owl.mjs";

// Plugin page screenshots: 1600 x 1000, English. Each one frames a real panel image from docs/media (drawn by
// `pnpm run panel:update`), because Orca needs landscape screenshots and the panel is a narrow column.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FOOTER = 84; // the panel footer shows a version number, which catalog images leave out
const SHOTS = {
  review: { panel: "fix", title: ["See what the", "reviewer caught"], body: ["Each finding names the file,", "the line and what a fix must do."] },
  attention: { panel: "attention", title: ["See only what", "needs you"], body: ["Filter every worktree on the host", "down to the ones waiting for you."] },
  delegation: { panel: "lease", title: ["Set limits", "before you leave"], body: ["Choose the hours and the repository.", "High-risk decisions still wait for you."] },
};

export function screenshotSvg(name) {
  const { panel, title, body } = SHOTS[name], W = 1600, H = 1000;
  const png = readFileSync(join(ROOT, "docs", "media", `${panel}.png`));
  const pw = png.readUInt32BE(16), ph = png.readUInt32BE(20), shown = ph - FOOTER;
  const scale = Math.min(780 / pw, 900 / shown), w = pw * scale, h = shown * scale;
  const x = 1160 - w / 2, y = (H - h) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop(W, H, 0.2, 0.38)}
  ${glow(150, 270, 170)}
  ${owlMark(92, 212, 116)}
  ${title.map((l, i) => text(92, 440 + i * 76, l, { size: 66, weight: 800, fill: INK.title })).join("")}
  ${body.map((l, i) => text(94, 590 + i * 44, l, { size: 30, fill: "#C3CAD6" })).join("")}
  ${text(94, 720, "Example data", { size: 22, fill: INK.muted })}
  <clipPath id="panel"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22"/></clipPath>
  <g filter="url(#shadow)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22" fill="#171717"/></g>
  <image x="${x}" y="${y}" width="${w}" height="${ph * scale}" clip-path="url(#panel)" href="data:image/png;base64,${png.toString("base64")}"/>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22" fill="none" stroke="#FFFFFF" stroke-opacity="0.14"/>
</svg>`;
}
