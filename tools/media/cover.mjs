import { backdrop, FONT, owlMark } from "./owl.mjs";

// Catalog cover: 1600 x 1000, English, no versions (see docs/design/identity.md).
const TASKS = [
  { title: "Plan review", body: "Spot gaps before coding.", icon: "plan", color: "#E8A33A" },
  { title: "Code review", body: "Check commits before push.", icon: "check", color: "#4ADE80" },
  { title: "Overnight delegation", body: "Keep routine decisions moving.", icon: "moon", color: "#E8A33A" },
];

const icon = (kind, cx, cy, color) => {
  const ring = `<circle cx="${cx}" cy="${cy}" r="46" fill="${color}" fill-opacity="0.14"/><circle cx="${cx}" cy="${cy}" r="34" fill="${color}"/>`;
  if (kind === "plan") return `${ring}<path d="M ${cx - 15} ${cy - 8} h30 M ${cx - 15} ${cy + 1} h30 M ${cx - 15} ${cy + 10} h18" stroke="#12161E" stroke-width="5" stroke-linecap="round"/>`;
  if (kind === "check") return `${ring}<path d="M ${cx - 14} ${cy + 1} l 9 9 l 19 -20" stroke="#12161E" stroke-width="6.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<circle cx="${cx}" cy="${cy}" r="46" fill="${color}" fill-opacity="0.14"/><path d="M ${cx + 10} ${cy - 30} A 32 32 0 1 0 ${cx + 30} ${cy + 12} A 26 26 0 0 1 ${cx + 10} ${cy - 30} Z" fill="${color}"/>
    <circle cx="${cx + 26}" cy="${cy - 22}" r="3" fill="#FFF1D1"/><circle cx="${cx + 36}" cy="${cy - 4}" r="2" fill="#FFF1D1"/>`;
};

export function coverSvg() {
  const W = 1600, H = 1000, cardX = 760, cardW = 760, cardH = 178, gap = 34, y0 = 200;
  const cards = TASKS.map((t, i) => {
    const y = y0 + i * (cardH + gap), cy = y + cardH / 2;
    return `
    <g filter="url(#shadow)"><rect x="${cardX}" y="${y}" width="${cardW}" height="${cardH}" rx="28" fill="url(#card)" stroke="#2C3442"/></g>
    ${icon(t.icon, cardX + 96, cy, t.color)}
    <text x="${cardX + 178}" y="${cy - 8}" font-family="${FONT}" font-size="50" font-weight="800" fill="#F7F8FA">${t.title}</text>
    <text x="${cardX + 180}" y="${cy + 44}" font-family="${FONT}" font-size="32" fill="#C3CAD6">${t.body}</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop(W, H, "0.22", "0.42")}
  <path d="M ${cardX + 96} ${y0 + cardH / 2 + 46} V ${y0 + 2 * (cardH + gap) + cardH / 2 - 46}" stroke="#E8A33A" stroke-opacity="0.25" stroke-width="4" stroke-dasharray="3 12" stroke-linecap="round"/>
  <circle cx="300" cy="330" r="210" fill="#E8A33A" fill-opacity="0.14" filter="url(#soft)"/>
  ${owlMark(150, 160, 300)}
  <text x="92" y="640" font-family="${FONT}" font-size="128" font-weight="900" fill="#F7F8FA">OwlGate</text>
  <text x="98" y="716" font-family="${FONT}" font-size="40" fill="#C3CAD6">For coding agents in Orca</text>
  <rect x="98" y="770" width="96" height="6" rx="3" fill="#E8A33A"/>
  ${cards}
</svg>`;
}
