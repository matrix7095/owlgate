import { backdrop, esc, FONT, owlMark } from "./owl.mjs";

const COPY = {
  en: {
    eyebrow: "Plan review",
    title: "Four answers from Oracle",
    subtitle: "Your agent sends a short plan before it edits code.",
    plan: "Plan", planLines: ["Key the cache by host", "and project path"],
    oracle: "Oracle",
    rows: [
      { tag: "APPROVE", exit: "exit 0", head: "Go ahead", body: "Keep the watchpoints while coding." },
      { tag: "REVISE", exit: "exit 1", head: "Fix the blockers first", body: "Each blocker names its source." },
      { tag: "ASK_OWNER", exit: "exit 3", head: "Only you can decide", body: "Numbered options and a recommendation." },
      { tag: "CONFIRM", exit: "exit 3", head: "Passed, waiting for your OK", body: "Shown when plan confirmation is on." },
    ],
    footer: "Approval covers the plan. The commit still gets its own review before push.",
  },
  "zh-CN": {
    eyebrow: "方案审核",
    title: "Oracle 的四种答复",
    subtitle: "编程助手改代码前，先交一份简短方案。",
    plan: "方案", planLines: ["缓存键加上", "主机和项目路径"],
    oracle: "Oracle",
    rows: [
      { tag: "APPROVE", exit: "退出码 0", head: "可以动手", body: "写代码时留意提示的风险点。" },
      { tag: "REVISE", exit: "退出码 1", head: "先改掉阻塞项", body: "每个阻塞项都注明来源。" },
      { tag: "ASK_OWNER", exit: "退出码 3", head: "需要你来拍板", body: "附编号选项和推荐做法。" },
      { tag: "CONFIRM", exit: "退出码 3", head: "已通过，等你确认", body: "打开“方案先确认”时出现。" },
    ],
    footer: "批准只针对方案。提交在推送前还要单独审查。",
  },
};

const TONES = [
  { fill: "#1F3A2E", stroke: "#4ADE80", text: "#86EFAC" },
  { fill: "#3A2A1A", stroke: "#F59E0B", text: "#FCD34D" },
  { fill: "#2A2440", stroke: "#A78BFA", text: "#C4B5FD" },
  { fill: "#3A3018", stroke: "#E8A33A", text: "#F8CF84" },
];

