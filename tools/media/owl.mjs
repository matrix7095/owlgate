import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Shared drawing kit for the code-drawn README and catalog images.
// Palette follows assets/icon.svg: charcoal #12161E and amber #E8A33A.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const CJK_FAMILIES = ["Noto Sans SC", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei"];
// run.mjs swaps this list for the first family that is installed: resvg reads only the first name of a list.
export const CJK = CJK_FAMILIES.map((name) => `'${name}'`).join(", ");
export const FONT = `Inter, ${CJK}, sans-serif`;
// Chinese images lead with the CJK family so its bold face is chosen for headings.
export const FONT_ZH = `${CJK}, Inter, sans-serif`;
export const fontFor = (lang) => (lang === "en" ? FONT : FONT_ZH);
export const MONO = "'DejaVu Sans Mono', monospace";
export const INK = { title: "#F6F7FA", body: "#B4BDCB", muted: "#7F8A9C", amber: "#E8A33A", amberSoft: "#F8CF84" };

export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The app mark from assets/icon.svg, drawn in a 256-unit box.
export const owlMark = (x, y, size) => `<g transform="translate(${x} ${y}) scale(${size / 256})">
    <path fill="#E8A33A" d="M54 90 43 62Q40 54 49 56L82 65Q128 50 174 65L207 56Q216 54 213 62L202 90C225 142 204 218 128 218C52 218 31 142 54 90Z"/>
    <path fill="#F8CF84" d="M128 100C108 65 57 79 57 119C57 153 96 173 128 145C160 173 199 153 199 119C199 79 148 65 128 100Z"/>
    <circle cx="94" cy="119" r="27" fill="#12161E"/><circle cx="100" cy="112" r="9.1" fill="#FFF1D1"/>
    <circle cx="162" cy="119" r="27" fill="#12161E"/><circle cx="168" cy="112" r="9.1" fill="#FFF1D1"/>
    <path fill="#12161E" d="M120 141Q118 138 122 138H134Q138 138 136 141L130 150Q128 153 126 150Z"/>
    <path d="M116 181 128 190 140 181" stroke="#BA7820" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </g>`;

// An agent logo from assets/icons, embedded so the PNG needs no network.
export const agentIcon = (name, x, y, size) => {
  const svg = readFileSync(join(ROOT, "assets", "icons", `${name}.svg`), "utf8");
  return `<image x="${x}" y="${y}" width="${size}" height="${size}" href="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"/>`;
};

// Charcoal backdrop: warm glow, a receding floor grid and a soft vignette.
export const backdrop = (w, h, glowX, glowY) => {
  const horizon = Math.round(h * 0.62), vx = Math.round(w * glowX);
  const rays = Array.from({ length: 23 }, (_, i) => {
    const bx = Math.round(-w * 0.6 + (i * w * 2.2) / 22);
    return `<line x1="${vx}" y1="${horizon}" x2="${bx}" y2="${h + 40}"/>`;
  }).join("");
  const rungs = [0.06, 0.14, 0.25, 0.4, 0.6, 0.86].map((t) => {
    const y = Math.round(horizon + (h - horizon + 40) * t);
    return `<line x1="0" y1="${y}" x2="${w}" y2="${y}"/>`;
  }).join("");
  return `
  <defs>
    <radialGradient id="bgGlow" cx="${glowX}" cy="${glowY}" r="0.8">
      <stop offset="0" stop-color="#2C2415"/><stop offset="0.4" stop-color="#181C26"/><stop offset="1" stop-color="#10131A"/>
    </radialGradient>
    <radialGradient id="vignette" cx="0.5" cy="0.45" r="0.75">
      <stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.45"/>
    </radialGradient>
    <linearGradient id="floorFade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#E8A33A" stop-opacity="0"/><stop offset="1" stop-color="#E8A33A" stop-opacity="0.10"/>
    </linearGradient>
    <linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#202734"/><stop offset="1" stop-color="#171C26"/></linearGradient>
    <linearGradient id="cardEdge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.16"/><stop offset="0.35" stop-color="#FFFFFF" stop-opacity="0.05"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0.03"/></linearGradient>
    <radialGradient id="amberGlow"><stop offset="0" stop-color="#E8A33A" stop-opacity="0.42"/><stop offset="0.55" stop-color="#E8A33A" stop-opacity="0.10"/><stop offset="1" stop-color="#E8A33A" stop-opacity="0"/></radialGradient>
    <filter id="shadow" x="-15%" y="-20%" width="130%" height="160%"><feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#05070B" flood-opacity="0.55"/></filter>
    <linearGradient id="floorMaskGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF" stop-opacity="0"/><stop offset="0.35" stop-color="#FFF" stop-opacity="0.7"/><stop offset="1" stop-color="#FFF" stop-opacity="1"/></linearGradient>
    <mask id="floorMask"><rect y="${horizon}" width="${w}" height="${h - horizon}" fill="url(#floorMaskGrad)"/></mask>
    <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="22"/></filter>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bgGlow)"/>
  <g stroke="#E8A33A" stroke-opacity="0.09" stroke-width="1.2" mask="url(#floorMask)">${rays}${rungs}</g>
  <rect y="${horizon}" width="${w}" height="${h - horizon}" fill="url(#floorFade)"/>
  <rect width="${w}" height="${h}" fill="url(#vignette)"/>`;
};

// A raised glass card: gradient body, lit top edge, drop shadow and an optional accent strip.
export const card = (x, y, w, h, { r = 22, accent } = {}) => `
  <g filter="url(#shadow)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="url(#card)"/></g>
  <rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${h - 1}" rx="${r}" fill="none" stroke="url(#cardEdge)"/>
  ${accent ? `<rect x="${x}" y="${y + 18}" width="5" height="${h - 36}" rx="2.5" fill="${accent}"/><rect x="${x - 6}" y="${y + 18}" width="16" height="${h - 36}" rx="8" fill="${accent}" fill-opacity="0.18" filter="url(#soft)"/>` : ""}`;

export const glow = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#amberGlow)"/>`;

export const text = (x, y, s, { size = 22, weight = 400, fill = INK.body, anchor = "start", family = FONT, spacing } = {}) =>
  `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor !== "start" ? ` text-anchor="${anchor}"` : ""}${spacing ? ` letter-spacing="${spacing}"` : ""}>${esc(s)}</text>`;
