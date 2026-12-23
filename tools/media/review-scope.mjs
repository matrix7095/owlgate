import { fontFor, backdrop, card, INK, MONO, owlMark, text } from "./owl.mjs";

// One branch, four runs of `owlgate review`. Bars are files: lit ones are read, dim ones are not.
// `kind` is the value of data.scope.kind in the JSON result.
const COPY = {
  en: {
    eyebrow: "CODE REVIEW", title: "Each review reads only what it needs",
    subtitle: "How much it reads depends on how the last review of the branch ended.",
    steps: [
      { kind: "full", head: "First review", body: ["Everything that changed", "on the branch."], verdict: "BLOCK" },
      { kind: "re_review", head: "After the fix", body: ["The problems from last time", "and the commits that fix them."], verdict: "PASS" },
      { kind: "incremental", head: "New work after PASS", body: ["Only what changed", "since that PASS."], verdict: "PASS" },
      { kind: "already_passed", head: "Same commit again", body: ["Nothing left to read.", "No new review starts."], verdict: "PASS" },
    ],
    read: "read", skipped: "not read again", blocker: "must fix",
  },
  "zh-CN": {
    eyebrow: "代码审查", title: "每次审查，只看该看的部分",
    subtitle: "看多少，要看这个分支上一次审查的结果。",
    steps: [
      { kind: "full", head: "第一次审查", body: ["这个分支上的", "全部改动。"], verdict: "BLOCK" },
      { kind: "re_review", head: "修完再审", body: ["上次挑出的问题，", "和修好它们的提交。"], verdict: "PASS" },
      { kind: "incremental", head: "通过后又有新改动", body: ["只看上次通过之后", "新增的部分。"], verdict: "PASS" },
      { kind: "already_passed", head: "同一笔提交再运行", body: ["没有要看的内容，", "不会开新的审查。"], verdict: "PASS" },
    ],
    read: "这次要看", skipped: "不用再看", blocker: "必须修",
  },
};

const GREEN = "#4ADE80", RED = "#F87171", DIM = "#2C3545";
const BAR_WIDTHS = [150, 196, 118, 208, 164, 134, 188, 104];
// What each run does with the files: r = read, b = blocker, f = blocker being verified, "." = not read again, " " = not there yet.
const ROWS = ["rrbrrr  ", "..f..r  ", "......rr", "........"];

const check = (cx, cy, r, stroke = GREEN) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${stroke}" fill-opacity="0.16" stroke="${stroke}" stroke-width="2"/>
    <path d="M ${cx - r * 0.42} ${cy + r * 0.04} l ${r * 0.3} ${r * 0.32} l ${r * 0.56} ${-r * 0.62}" stroke="${stroke}" stroke-width="${Math.max(2, r * 0.17)}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;

function files(x, y, w, rows) {
  const bars = [...rows].map((state, i) => {
    if (state === " ") return "";
    const by = y + 20 + i * 21, fill = state === "." ? DIM : state === "b" ? RED : INK.amber;
    const mark = state === "b" ? `<circle cx="${x + w - 26}" cy="${by + 5}" r="6" fill="${RED}"/>` : state === "f" ? check(x + w - 26, by + 5, 9) : "";
    return `<rect x="${x + 20}" y="${by}" width="${BAR_WIDTHS[i]}" height="10" rx="5" fill="${fill}"${state === "." ? "" : ' fill-opacity="0.92"'}/>${mark}`;
  }).join("");
  return `<rect x="${x}" y="${y}" width="${w}" height="198" rx="14" fill="#10141C" stroke="#2A3240"/>${bars}
    ${rows.trim().replaceAll(".", "") ? "" : check(x + w / 2, y + 99, 38)}`;
}

export function reviewScopeSvg(lang = "en") {
  const T = (x, y, str, o = {}) => text(x, y, str, { family: fontFor(lang), ...o });
  const c = COPY[lang], W = 1600, H = 900;
  const x0 = 96, cardW = 334, gap = 24, cardY = 300, cardH = 448, lineY = 262;
  const center = (i) => x0 + i * (cardW + gap) + cardW / 2;
  const tone = (verdict) => (verdict === "BLOCK" ? RED : GREEN);
  const steps = c.steps.map((s, i) => {
    const x = x0 + i * (cardW + gap), cx = center(i), inner = cardW - 56, color = tone(s.verdict);
    return `
  ${card(x, cardY, cardW, cardH)}
  <circle cx="${cx}" cy="${lineY}" r="17" fill="#161B24" stroke="${INK.amber}" stroke-width="2"/>
  ${T(cx, lineY + 6, String(i + 1), { size: 17, weight: 700, fill: INK.amberSoft, anchor: "middle" })}
  ${T(x + 28, cardY + 52, s.head, { size: 25, weight: 700, fill: INK.title })}
  ${files(x + 28, cardY + 80, inner, ROWS[i])}
  ${T(x + 28, cardY + 318, s.body[0], { size: 20 })}
  ${T(x + 28, cardY + 346, s.body[1], { size: 20 })}
  ${text(x + 28, cardY + 409, s.kind, { family: MONO, size: 16, fill: INK.muted })}
  <rect x="${x + cardW - 28 - 92}" y="${cardY + 385}" width="92" height="36" rx="18" fill="${color}" fill-opacity="0.13" stroke="${color}" stroke-opacity="0.55"/>
  ${text(x + cardW - 28 - 46, cardY + 409, s.verdict, { family: MONO, size: 16, weight: 700, fill: color, anchor: "middle" })}`;
  }).join("");
  const legend = [[INK.amber, c.read], [RED, c.blocker], [DIM, c.skipped]].map(([fill, label], i) => `
  <rect x="${x0 + i * 190}" y="${H - 68}" width="40" height="10" rx="5" fill="${fill}"/>
  ${T(x0 + 54 + i * 190, H - 56, label, { size: 19, fill: INK.muted })}`).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop(W, H, 0.5, 0.5)}
  ${T(96, 98, c.eyebrow, { size: 21, weight: 700, fill: INK.amber, spacing: lang === "en" ? 3 : 2 })}
  ${T(94, 160, c.title, { size: 54, weight: 800, fill: INK.title })}
  ${T(97, 204, c.subtitle, { size: 23 })}
  ${owlMark(1392, 66, 112)}
  <path d="M ${center(0)} ${lineY} H ${center(3)}" stroke="${INK.amber}" stroke-opacity="0.55" stroke-width="3" stroke-dasharray="1 11" stroke-linecap="round"/>
  ${steps}
  ${legend}
</svg>`;
}
