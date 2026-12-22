import { fontFor, backdrop, card, INK, MONO, owlMark, text } from "./owl.mjs";

// What `git push` does with OwlGate's push check (ADR-0020): a reviewed commit pushes quietly, an unreviewed one pushes
// with a reminder, and an agent's force push to main or master is denied. Terminal lines are the real output, in English.
const COPY = {
  en: {
    eyebrow: "PUSH CHECK", title: "A missing review gets a reminder, not a block.",
    subtitle: "What happens when you or your agent run git push.",
    cards: [
      { head: "Reviewed commit", body: ["The last review of this", "commit passed."], outcome: "Pushes quietly" },
      { head: "Not reviewed yet", body: ["One reminder for each", "branch you push."], outcome: "Pushes, with a reminder" },
      { head: "Force-push to main", body: ["By an agent: a safety red line,", "not a review rule."], outcome: "Denied" },
    ],
    footer: "Want a hard stop? Require owlgate/review on your Git host. A missing review still shows in the panel and the commit status.",
  },
  "zh-CN": {
    eyebrow: "推送检查", title: "没审查的提交，只提醒，不拦截",
    subtitle: "你或编程助手运行 git push 时，会发生什么。",
    cards: [
      { head: "已审查的提交", body: ["这笔提交最近一次", "审查已通过。"], outcome: "照常推送" },
      { head: "还没审查", body: ["推送的每个分支", "各提醒一次。"], outcome: "照样推送，附带提醒" },
      { head: "助手强推 main", body: ["这是安全红线，", "不是审查规则。"], outcome: "拒绝执行" },
    ],
    footer: "想要强制审查？在代码平台把 owlgate/review 设为必需检查。没审查的提交，面板和提交状态里照样看得到。",
  },
};

const GREEN = "#4ADE80", RED = "#F87171";
const TONES = [GREEN, INK.amber, RED];
const PUSHED = "  a1b2c3d..e4f5a6b  fix -> fix";
const TERMINAL = [
  ["$ git push", PUSHED],
  ["$ git push", "owlgate: HEAD e4f5a6b has not passed", "Reviewer. Run `owlgate review`.", PUSHED],
  ["$ git push --force origin main", "owlgate: Force-pushing the default", "branch (main/master) by an Agent", "is blocked under L2 red-line ..."],
];

const icons = [
  (cx, cy, c) => `<path d="M ${cx - 13} ${cy + 1} l 9 9 l 17 -19" stroke="${c}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  (cx, cy, c) => `<path d="M ${cx - 12} ${cy + 8} h 24 l -4 -6 v -8 a 8 8 0 0 0 -16 0 v 8 Z" stroke="${c}" stroke-width="3.5" stroke-linejoin="round" fill="${c}" fill-opacity="0.18"/>
    <path d="M ${cx - 4} ${cy + 12} a 4 4 0 0 0 8 0" stroke="${c}" stroke-width="3.5" stroke-linecap="round" fill="none"/>`,
  (cx, cy, c) => `<path d="M ${cx - 11} ${cy - 11} L ${cx + 11} ${cy + 11} M ${cx + 11} ${cy - 11} L ${cx - 11} ${cy + 11}" stroke="${c}" stroke-width="5" stroke-linecap="round"/>`,
];

function terminal(x, y, w, lines, tone) {
  const rows = lines.map((line, i) => {
    const fill = line.startsWith("$") ? INK.title : line.startsWith("  ") ? INK.muted : i > 0 && tone !== GREEN ? tone : INK.body;
    return text(x + 20, y + 58 + i * 26, line, { family: MONO, size: 15, fill });
  }).join("");
  return `<rect x="${x}" y="${y}" width="${w}" height="${36 + 4 * 26 + 18}" rx="12" fill="#0E1118" stroke="#2A3240"/>
    ${[0, 1, 2].map((i) => `<circle cx="${x + 20 + i * 16}" cy="${y + 18}" r="4.5" fill="#3A4354"/>`).join("")}
    ${rows}`;
}

export function pushCheckSvg(lang = "en") {
  const T = (x, y, str, o = {}) => text(x, y, str, { family: fontFor(lang), ...o });
  const c = COPY[lang], W = 1600, H = 900;
  const x0 = 96, cardW = 452, gap = 24, cardY = 300, cardH = 480, lineY = 262;
  const center = (i) => x0 + i * (cardW + gap) + cardW / 2;
  const cards = c.cards.map((s, i) => {
    const x = x0 + i * (cardW + gap), cx = center(i), tone = TONES[i], pillY = cardY + cardH - 74;
    return `
  <path d="M ${cx} ${lineY} V ${cardY - 8}" stroke="${tone}" stroke-opacity="0.55" stroke-width="2.5"/>
  <circle cx="${cx}" cy="${lineY}" r="7" fill="${tone}"/>
  ${card(x, cardY, cardW, cardH, { r: 22 })}
  <circle cx="${x + 58}" cy="${cardY + 62}" r="30" fill="${tone}" fill-opacity="0.12" stroke="${tone}" stroke-opacity="0.6" stroke-width="2"/>
  ${icons[i](x + 58, cardY + 62, tone)}
  ${T(x + 108, cardY + 72, s.head, { size: 27, weight: 700, fill: INK.title })}
  ${T(x + 30, cardY + 138, s.body[0], { size: 21 })}
  ${T(x + 30, cardY + 168, s.body[1], { size: 21 })}
  ${terminal(x + 28, cardY + 196, cardW - 56, TERMINAL[i], tone)}
  <rect x="${x + 28}" y="${pillY}" width="${cardW - 56}" height="46" rx="23" fill="${tone}" fill-opacity="0.13" stroke="${tone}" stroke-opacity="0.55"/>
  ${T(cx, pillY + 31, s.outcome, { size: 21, weight: 700, fill: tone, anchor: "middle" })}`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop(W, H, 0.5, 0.5)}
  ${T(96, 98, c.eyebrow, { size: 21, weight: 700, fill: INK.amber, spacing: lang === "en" ? 3 : 2 })}
  ${T(94, 160, c.title, { size: 52, weight: 800, fill: INK.title })}
  ${T(97, 204, c.subtitle, { size: 23 })}
  ${owlMark(1392, 66, 112)}
  <path d="M ${center(0)} ${lineY} H ${center(2)}" stroke="${INK.amber}" stroke-opacity="0.55" stroke-width="3" stroke-dasharray="1 11" stroke-linecap="round"/>
  ${cards}
  <rect x="${center(1) - 86}" y="${lineY - 22}" width="172" height="44" rx="22" fill="#161B24" stroke="${INK.amber}" stroke-opacity="0.7" stroke-width="2"/>
  ${text(center(1), lineY + 6, "git push", { family: MONO, size: 19, weight: 700, fill: INK.amberSoft, anchor: "middle" })}
  ${T(96, H - 52, c.footer, { size: 20, fill: INK.muted })}
</svg>`;
}
