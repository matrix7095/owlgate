// Renders the code-drawn README images to PNG. Needs @resvg/resvg-js, which is not a project dependency:
//   npm install --no-save @resvg/resvg-js@2 && node tools/render-media.mjs
// Chinese images need a CJK font with a bold face, such as Noto Sans SC; pass extra font folders in OWLGATE_FONT_DIRS.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { coverSvg } from "./media/cover.mjs";
import { modelRoutingSvg } from "./media/model-routing.mjs";
import { planResultsSvg } from "./media/plan-results.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(process.env.RESVG_FROM ?? ROOT, "package.json"));
const { Resvg } = require("@resvg/resvg-js");

const JOBS = [
  { out: "docs/media/plan-results.png", svg: planResultsSvg("en") },
  { out: "docs/media/plan-results-zh.png", svg: planResultsSvg("zh-CN") },
  { out: "docs/media/model-routing.png", svg: modelRoutingSvg("en") },
  { out: "docs/media/model-routing-zh.png", svg: modelRoutingSvg("zh-CN") },
  { out: "assets/cover.png", svg: coverSvg() },
];
const only = process.argv.slice(2);
for (const job of JOBS) {
  if (only.length > 0 && !only.some((o) => job.out.includes(o))) continue;
  const png = new Resvg(job.svg, { font: { loadSystemFonts: true, fontDirs: (process.env.OWLGATE_FONT_DIRS ?? "").split(":").filter(Boolean), defaultFontFamily: "Inter" }, fitTo: { mode: "original" } }).render().asPng();
  writeFileSync(join(ROOT, job.out), png);
  console.log(`${job.out}  ${png.length} bytes`);
}
