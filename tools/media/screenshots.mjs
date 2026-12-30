import { readFileSync } from "node:fs";
import { INK, owlMark, text } from "./owl.mjs";

// Use the actual Orca views. The decision close-up already excludes the version footer.
const SHOTS = {
  scope: {
    panel: "decision-en-dark", cropped: true,
    title: ["Just this once,", "or every time?"],
    body: ["You asked for one retry.", "Should the reporting tool", "now rerun every failed build?", "That decision stays with you."],
  },
  review: {
    panel: "fix", title: ["What still", "needs fixing?"],
    body: ["A second agent checks the code", "and points to each defect.", "Here, one fix passed review.", "Two still need work."],
  },
  attention: {
    panel: "attention", title: ["Which project", "needs me?"],
    body: ["Three worktrees are active.", "One needs your input.", "Open it from the Host view."],
  },
  delegation: {
    panel: "lease", title: ["Eight hours.", "One repository."],
    body: ["Delegate routine choices", "until you get back.", "A new responsibility still", "needs your approval."],
  },
};

export const screenshotNames = Object.keys(SHOTS);

export function screenshotSvg(name) {
  const { panel, title, body, cropped } = SHOTS[name];
  const png = readFileSync(new URL(`../../docs/media/${panel}.png`, import.meta.url));
  const pw = png.readUInt32BE(16), ph = png.readUInt32BE(20);
  const shown = cropped ? ph : ph - 84;
  const scale = Math.min(820 / pw, 896 / shown), w = pw * scale, h = shown * scale;
  const x = 1125 - w / 2, y = (1000 - h) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">
    <rect width="1600" height="1000" fill="#12161E"/>
    ${owlMark(84, 134, 92)}
    ${text(194, 195, "OwlGate", { size: 43, weight: 600, fill: INK.title })}
    ${title.map((line, i) => text(82, 373 + i * 81, line, { size: 72, weight: 700, fill: INK.title, spacing: -2 })).join("")}
    ${body.map((line, i) => text(85, 553 + i * 49, line, { size: 35, fill: "#D3D8E0" })).join("")}
    ${text(85, 846, "Example data", { size: 28, weight: 500, fill: INK.amberSoft })}
    <clipPath id="panel"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="24"/></clipPath>
    <image x="${x}" y="${y}" width="${w}" height="${ph * scale}" clip-path="url(#panel)" href="data:image/png;base64,${png.toString("base64")}"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="24" fill="none" stroke="#FFFFFF" stroke-opacity="0.24" stroke-width="2"/>
  </svg>`;
}
