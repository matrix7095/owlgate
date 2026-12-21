// The app mark from assets/icon.svg as an SVG group, drawn in a 256-unit box.
export const owlMark = (x, y, size, { glow = false } = {}) => {
  const s = size / 256;
  return `<g transform="translate(${x} ${y}) scale(${s})">
    ${glow ? '<circle cx="128" cy="140" r="120" fill="url(#owlGlow)"/>' : ""}
    <path fill="#E8A33A" d="M54 90 43 62Q40 54 49 56L82 65Q128 50 174 65L207 56Q216 54 213 62L202 90C225 142 204 218 128 218C52 218 31 142 54 90Z"/>
    <path fill="#F8CF84" d="M128 100C108 65 57 79 57 119C57 153 96 173 128 145C160 173 199 153 199 119C199 79 148 65 128 100Z"/>
    <circle cx="94" cy="119" r="27" fill="#12161E"/><circle cx="100" cy="112" r="9.1" fill="#FFF1D1"/>
    <circle cx="162" cy="119" r="27" fill="#12161E"/><circle cx="168" cy="112" r="9.1" fill="#FFF1D1"/>
    <path fill="#12161E" d="M120 141Q118 138 122 138H134Q138 138 136 141L130 150Q128 153 126 150Z"/>
    <path d="M116 181 128 190 140 181" stroke="#BA7820" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </g>`;
};

export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Shared backdrop: charcoal with a soft amber glow and a faint dot grid.
export const backdrop = (w, h, glowX, glowY) => `
  <defs>
    <radialGradient id="bgGlow" cx="${glowX}" cy="${glowY}" r="0.75">
      <stop offset="0" stop-color="#2A2416"/><stop offset="0.45" stop-color="#171B24"/><stop offset="1" stop-color="#12161E"/>
    </radialGradient>
    <radialGradient id="owlGlow"><stop offset="0" stop-color="#E8A33A" stop-opacity="0.35"/><stop offset="1" stop-color="#E8A33A" stop-opacity="0"/></radialGradient>
    <pattern id="dots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="#FFFFFF" fill-opacity="0.05"/></pattern>
    <linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1E2430"/><stop offset="1" stop-color="#181D27"/></linearGradient>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.45"/></filter>
    <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="18"/></filter>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bgGlow)"/>
  <rect width="${w}" height="${h}" fill="url(#dots)"/>`;

export const FONT = "Inter, 'WenQuanYi Zen Hei', sans-serif";