export function planResultsSvg(lang = "en") {
  const c = COPY[lang], W = 1600, H = 900;
  // WenQuanYi has no bold face, so CJK headings get a thin stroke in their own colour.
  const bold = (fill) => (lang === "en" ? "" : ` stroke="${fill}" stroke-width="1.1"`);
  const planX = 96, planY = 330, planW = 300, planH = 190;
  const gateCX = 560, gateCY = 425;
  const rowX = 780, rowW = 724, rowH = 112, rowGap = 22, rowY0 = 232;
  const rows = c.rows.map((r, i) => {
    const y = rowY0 + i * (rowH + rowGap), t = TONES[i], midY = y + rowH / 2;
    const tagW = 196;
    return `
    <path d="M ${gateCX + 92} ${gateCY} C ${gateCX + 150} ${gateCY}, ${rowX - 70} ${midY}, ${rowX - 6} ${midY}" stroke="${t.stroke}" stroke-opacity="0.55" stroke-width="3" fill="none"/>
    <circle cx="${rowX - 6}" cy="${midY}" r="6" fill="${t.stroke}"/>
    <g filter="url(#shadow)"><rect x="${rowX}" y="${y}" width="${rowW}" height="${rowH}" rx="20" fill="url(#card)" stroke="#2C3442"/></g>
    <rect x="${rowX}" y="${y}" width="8" height="${rowH}" rx="4" fill="${t.stroke}"/>
    <rect x="${rowX + 32}" y="${y + 24}" width="${tagW}" height="38" rx="19" fill="${t.fill}" stroke="${t.stroke}" stroke-opacity="0.7"/>
    <text x="${rowX + 32 + tagW / 2}" y="${y + 50}" text-anchor="middle" font-family="'DejaVu Sans Mono', monospace" font-size="19" font-weight="700" fill="${t.text}">${esc(r.tag)}</text>
    <text x="${rowX + 32 + tagW / 2}" y="${y + 88}" text-anchor="middle" font-family="${FONT}" font-size="16" fill="#8B95A7">${esc(r.exit)}</text>
    <text x="${rowX + tagW + 64}" y="${y + 50}" font-family="${FONT}" font-size="30" font-weight="700" fill="#F5F7FA"${bold("#F5F7FA")}>${esc(r.head)}</text>
    <text x="${rowX + tagW + 64}" y="${y + 86}" font-family="${FONT}" font-size="21" fill="#AEB7C6">${esc(r.body)}</text>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop(W, H, "0.33", "0.5")}
  <text x="96" y="100" font-family="${FONT}" font-size="22" font-weight="700" letter-spacing="3" fill="#E8A33A"${bold("#E8A33A")}>${esc(c.eyebrow.toUpperCase())}</text>
  <text x="96" y="160" font-family="${FONT}" font-size="54" font-weight="800" fill="#F5F7FA"${bold("#F5F7FA")}>${esc(c.title)}</text>
  <text x="98" y="204" font-family="${FONT}" font-size="24" fill="#AEB7C6">${esc(c.subtitle)}</text>

  <g filter="url(#shadow)"><rect x="${planX}" y="${planY}" width="${planW}" height="${planH}" rx="22" fill="url(#card)" stroke="#2C3442"/></g>
  <rect x="${planX + 28}" y="${planY + 30}" width="44" height="54" rx="8" fill="#232A36" stroke="#3A4456"/>
  <path d="M ${planX + 38} ${planY + 48} h24 M ${planX + 38} ${planY + 60} h24 M ${planX + 38} ${planY + 72} h14" stroke="#8B95A7" stroke-width="3" stroke-linecap="round"/>
  <text x="${planX + 90}" y="${planY + 66}" font-family="${FONT}" font-size="30" font-weight="700" fill="#F5F7FA"${bold("#F5F7FA")}>${esc(c.plan)}</text>
  <text x="${planX + 30}" y="${planY + 128}" font-family="${FONT}" font-size="21" fill="#AEB7C6">${esc(c.planLines[0])}</text>
  <text x="${planX + 30}" y="${planY + 158}" font-family="${FONT}" font-size="21" fill="#AEB7C6">${esc(c.planLines[1])}</text>
  <path d="M ${planX + planW + 8} ${gateCY} H ${gateCX - 100}" stroke="#E8A33A" stroke-opacity="0.6" stroke-width="3" stroke-dasharray="2 10" stroke-linecap="round"/>
  <path d="M ${gateCX - 112} ${gateCY - 10} l 12 10 l -12 10" stroke="#E8A33A" stroke-opacity="0.8" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>

  <circle cx="${gateCX}" cy="${gateCY}" r="120" fill="#E8A33A" fill-opacity="0.16" filter="url(#soft)"/>
  <circle cx="${gateCX}" cy="${gateCY}" r="90" fill="#171C26" stroke="#E8A33A" stroke-opacity="0.55" stroke-width="2"/>
  <circle cx="${gateCX}" cy="${gateCY}" r="76" fill="none" stroke="#E8A33A" stroke-opacity="0.18" stroke-width="10"/>
  ${owlMark(gateCX - 56, gateCY - 70, 112)}
  <text x="${gateCX}" y="${gateCY + 132}" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="700" fill="#F5F7FA">${esc(c.oracle)}</text>
  ${rows}
  <text x="96" y="${H - 54}" font-family="${FONT}" font-size="21" fill="#8B95A7">${esc(c.footer)}</text>
</svg>`;
}
