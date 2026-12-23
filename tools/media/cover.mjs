import { backdrop, card, glow, INK, owlMark, text } from "./owl.mjs";

// Catalog cover: 1600 x 1000, English, no versions (see docs/design/identity.md).
const TASKS = [
  { title: "Plan review", body: "Is the change worth making?", icon: "plan", color: "#E8A33A" },
  { title: "Code review", body: "A second agent checks the commit.", icon: "check", color: "#4ADE80" },
  { title: "Overnight delegation", body: "Small choices while you are away.", icon: "moon", color: "#A78BFA" },
];

const icon = (kind, cx, cy, color) => {
  const halo = `<circle cx="${cx}" cy="${cy}" r="50" fill="${color}" fill-opacity="0.10"/><circle cx="${cx}" cy="${cy}" r="50" fill="none" stroke="${color}" stroke-opacity="0.35"/>`;
  if (kind === "plan") return `${halo}<circle cx="${cx}" cy="${cy}" r="33" fill="${color}"/><path d="M ${cx - 15} ${cy - 9} h30 M ${cx - 15} ${cy} h30 M ${cx - 15} ${cy + 9} h18" stroke="#12161E" stroke-width="5" stroke-linecap="round"/>`;
  if (kind === "check") return `${halo}<circle cx="${cx}" cy="${cy}" r="33" fill="${color}"/><path d="M ${cx - 14} ${cy + 1} l 9 9 l 19 -20" stroke="#12161E" stroke-width="6.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `${halo}<path d="M ${cx + 8} ${cy - 30} A 31 31 0 1 0 ${cx + 30} ${cy + 10} A 25 25 0 0 1 ${cx + 8} ${cy - 30} Z" fill="${color}"/>
    <circle cx="${cx + 24}" cy="${cy - 22}" r="3.2" fill="#FFF1D1"/><circle cx="${cx + 35}" cy="${cy - 5}" r="2.2" fill="#FFF1D1"/>`;
};

export function coverSvg() {
  const W = 1600, H = 1000, cardX = 770, cardW = 750, cardH = 172, gap = 36, y0 = 196;
  const cards = TASKS.map((t, i) => {
    const y = y0 + i * (cardH + gap), cy = y + cardH / 2;
    return `${card(cardX, y, cardW, cardH, { r: 28, accent: t.color })}
    ${icon(t.icon, cardX + 104, cy, t.color)}
    ${text(cardX + 190, cy - 6, t.title, { size: 50, weight: 800, fill: INK.title })}
    ${text(cardX + 192, cy + 44, t.body, { size: 31, fill: "#C3CAD6" })}`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop(W, H, 0.2, 0.38)}
  ${glow(310, 330, 300)}
  <circle cx="310" cy="330" r="190" fill="none" stroke="${INK.amber}" stroke-opacity="0.12" stroke-width="1.5" stroke-dasharray="3 10"/>
  ${owlMark(160, 170, 300)}
  ${text(92, 652, "OwlGate", { size: 132, weight: 900, fill: INK.title })}
  ${text(98, 728, "You set the direction.", { size: 40, fill: "#C3CAD6" })}
  ${text(98, 782, "Agents make the improvements.", { size: 40, fill: "#C3CAD6" })}
  <rect x="98" y="828" width="110" height="6" rx="3" fill="${INK.amber}"/>
  ${cards}
</svg>`;
}
