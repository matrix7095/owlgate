import { FONT, agentIcon, backdrop, card, INK, owlMark, text } from "./owl.mjs";

const COPY = {
  tag: "Example setup", title: "Three models in Orca", subtitle: "How do we keep two hosts with the same path distinct?",
  steps: [
    { icon: "antigravity", model: "Gemini 4 Carbon", role: "Plan", line: "Key the cache by host ID and project path." },
    { icon: "claude", model: "Fable 5.2", role: "Plan review", line: "What if the old host responds after the switch?" },
    { icon: "openai-dark", model: "GPT-6.3-Astra", role: "Code review", line: "Check that late responses cannot replace newer data." },
  ],
  policy: "Policy", policyNote: "First choices only", prefer: "Prefer cross-family",
  roles: [
    { role: "Reviewer", icon: "openai-dark", model: "GPT-6.3-Astra", meta: "Codex · high" },
    { role: "Oracle", icon: "claude", model: "Fable 5.2", meta: "Claude · high" },
  ],
  policyFoot: "Selection depends on policy and quota.",
  footer: "OwlGate routes reviews through Orca. No need to copy plans, diffs or feedback between sessions.",
};

export function modelRoutingSvg() {
  const T = (x, y, str, o = {}) => text(x, y, str, { family: FONT, ...o });
  const c = COPY, W = 1500, H = 938;
  const steps = c.steps.map((s, i) => {
    const y = 406 + i * 152;
    return `
    <circle cx="104" cy="${y - 10}" r="34" fill="#1D2330" stroke="#FFFFFF" stroke-opacity="0.10"/>
    ${agentIcon(s.icon, 84, y - 30, 40)}
    ${i < 2 ? `<line x1="104" y1="${y + 30}" x2="104" y2="${y + 112}" stroke="${INK.amber}" stroke-opacity="0.35" stroke-width="2" stroke-dasharray="2 8" stroke-linecap="round"/>` : ""}
    ${T(162, y + 4, s.model, { size: 36, weight: 700, fill: INK.title })}
    <rect x="534" y="${y - 24}" width="${170}" height="38" rx="19" fill="${INK.amber}" fill-opacity="0.12" stroke="${INK.amber}" stroke-opacity="0.45"/>
    ${T(534 + (85), y + 2, s.role, { size: 19, weight: 700, fill: INK.amberSoft, anchor: "middle" })}
    ${T(162, y + 54, s.line, { size: 23 })}`;
  }).join("");
  const px = 858, py = 196, pw = 566, ph = 606;
  const roles = c.roles.map((r, i) => {
    const y = py + 132 + i * 226;
    return `
    <line x1="${px + 40}" y1="${y - 40}" x2="${px + pw - 40}" y2="${y - 40}" stroke="#FFFFFF" stroke-opacity="0.07"/>
    ${T(px + 40, y + 6, r.role, { size: 28, weight: 700, fill: INK.title })}
    ${T(px + pw - 40, y + 6, c.prefer, { size: 20, fill: INK.muted, anchor: "end" })}
    <rect x="${px + 40}" y="${y + 36}" width="${pw - 80}" height="104" rx="16" fill="#12161E" fill-opacity="0.55" stroke="#FFFFFF" stroke-opacity="0.06"/>
    ${agentIcon(r.icon, px + 64, y + 66, 44)}
    ${T(px + 128, y + 80, r.model, { size: 28, weight: 700, fill: INK.title })}
    ${T(px + 128, y + 116, r.meta, { size: 19, fill: INK.muted })}`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop(W, H, 0.3, 0.42)}
  ${owlMark(62, 40, 70)}
  ${T(150, 90, "OwlGate", { size: 40, weight: 800, fill: INK.title })}
  ${T(W - 76, 88, c.tag, { size: 22, fill: INK.muted, anchor: "end" })}
  <line x1="74" y1="138" x2="${W - 74}" y2="138" stroke="#FFFFFF" stroke-opacity="0.08"/>
  ${T(70, 250, c.title, { size: 60, weight: 800, fill: INK.title })}
  ${T(74, 300, c.subtitle, { size: 25 })}
  ${steps}
  ${card(px, py, pw, ph, { r: 26 })}
  ${T(px + 40, py + 60, c.policy, { size: 32, weight: 800, fill: INK.title })}
  ${T(px + pw - 40, py + 58, c.policyNote, { size: 20, fill: INK.muted, anchor: "end" })}
  ${roles}
  <line x1="${px + 40}" y1="${py + ph - 82}" x2="${px + pw - 40}" y2="${py + ph - 82}" stroke="#FFFFFF" stroke-opacity="0.07"/>
  ${T(px + 40, py + ph - 38, c.policyFoot, { size: 19, fill: INK.muted })}
  ${T(74, H - 64, c.footer, { size: 21, fill: INK.muted })}
</svg>`;
}
