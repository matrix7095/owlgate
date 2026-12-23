import { fontFor, INK, owlMark, text } from "./owl.mjs";

// The walkthroughs drawn as GIF frames: one improvement round (README), a review case and overnight delegation.
// Each function returns [{ svg, delay }] with delay in milliseconds. Key frames hold the story; short frames between
// them only move the progress line, so the layout stays still while the reader takes in each step.
const MONO = "'JetBrains Mono', 'DejaVu Sans Mono', monospace";
const GREEN = "#7EE2A8", RED = "#FF7B7E", BLUE = "#7CC4F5", DIM = "#566174";

const ICON = {
  branch: '<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>', x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};
const icon = (name, x, y, size, color, width = 2) =>
  `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</g>`;

// GIF frames have 256 colours each, so these scenes stay flat: a solid charcoal ground with a faint dot grid, flat
// cards with a hairline edge and no glows, shadows or gradients that would band.
const ground = (w, h) => `<defs><pattern id="dots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="#1E2430"/></pattern></defs>
  <rect width="${w}" height="${h}" fill="#12161E"/><rect y="72" width="${w}" height="${h - 72}" fill="url(#dots)"/>`;
const card = (x, y, w, h, { r = 18 } = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="#1A202B"/><rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${h - 1}" rx="${r}" fill="none" stroke="#2B3342"/>`;

const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

// Top bar: owl, name, context, and the example counter on the right, with a progress line under it.
const topBar = (w, lang, { context, contextIcon, counter, progress }) => {
  const T = (x, y, s, o = {}) => text(x, y, s, { family: fontFor(lang), ...o });
  return `${owlMark(34, 18, 34)}${T(78, 44, "OwlGate", { size: 22, weight: 700, fill: INK.title })}
    <line x1="182" y1="24" x2="182" y2="46" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="1.5"/>
    ${icon(contextIcon, 198, 26, 18, INK.muted)}${T(224, 41, context, { size: 17, fill: INK.body, family: contextIcon === "branch" ? MONO : fontFor(lang) })}
    ${T(w - 36, 41, counter, { size: 14, weight: 700, fill: INK.amber, anchor: "end", spacing: 1.6 })}
    <rect x="0" y="68" width="${w}" height="2" fill="#FFFFFF" fill-opacity="0.06"/>
    <rect x="0" y="68" width="${Math.round(w * progress)}" height="2" fill="${INK.amber}"/>
    <circle cx="${Math.round(w * progress)}" cy="69" r="4" fill="${INK.amberSoft}"/>`;
};

const pill = (x, cy, label, color, lang, { anchor = "end" } = {}) => {
  const size = 15, w = [...label].reduce((a, ch) => a + (/[\u2E80-\u9FFF]/.test(ch) ? size : size * 0.62), 0) + 26;
  const left = anchor === "end" ? x - w : x;
  return `<rect x="${left}" y="${cy - 15}" width="${w}" height="30" rx="15" fill="${color}" fill-opacity="0.14" stroke="${color}" stroke-opacity="0.45"/>
    ${text(left + w / 2, cy + 5.5, label, { size, weight: 700, fill: color, anchor: "middle", family: fontFor(lang) })}`;
};

const REVIEW = {
  en: {
    counter: (n) => `REAL CASE 0${n} / 04`, timeline: "Review history",
    steps: [
      { title: "Plan approved", sub: ["The plan changes how OwlGate", "parses its command flags."], code: [["$", "owlgate oracle plan plan.md"]] },
      { title: "Commit blocked", sub: ["--skip false should mean “do not skip”.", "The new code treats it as --skip."], code: [["$", "owlgate review"], ["-", "--skip false → skip = true"]] },
      { title: "Author fixes it", sub: ["The parser now keeps", "an explicit false."], code: [["-", "--skip false → skip = true"], ["+", "--skip false → skip = false"]] },
      { title: "Fix passes", sub: ["Codex reviews the new commit.", "Both issues are resolved."], code: [["$", "owlgate review"]] },
    ],
    rows: [
      { label: "Plan", by: "Claude", verdict: "Approve", tone: GREEN, note: "Claude · no blocking issues" },
      { label: "First review", by: "Codex", verdict: "Block", tone: RED, note: "Codex · --skip false still skips" },
      { label: "Second review", by: "Codex", verdict: "Pass", tone: GREEN, note: "Codex · both issues resolved" },
    ],
  },
  zh: {
    counter: (n) => `真实案例 0${n} / 04`, timeline: "审查记录",
    steps: [
      { title: "方案获批", sub: ["方案要修改 OwlGate", "解析命令参数的方式。"], code: [["$", "owlgate oracle plan plan.md"]] },
      { title: "提交被拦下", sub: ["--skip false 本应表示不跳过，", "新代码却当成了 --skip。"], code: [["$", "owlgate review"], ["-", "--skip false → skip = true"]] },
      { title: "作者修复", sub: ["修改解析逻辑，", "明确写出的 false 会保留。"], code: [["-", "--skip false → skip = true"], ["+", "--skip false → skip = false"]] },
      { title: "复审通过", sub: ["Codex 审查新的提交，", "两个问题都已解决。"], code: [["$", "owlgate review"]] },
    ],
    rows: [
      { label: "方案", by: "Claude", verdict: "批准", tone: GREEN, note: "Claude · 没有阻塞问题" },
      { label: "第一次审查", by: "Codex", verdict: "拦截", tone: RED, note: "Codex · --skip false 仍会跳过" },
      { label: "第二次审查", by: "Codex", verdict: "通过", tone: GREEN, note: "Codex · 两个问题都已解决" },
    ],
  },
};

// How many timeline rows have a verdict at each step. In the review case, R2 starts only after the fix.
const REVIEW_DONE = [1, 2, 2, 3], IMPROVE_DONE = [1, 2, 3, 4];

// One improvement round, as recorded in PR #357: found by an agent, approved, reviewed and merged by the owner.
const IMPROVE = {
  en: {
    counter: (n) => `REAL CASE 0${n} / 04`, timeline: "Who did what",
    steps: [
      { title: "Problem found", sub: ["After a review, a message wakes the", "agent again. It needs no action."], code: [["!", "1 orchestration message"]] },
      { title: "Plan reviewed", sub: ["Before any code is written, OwlGate", "judges if the change is worth making."], code: [["$", "owlgate oracle plan plan.md"]] },
      { title: "Code reviewed", sub: ["About seven lines of product code,", "reviewed by another agent."], code: [["$", "owlgate review"]] },
      { title: "Stops at the PR", sub: ["The agent does not merge its own", "work. The owner decides."], code: [["+", "PR #357 merged"]] },
    ],
    rows: [
      { label: "Problem", by: "Agent", verdict: "Found", tone: BLUE, note: "Agent · on its own initiative" },
      { label: "Plan", by: "OwlGate", verdict: "Approve", tone: GREEN, note: "OwlGate · in the first round" },
      { label: "Code", by: "Another agent", verdict: "Pass", tone: GREEN, note: "Another agent · review passed" },
      { label: "Merge", by: "Owner", verdict: "Merged", tone: INK.amber, note: "Owner · final decision" },
    ],
  },
  zh: {
    counter: (n) => `真实案例 0${n} / 04`, timeline: "谁做了什么",
    steps: [
      { title: "发现问题", sub: ["审查结束后，Agent 又被唤醒，", "但这条消息不需要处理。"], code: [["!", "1 orchestration message"]] },
      { title: "审核方案", sub: ["写代码之前，由 OwlGate", "判断改动是否值得做。"], code: [["$", "owlgate oracle plan plan.md"]] },
      { title: "审查代码", sub: ["产品代码改了约 7 行，", "由另一个 Agent 审查。"], code: [["$", "owlgate review"]] },
      { title: "停在 PR", sub: ["Agent 不合并自己的代码，", "由项目负责人决定。"], code: [["+", "PR #357 merged"]] },
    ],
    rows: [
      { label: "问题", by: "Agent", verdict: "已发现", tone: BLUE, note: "Agent · 主动发现" },
      { label: "方案", by: "OwlGate", verdict: "批准", tone: GREEN, note: "OwlGate · 第一轮通过" },
      { label: "代码", by: "另一个 Agent", verdict: "通过", tone: GREEN, note: "另一个 Agent · 审查通过" },
      { label: "合并", by: "项目负责人", verdict: "已合并", tone: INK.amber, note: "项目负责人 · 最终决定" },
    ],
  },
};

// A case on the left (step, command) and its timeline on the right, newest on top. `done` is how many rows have a verdict.
function caseFrame(lang, copy, { context, done: doneRows, stepIndex, progress }) {
  const c = copy[lang === "en" ? "en" : "zh"], step = c.steps[stepIndex], W = 1080, H = 480;
  const T = (x, y, s, o = {}) => text(x, y, s, { family: fontFor(lang), ...o });
  // Left: step number, title, two lines and the command or diff it runs.
  let left = `<circle cx="74" cy="132" r="20" fill="${INK.amber}"/>
    ${text(74, 139, `0${stepIndex + 1}`, { size: 17, weight: 800, fill: "#12161E", anchor: "middle" })}
    ${T(108, 145, step.title, { size: 38, weight: 700, fill: INK.title })}
    ${step.sub.map((l, i) => T(56, 200 + i * 32, l, { size: 21, fill: INK.body })).join("")}
    ${card(56, 290, 448, 60 + step.code.length * 34, { r: 16 })}
    <circle cx="80" cy="312" r="5" fill="#FF5F57" fill-opacity="0.8"/><circle cx="98" cy="312" r="5" fill="#FEBC2E" fill-opacity="0.8"/><circle cx="116" cy="312" r="5" fill="#28C840" fill-opacity="0.8"/>`;
  step.code.forEach(([sigil, line], i) => {
    const color = sigil === "-" ? RED : sigil === "+" ? GREEN : INK.amber, y = 352 + i * 34;
    if (sigil !== "$") left += `<rect x="72" y="${y - 23}" width="416" height="32" rx="6" fill="${color}" fill-opacity="0.10"/>`;
    left += `${text(86, y, sigil, { size: 20, weight: 700, fill: color, family: MONO })}${text(112, y, line, { size: 20, fill: sigil === "$" ? INK.title : color, family: MONO })}`;
  });
  // Right: the timeline, joined by a rail.
  const x0 = 572, cw = 472, n = c.rows.length, gap = n === 3 ? 98 : 70, y0 = n === 3 ? 190 : 178;
  let right = `${card(x0, 100, cw, 340, { r: 20 })}${T(x0 + 28, 140, c.timeline, { size: 15, weight: 700, fill: INK.muted, spacing: lang === "en" ? 1.2 : 0 })}
    <line x1="${x0 + 40}" y1="${y0}" x2="${x0 + 40}" y2="${y0 + (n - 1) * gap + 2}" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="2"/>`;
  c.rows.map((_, i) => n - 1 - i).forEach((rowIndex, slot) => {
    const row = c.rows[rowIndex], y = y0 + slot * gap, done = rowIndex < doneRows, tone = done ? row.tone : DIM;
    right += `<circle cx="${x0 + 40}" cy="${y}" r="${done ? 8 : 6}" fill="${done ? tone : "#232A36"}" stroke="${tone}" stroke-width="2"/>
      ${T(x0 + 64, y + 7, row.label, { size: 21, weight: 700, fill: done ? INK.title : DIM })}
      ${T(x0 + 64, y + (n === 3 ? 36 : 31), done ? row.note : row.by, { size: 16, fill: done ? INK.body : DIM })}
      ${done ? pill(x0 + cw - 28, y, row.verdict, row.tone, lang) : T(x0 + cw - 44, y + 7, "—", { size: 20, fill: DIM, anchor: "middle" })}`;
  });
  return svg(W, H, `${ground(W, H)}${topBar(W, lang, { context, contextIcon: "branch", counter: c.counter(stepIndex + 1), progress })}${left}${right}`);
}

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

function caseDemo(lang, copy, context, done, holds) {
  const frames = [], frame = (stepIndex, progress) => caseFrame(lang, copy, { context, done: done[stepIndex], stepIndex, progress });
  for (let i = 0; i < 4; i++) {
    frames.push({ svg: frame(i, (i + 1) / 4), delay: holds[i] });
    if (i < 3) for (let k = 1; k <= 4; k++) frames.push({ svg: frame(i, (i + 1 + ease(k / 5)) / 4), delay: 60 });
  }
  return frames;
}

export const improveDemo = (lang) => caseDemo(lang, IMPROVE, "PR #357", IMPROVE_DONE, [2700, 2550, 2650, 3000]);
export const reviewDemo = (lang) => caseDemo(lang, REVIEW, "PR #178", REVIEW_DONE, [2400, 2750, 2550, 3000]);

const DELEGATION = {
  en: {
    context: "Overnight delegation", counter: "EXAMPLE",
    head: ["Keep work moving", "overnight."], body: ["While you are away, Oracle settles", "small choices within your limits."],
    note: "High-risk decisions wait for you.",
    rows: [["23:00", "Delegation starts", "Just this repo, for 8 hours."], ["01:20", "A choice comes up", "Reuse a function or write a new one?"], ["01:21", "Oracle picks reuse", "The agent continues writing tests."]],
  },
  zh: {
    context: "智能托管", counter: "示例",
    head: ["别让一个小决定", "卡住一整晚。"], body: ["你不在时，授权范围内的小选择", "由 Oracle 决定，Agent 继续工作。"],
    note: "高风险决定仍由你确认。",
    rows: [["23:00", "睡前开启托管", "仅当前仓库，托管 8 小时。"], ["01:20", "遇到一个小选择", "复用现有函数，还是另写一个？"], ["01:21", "Oracle 选择复用", "现有函数够用，Agent 继续写测试。"]],
  },
};

function delegationFrame(lang, shown, progress) {
  const c = DELEGATION[lang === "en" ? "en" : "zh"], W = 1100, H = 500;
  const T = (x, y, s, o = {}) => text(x, y, s, { family: fontFor(lang), ...o });
  const left = `
    ${T(56, 158, c.head[0], { size: 42, weight: 700, fill: INK.title })}${T(56, 212, c.head[1], { size: 42, weight: 700, fill: INK.amber })}
    ${c.body.map((l, i) => T(56, 270 + i * 32, l, { size: 21, fill: INK.body })).join("")}
    ${card(56, 352, 476, 64, { r: 16 })}${icon("shield", 78, 372, 24, INK.amber)}${T(116, 391, c.note, { size: 18, weight: 600, fill: INK.amberSoft })}`;
  const x0 = 572, cw = 492;
  let right = `${card(x0, 104, cw, 348, { r: 20 })}
    <line x1="${x0 + 118}" y1="168" x2="${x0 + 118}" y2="384" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="2"/>`;
  c.rows.forEach(([time, title, sub], i) => {
    const y = 168 + i * 108, on = i < shown, last = i === 2;
    const tone = on ? (last ? GREEN : INK.amber) : DIM;
    right += `${text(x0 + 32, y + 7, time, { size: 20, weight: 700, fill: on ? INK.title : DIM, family: MONO })}
      <circle cx="${x0 + 118}" cy="${y}" r="${on ? 9 : 6}" fill="${on ? tone : "#232A36"}" stroke="${tone}" stroke-width="2"/>
      ${on && last ? icon("check", x0 + 112, y - 6, 12, "#12161E", 3.4) : ""}
      ${T(x0 + 144, y + 8, title, { size: 22, weight: 700, fill: on ? (last ? GREEN : INK.title) : DIM })}
      ${T(x0 + 144, y + 38, sub, { size: 17, fill: on ? INK.body : DIM })}`;
  });
  return svg(W, H, `${ground(W, H)}${topBar(W, lang, { context: c.context, contextIcon: "moon", counter: c.counter, progress })}${left}${right}`);
}

export function delegationDemo(lang) {
  const holds = [2300, 2900, 4000], frames = [];
  for (let i = 0; i < 3; i++) {
    frames.push({ svg: delegationFrame(lang, i + 1, (i + 1) / 3), delay: holds[i] });
    if (i < 2) for (let k = 1; k <= 4; k++) frames.push({ svg: delegationFrame(lang, i + 1, (i + 1 + ease(k / 5)) / 3), delay: 60 });
  }
  return frames;
}

