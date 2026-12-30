import { readFileSync } from "node:fs";
import { INK, text } from "./owl.mjs";

// Share the README's artwork. Keep the title and all three tasks readable at 400 px.
export function coverSvg() {
  const branches = readFileSync(new URL("../../docs/media/branch-dark.svg", import.meta.url)).toString("base64");
  const line = (y, value, size, weight, fill = INK.title) => text(800, y, value, { size, weight, fill, anchor: "middle" });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">
    <rect width="1600" height="1000" fill="#12161E"/>
    <image x="40" y="58" width="1520" height="345" href="data:image/svg+xml;base64,${branches}"/>
    ${line(536, "OwlGate", 148, 700)}
    ${line(670, "You set the direction.", 72, 600)}
    ${line(758, "Agents make the improvements.", 72, 600)}
    ${line(905, "Plan review   ·   Code review   ·   Time-limited delegation", 47, 500, INK.amberSoft)}
  </svg>`;
}
