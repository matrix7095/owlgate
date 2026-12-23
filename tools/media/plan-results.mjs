import { fontFor, backdrop, card, esc, glow, INK, MONO, owlMark, text } from "./owl.mjs";

const COPY = {
  en: {
    eyebrow: "PLAN REVIEW", title: "Ask before you build: five answers",
    subtitle: "The agent writes a short plan first: what it wants to change, and why.",
    plan: "Plan", planLines: ["Key the cache by host", "and project path"], oracle: "Oracle",
    rows: [
      { tag: "APPROVE", exit: "exit 0", head: "Go ahead", body: "Watch the risks it points out." },
      { tag: "REVISE", exit: "exit 1", head: "Fix this first", body: "Each point says what it is based on." },
      { tag: "NO_CHANGE", exit: "exit 1", head: "Don't bother", body: "Says why, and when to ask again." },
      { tag: "ASK_OWNER", exit: "exit 3", head: "Only you can decide", body: "Numbered options and a suggestion." },
      { tag: "CONFIRM", exit: "exit 3", head: "Fine, waiting for your OK", body: "Only if you asked to see plans first." },
    ],
    footer: "This is about the idea only. The code gets its own check later.",
  },
  "zh-CN": {
    eyebrow: "方案审核", title: "动手前问一句，会有五种答复",
    subtitle: "Agent 先写一小段方案：想改什么，为什么。",
    plan: "方案", planLines: ["缓存键加上", "主机和项目路径"], oracle: "Oracle",
    rows: [
      { tag: "APPROVE", exit: "退出码 0", head: "可以动手", body: "写的时候，留意它提到的风险。" },
      { tag: "REVISE", exit: "退出码 1", head: "先把这几处改好", body: "每一处都写明依据。" },
      { tag: "NO_CHANGE", exit: "退出码 1", head: "别做了，不值得", body: "写明理由，还有什么时候值得再提。" },
      { tag: "ASK_OWNER", exit: "退出码 3", head: "这个得你来定", body: "给你几个选项和一个建议。" },
      { tag: "CONFIRM", exit: "退出码 3", head: "可以做，等你点头", body: "你要求先过目时才会出现。" },
    ],
    footer: "这里只看想法。代码写完，还要单独检查一遍。",
  },
};

const TONES = ["#4ADE80", "#F59E0B", "#94A3B8", "#A78BFA", "#E8A33A"];

export function planResultsSvg(lang = "en") {
  const T = (x, y, str, o = {}) => text(x, y, str, { family: fontFor(lang), ...o });
  const c = COPY[lang], W = 1600, H = 900;
  const planX = 96, planY = 368, planW = 300, planH = 176, gateCX = 572, gateCY = 456;
  const rowX = 792, rowW = 712, rowH = 108, rowGap = 16, rowY0 = 206, tagW = 188;
  const rows = c.rows.map((r, i) => {
    const y = rowY0 + i * (rowH + rowGap), tone = TONES[i], midY = y + rowH / 2;
    return `
    <path d="M ${gateCX + 96} ${gateCY} C ${gateCX + 160} ${gateCY}, ${rowX - 80} ${midY}, ${rowX - 10} ${midY}" stroke="${tone}" stroke-opacity="0.5" stroke-width="2.5" fill="none"/>
    <circle cx="${rowX - 10}" cy="${midY}" r="9" fill="${tone}" fill-opacity="0.25"/><circle cx="${rowX - 10}" cy="${midY}" r="4.5" fill="${tone}"/>
    ${card(rowX, y, rowW, rowH, { r: 20, accent: tone })}
    <rect x="${rowX + 30}" y="${y + 22}" width="${tagW}" height="38" rx="19" fill="${tone}" fill-opacity="0.13" stroke="${tone}" stroke-opacity="0.55"/>
    ${T(rowX + 30 + tagW / 2, y + 48, r.tag, { family: MONO, size: 18, weight: 700, fill: tone, anchor: "middle" })}
    ${T(rowX + 30 + tagW / 2, y + 86, r.exit, { size: 16, fill: INK.muted, anchor: "middle" })}
    ${T(rowX + tagW + 62, y + 50, r.head, { size: 29, weight: 700, fill: INK.title })}
    ${T(rowX + tagW + 62, y + 84, r.body, { size: 20 })}`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${backdrop(W, H, 0.36, 0.48)}
  ${T(96, 98, c.eyebrow, { size: 21, weight: 700, fill: INK.amber, spacing: lang === "en" ? 3 : 2 })}
  ${T(94, 160, c.title, { size: 56, weight: 800, fill: INK.title })}
  ${T(97, 204, c.subtitle, { size: 23 })}

  ${card(planX, planY, planW, planH, { r: 22 })}
  <rect x="${planX + 28}" y="${planY + 28}" width="44" height="54" rx="9" fill="#262E3C" stroke="#3B4558"/>
  <path d="M ${planX + 38} ${planY + 46} h24 M ${planX + 38} ${planY + 58} h24 M ${planX + 38} ${planY + 70} h14" stroke="${INK.amberSoft}" stroke-opacity="0.75" stroke-width="3" stroke-linecap="round"/>
  ${T(planX + 90, planY + 64, c.plan, { size: 30, weight: 700, fill: INK.title })}
  ${T(planX + 30, planY + 122, c.planLines[0], { size: 20 })}
  ${T(planX + 30, planY + 151, c.planLines[1], { size: 20 })}
  <path d="M ${planX + planW + 12} ${gateCY} H ${gateCX - 112}" stroke="${INK.amber}" stroke-opacity="0.65" stroke-width="3" stroke-dasharray="1 11" stroke-linecap="round"/>

  ${glow(gateCX, gateCY, 200)}
  <circle cx="${gateCX}" cy="${gateCY}" r="96" fill="#161B24" stroke="${INK.amber}" stroke-opacity="0.6" stroke-width="2"/>
  <circle cx="${gateCX}" cy="${gateCY}" r="80" fill="none" stroke="${INK.amber}" stroke-opacity="0.16" stroke-width="12"/>
  <circle cx="${gateCX}" cy="${gateCY}" r="112" fill="none" stroke="${INK.amber}" stroke-opacity="0.12" stroke-width="1.5" stroke-dasharray="3 9"/>
  ${owlMark(gateCX - 60, gateCY - 74, 120)}
  ${T(gateCX, gateCY + 146, c.oracle, { size: 26, weight: 700, fill: INK.title, anchor: "middle" })}
  ${rows}
  ${T(96, H - 52, c.footer, { size: 20, fill: INK.muted })}
</svg>`;
}

export { esc };
