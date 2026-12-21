import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { esc } from "./owl.mjs";

// Static recreations of the Orca side panel views that README and the docs site show.
// They copy the layout of the real panel (src/apps/plugin/panel) at its 480 px README width, use the panel's own
// strings (messages/*.json) and the shared demo story (fix/panel-host-cache), and take the version from package.json.
// Draw only what the panel has: when a view changes in the panel, change it here too.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VERSION = `v${JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version}`;

const W = 480;
const C = {
  bg: "#171717", surface: "#262626", raised: "#3B3B3B", inset: "#202020", line: "#2C2C2C", border: "#3A3A3A",
  pill: "#E5E5E5", onPill: "#171717", text: "#EDEDED", muted: "#A3A3A3", dim: "#6B6B6B",
  green: "#7EE2A8", greenDot: "#86EFAC", red: "#FF6B6E", redBadge: "#A34647",
  activeBg: "#1C3326", activeLine: "#2F5A3F", dangerBg: "#2A1516", dangerLine: "#8C3638",
};
const LATIN = "'JetBrains Mono', 'DejaVu Sans Mono', monospace";
const CJK = "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Source Han Sans SC', 'WenQuanYi Zen Hei', sans-serif";
const isWide = (ch) => /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFF60\u3000-\u303F]/.test(ch);

// Mono advance is 0.6 em; CJK and full-width punctuation take 1 em.
export const measure = (s, size) => [...String(s)].reduce((w, ch) => w + (isWide(ch) ? 1 : 0.6) * size, 0);

// Split into Latin and CJK runs and draw each as its own <text> at a measured x, so every run gets a family with the
// right weight (resvg's font fallback ignores weight) and mixed lines keep the monospace grid.
const runs = (s) => {
  const out = [];
  for (const ch of String(s)) {
    const wide = isWide(ch);
    if (out.length && out.at(-1).wide === wide) out.at(-1).s += ch;
    else out.push({ wide, s: ch });
  }
  return out;
};

const T = (x, y, s, { size = 12, weight = 400, fill = C.text, anchor = "start" } = {}) => {
  const total = measure(s, size);
  let cx = anchor === "end" ? x - total : anchor === "middle" ? x - total / 2 : x;
  return runs(s).map((r) => {
    const el = r.s.trim() ? `<text x="${cx.toFixed(2)}" y="${y}" font-family="${r.wide ? CJK : LATIN}" font-size="${size}" font-weight="${weight}" fill="${fill}" xml:space="preserve">${esc(r.s)}</text>` : "";
    cx += measure(r.s, size);
    return el;
  }).join("");
};
// Several styled pieces on one line, laid out left to right with measured widths.
const line = (x, y, parts) => {
  let cx = x;
  return parts.map(([s, o = {}]) => { const out = T(cx, y, s, o); cx += measure(s, o.size ?? 12); return out; }).join("");
};
const rect = (x, y, w, h, r, fill, stroke) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${stroke ? ` stroke="${stroke}"` : ""}/>`;
const pillBadge = (x, cy, s, { bg, fg, stroke, size = 12, weight = 700, padX = 7, h = 20, anchor = "start" }) => {
  const w = measure(s, size) + padX * 2, left = anchor === "end" ? x - w : x;
  return `${rect(left, cy - h / 2, w, h, h / 2, bg, stroke)}${T(left + padX, cy + size * 0.36, s, { size, weight, fill: fg })}`;
};
const button = (x, cy, s, { anchor = "start", filled = false, plain = false, h = 24, size = 12 } = {}) => {
  const w = measure(s, size) + 18, left = anchor === "end" ? x - w : x;
  const body = plain ? "" : filled ? rect(left, cy - h / 2, w, h, 7, C.pill) : rect(left + 0.5, cy - h / 2 + 0.5, w - 1, h - 1, 7, C.bg, C.border);
  return `${body}${T(left + 9, cy + size * 0.36, s, { size, weight: 700, fill: filled ? C.onPill : C.text })}`;
};
const divider = (y, x1 = 12, x2 = W - 12) => `<line x1="${x1}" y1="${y + 0.5}" x2="${x2}" y2="${y + 0.5}" stroke="${C.line}"/>`;
const dot = (x, cy, fill) => `<circle cx="${x}" cy="${cy}" r="3.2" fill="${fill}"/>`;

// Lucide-style icons (ISC), drawn as 24-unit strokes.
const icon = (paths, x, y, size, color = C.text, width = 2) =>
  `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;
const ICONS = {
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  down: '<path d="m6 9 6 6 6-6"/>', up: '<path d="m18 15-6-6-6 6"/>', right: '<path d="m9 18 6-6-6-6"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
};

const COPY = {
  en: {
    active: "Active", local: "Local", tabs: ["Worktree", "Project", "Host"], delegate: "Delegate",
    hostSub: "2 project(s) · 3 worktree(s)", humanBadge: "1 human",
    time: "Time", tokens: "Tokens", issues: "Issues", left: "3 left ·", fixed: "3 fixed", oneFixed: "1 fixed",
    running: "1 running", passed: "1 passed", all: "All 3", attention: "Needs attention 1",
    groupA: "2 · 1 running", groupB: "1 · 1 human",
    rowRat: "Review R3 · Running", rowAmp: "Pass · 2 fixed", rowKrill: "Human · Review R3",
    now: "just now", m8: "8m ago", m40: "40m ago", m6: "6m ago", m11: "11m ago", m17: "17m ago",
    pass: "Pass", block: "Block", approve: "Approve",
    diff: ["Diff", "Uncommitted · 0 file(s) ·"],
    r2: "Review R2", r1: "Review R1", plan: "Plan",
    r2Sum: "52s · 11.2K · Host IDs now isolate cache entries", r1Sum: "1m44s · 14.2K · Cache key missing host ID",
    planSum: "1m04s · 8.6K · After a host switch, ignore late rep…",
    planTrigger: "Trigger: plan-panel-cache.md", planBody: ["After a host switch, ignore late replies from the previous", "host."],
    resume: "Resume · restarts agent",
    fixTrigger: "Trigger: Rule #2 · src/** changed", verified: "Verified 1 fix(es) this round", fixedBadge: "Fixed", fixedItem: "Cache key missing hostId",
    leaseTitle: "Grant delegation lease", ttl: ["2h", "4h", "8h", "Until 09:00"], scopes: ["Current repo only", "All repos on this host"],
    leaseNote: ["Returns to online automatically on expiry; L2 red lines are", "never delegated"], grant: "Grant lease", cancel: "Cancel",
    back: "← Timeline", settings: "Settings", policyTabs: ["Policy", "Host & System"], scope: "Scope", scopeTabs: ["Repo owlgate", "Global default"],
    overrides: "3 repo override(s); rest inherit global", clear: "Clear overrides",
    reviewer: ["Reviewer", "Code review"], override: "Override", oracle: ["Oracle", "Plan · Decide · Arbitrate"], global: "Global",
    picks: "Picks first available in order", prefer: "Prefer cross", primary: "Primary", add: "Add candidate",
    rubrics: "Rubrics", rubricsSub: "5 active · 400/800 tok",
  },
  zh: {
    active: "运行中", local: "本地", tabs: ["worktree", "项目", "机器"], delegate: "托管",
    hostSub: "2 个项目 · 3 个 worktree", humanBadge: "1 需人工",
    time: "耗时", tokens: "消耗", issues: "问题", left: "剩 3 ·", fixed: "修 3", oneFixed: "修 1",
    running: "1 进行中", passed: "1 已放行", all: "全部 3", attention: "待处理 1",
    groupA: "2 · 1 进行中", groupB: "1 · 1 需人工",
    rowRat: "审查 R3 · 进行中", rowAmp: "放行 · 修 2", rowKrill: "需人工 · 审查 R3",
    now: "刚刚", m8: "8分钟前", m40: "40分钟前", m6: "6分钟前", m11: "11分钟前", m17: "17分钟前",
    pass: "放行", block: "拦截", approve: "批准",
    diff: ["改动", "未提交 · 0 个文件 ·"],
    r2: "审查 R2", r1: "审查 R1", plan: "方案",
    r2Sum: "52s · 11.2K · 缓存已按主机 ID 隔离", r1Sum: "1m44s · 14.2K · 缓存键缺少主机 ID",
    planSum: "1m04s · 8.6K · 切换主机后，忽略上一台主机迟到的响应。",
    planTrigger: "触发：plan-panel-cache.md", planBody: ["切换主机后，忽略上一台主机迟到的响应。"],
    resume: "恢复会话 · 会重启 agent",
    fixTrigger: "触发：规则 #2 · src/** 有改动", verified: "本轮确认修复 1 项", fixedBadge: "已修", fixedItem: "缓存键缺少 hostId",
    leaseTitle: "签发托管租约", ttl: ["2 小时", "4 小时", "8 小时", "至 09:00"], scopes: ["仅当前仓库", "当前主机全部仓库"],
    leaseNote: ["到期自动切回在线，L2 红线永不托管"], grant: "签发租约", cancel: "取消",
    back: "← 时间线", settings: "设置", policyTabs: ["策略", "主机与系统"], scope: "作用于", scopeTabs: ["本仓库 owlgate", "全局默认"],
    overrides: "本仓库覆盖 3 项，其余继承全局", clear: "清除覆盖",
    reviewer: ["Reviewer", "审查代码"], override: "仓库覆盖", oracle: ["Oracle", "方案 · 决策 · 仲裁"], global: "继承全局",
    picks: "按顺序选第一个可用的", prefer: "优先跨家族", primary: "首选", add: "添加候选",
    rubrics: "准则", rubricsSub: "5 条启用 · 400/800 tok",
  },
};

// A segmented control: equal columns, the active one drawn as a light pill.
const segmented = (x, y, w, h, labels, active, { stacked = false } = {}) => {
  let out = rect(x, y, w, h, 8, C.surface);
  if (stacked) {
    const rowH = (h - 8) / labels.length;
    labels.forEach((label, i) => {
      const cy = y + 4 + rowH * i + rowH / 2;
      if (i === active) out += rect(x + 4, cy - rowH / 2 + 1, w - 8, rowH - 2, 6, C.pill);
      out += T(x + w / 2, cy + 4.3, label, { weight: 700, anchor: "middle", fill: i === active ? C.onPill : C.text });
    });
    return out;
  }
  const colW = (w - 8) / labels.length;
  labels.forEach((label, i) => {
    const cx = x + 4 + colW * i + colW / 2;
    if (i === active) out += rect(x + 4 + colW * i, y + 4, colW, h - 8, 6, C.pill);
    out += T(cx, y + h / 2 + 4.3, label, { weight: 700, anchor: "middle", fill: i === active ? C.onPill : C.text });
  });
  return out;
};

const header = (t, { tab = null, gear = false } = {}) => {
  const badgeX = 12 + measure("OwlGate", 13) + 6;
  const selW = measure(t.local, 14) + 46;
  let out = T(12, 32.5, "OwlGate", { size: 13, weight: 700 });
  out += pillBadge(badgeX, 28, t.active, { bg: C.activeBg, fg: C.green, stroke: C.activeLine, weight: 600, padX: 6 });
  out += rect(396 - selW + 0.5, 12.5, selW - 1, 31, 8, "#1E1E1E", C.border);
  out += T(396 - selW + 13, 33, t.local, { size: 14, weight: 500 });
  out += icon(ICONS.down, 396 - 26, 22, 12, C.dim);
  out += icon(ICONS.refresh, 408, 20, 16);
  if (gear) out += rect(437, 12, 31, 32, 8, C.pill);
  out += icon(ICONS.gear, 444, 20, 16, gear ? C.onPill : C.text);
  if (tab !== null) out += segmented(12, 48, 456, 32, t.tabs, tab);
  return out;
};

const footer = (t, y, { plain = false } = {}) =>
  `${divider(y - 17)}${T(12, y + 4.3, VERSION, { fill: C.muted })}${button(440, y, t.delegate, { anchor: "end", plain })}${icon(ICONS.pause, 451, y - 5.5, 11, C.muted, 2)}`;

// Totals block shared by the Host and Worktree views: title row, three stats, one status line and a divider.
const totals = (t, { title, sub, right, time, tokens, issues, status }) =>
  `${line(12, 105.5, [[title, { size: 16, weight: 700 }], [" " + sub, { fill: C.muted }]])}${right}
  ${T(12, 132, t.time, { fill: "#D4D4D4" })}${T(143, 132, t.tokens, { fill: "#D4D4D4" })}${T(279, 132, t.issues, { fill: "#D4D4D4" })}
  ${T(12, 150.5, time, { size: 13, weight: 700 })}${T(143, 150.5, tokens, { size: 13, weight: 700 })}${line(279, 150.5, issues)}
  ${line(12, 176, status)}${divider(188)}`;

const worktreeTotals = (t) => totals(t, {
  title: "ratfish", sub: "fix/panel-host-cache", right: T(468, 104.5, t.pass, { weight: 700, fill: C.green, anchor: "end" }),
  time: "3m40s", tokens: "34.0K tok", issues: [[t.oneFixed, { size: 13, weight: 700, fill: C.green }]],
  status: [[t.diff[0] + " " + t.diff[1] + " ", { fill: C.muted }], ["+0", { weight: 700, fill: C.green }], [" ", {}], ["-0", { fill: C.red }]],
});

// One pipeline step: status dot, caret, label, agent · model, verdict and a summary line.
const step = (t, y, { label, agent, verdict, verdictFill = C.text, sum, ago, dotFill, open = false }) => {
  let out = open ? rect(12, y - 18, 456, 46, 8, C.raised) : "";
  out += dot(23, y, dotFill);
  out += `<path d="${open ? `M33.5 ${y - 2}l3 3.8 3-3.8z` : `M34.5 ${y - 3}l3.8 3-3.8 3z`}" fill="${C.text}"/>`;
  out += line(46, y + 5, [[label, { size: 14, weight: 700 }], [" " + agent, { fill: C.muted }]]);
  out += T(460, y + 4.5, verdict, { weight: 700, fill: verdictFill, anchor: "end" });
  out += T(20, y + 22.5, sum, { fill: C.muted });
  out += T(460, y + 22.5, ago, { fill: C.muted, anchor: "end" });
  return out;
};
const STEPS = (t) => ({
  r2: { label: t.r2, agent: "Codex · gpt-6.3-astra", verdict: t.pass, verdictFill: C.green, sum: t.r2Sum, ago: t.m6, dotFill: C.greenDot },
  r1: { label: t.r1, agent: "Codex · gpt-6.3-astra", verdict: t.block, sum: t.r1Sum, ago: t.m11, dotFill: "#F0F0F0" },
  plan: { label: t.plan, agent: "Claude · fable-5-2", verdict: t.approve, verdictFill: C.green, sum: t.planSum, ago: t.m17, dotFill: C.greenDot },
});

const frame = (h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}">
  <rect width="${W}" height="${h}" fill="${C.bg}"/>${body}</svg>`;

const hostTop = (t, attention) => `${header(t, { tab: 2 })}
  ${totals(t, {
    title: t.local, sub: t.hostSub, right: pillBadge(468, 100, t.humanBadge, { bg: C.redBadge, fg: "#FFF1F1", anchor: "end", h: 22, padX: 8 }),
    time: "36m58s", tokens: "18.1M tok", issues: [[t.left + " ", { size: 13, weight: 700 }], [t.fixed, { size: 13, weight: 700, fill: C.green }]],
    status: [[t.running + " · ", { fill: C.muted }], [t.passed, { weight: 600, fill: C.green }]],
  })}
  ${segmented(12, 197, 456, 32, [t.all, t.attention], attention ? 1 : 0)}`;
const group = (y, name, sub) => `${T(12, y + 5, name, { size: 14, weight: 700 })}${icon(ICONS.down, 12 + measure(name, 14) + 6, y - 5, 12, C.muted)}${T(12, y + 23.5, sub, { fill: C.muted })}`;
const brief = (y, name, s, ago, fill) => `${dot(23, y, fill)}${line(35, y + 4.3, [[name, { weight: 700 }], [" " + s, { fill: C.muted }]])}${T(460, y + 4.3, ago, { fill: C.muted, anchor: "end" })}`;

const VIEWS = {
  host: (t) => frame(494, `${hostTop(t, false)}
    ${group(255, "owlgate", t.groupA)}${brief(313, "ratfish", t.rowRat, t.now, "#F0F0F0")}${brief(341, "amphipod", t.rowAmp, t.m8, C.greenDot)}
    ${group(377, "demo-api", t.groupB)}${brief(435, "krill", t.rowKrill, t.m40, C.red)}${footer(t, 470)}`),
  attention: (t) => frame(372, `${hostTop(t, true)}
    ${group(255, "demo-api", t.groupB)}${brief(313, "krill", t.rowKrill, t.m40, C.red)}${footer(t, 348)}`),
  plan: (t) => {
    const s = STEPS(t), body = t.planBody, detailH = 60 + body.length * 17;
    return frame(346 + detailH + 46, `${header(t, { tab: 0 })}${worktreeTotals(t)}
      ${step(t, 212, s.r2)}${step(t, 260, s.r1)}${step(t, 308, { ...s.plan, open: true })}
      ${rect(12, 346, 456, detailH, 8, C.inset)}${T(20, 364.5, t.planTrigger, { fill: C.muted })}
      ${body.map((l, i) => T(20, 384.5 + i * 17, l, { weight: 700 })).join("")}
      ${button(20, 346 + detailH - 20, t.resume)}${footer(t, 346 + detailH + 22)}`);
  },
  fix: (t) => {
    const s = STEPS(t);
    return frame(494, `${header(t, { tab: 0 })}${worktreeTotals(t)}
      ${step(t, 212, { ...s.r2, open: true })}
      ${rect(12, 250, 456, 94, 8, C.inset)}${line(20, 272, [[t.fixTrigger + " ", { fill: C.muted }], ["7a1b2c3", { weight: 700 }]])}
      ${T(20, 292, t.verified, { weight: 700, fill: C.green })}${line(20, 312, [[t.fixedBadge, { weight: 700, fill: C.green }], [" " + t.fixedItem, { fill: C.muted }]])}
      ${button(20, 332, t.resume)}
      ${step(t, 368, s.r1)}${step(t, 416, s.plan)}${footer(t, 470)}`);
  },
  lease: (t) => {
    const s = STEPS(t), note = t.leaseNote, h = 172 + note.length * 16;
    return frame(346 + h + 46, `${header(t, { tab: 0 })}${worktreeTotals(t)}
      ${step(t, 212, s.r2)}${step(t, 260, s.r1)}${step(t, 308, s.plan)}
      ${rect(12.5, 346.5, 455, h, 8, C.bg, C.line)}${T(21, 370, t.leaseTitle, { weight: 700 })}${icon(ICONS.close, 442, 360, 11, C.text)}
      ${segmented(21, 382, 438, 32, t.ttl, 2)}${segmented(21, 420, 438, 58, t.scopes, 0, { stacked: true })}
      ${note.map((l, i) => T(21, 494 + i * 16, l, { fill: C.muted })).join("")}
      ${button(21, 346 + h - 22, t.grant, { filled: true })}${button(21 + measure(t.grant, 12) + 22, 346 + h - 22, t.cancel)}
      ${footer(t, 346 + h + 22, { plain: true })}`);
  },
  policy: (t) => {
    const L = 12, R = 458;
    const candidate = (y, n, name, meta, { primary = false, upOn = true, downOn = true } = {}) =>
      `${T(L, y + 9, n, { fill: C.muted })}${rect(30, y + 1, 14, 8, 4, C.surface)}
      ${T(51, y + 4.5, name, { size: 14, weight: 700 })}${primary ? pillBadge(51 + measure(name, 14) + 8, y, t.primary, { bg: C.surface, fg: C.text, padX: 7 }) : ""}
      ${T(51, y + 22.5, meta, { fill: C.muted })}
      ${icon(ICONS.up, 383, y - 5, 12, upOn ? C.text : C.dim)}${icon(ICONS.down, 411, y - 5, 12, downOn ? C.text : C.dim)}${icon(ICONS.trash, 439, y - 5, 12, C.text)}`;
    const role = (y, [name, sub], right, rightBold) =>
      `${line(L, y + 5, [[name, { size: 14, weight: 700 }], [" " + sub, { fill: C.muted }]])}${T(R - (rightBold ? 18 : 0), y + 4.3, right, { weight: rightBold ? 700 : 400, fill: rightBold ? C.text : C.muted, anchor: "end" })}
      ${rightBold ? icon(ICONS.reset, R - 11, y - 5.5, 11, C.text, 2.4) : ""}
      ${T(L, y + 36.5, t.picks, { fill: C.muted })}${rect(306.5, y + 16.5, 151, 31, 8, "#1E1E1E", C.border)}${T(319, y + 37, t.prefer, { size: 14, weight: 500 })}${icon(ICONS.down, 436, y + 26, 12, C.muted)}`;
    return frame(728, `${header(t, { gear: true })}
      ${line(19, 64.5, [[t.back + " ", { weight: 700 }], [" " + t.settings, { size: 14, weight: 700 }]])}
      ${rect(462, 60, 4, 630, 2, C.surface)}${rect(462, 60, 4, 520, 2, "#4A4A4A")}
      ${segmented(L, 80, R - L, 32, t.policyTabs, 0)}
      ${T(L, 132, t.scope, { fill: "#D4D4D4" })}
      ${segmented(L, 140, R - L, 32, t.scopeTabs, 0)}
      ${T(L, 192, t.overrides)}${(() => { const w = measure(t.clear, 12) + 16; return `${rect(R - w + 0.5, 176.5, w - 1, 23, 7, C.dangerBg, C.dangerLine)}${T(R - w + 8, 192.3, t.clear, { fill: C.red })}`; })()}
      ${divider(209, L, R)}
      ${role(229, t.reviewer, t.override, true)}
      ${candidate(298, "1", "GPT-6.3-Astra", "Codex · high", { primary: true, upOn: false })}${divider(335, L, R)}
      ${candidate(356, "2", "Fable 5.2", "Claude · high", { downOn: false })}
      ${icon(ICONS.plus, 19, 398, 12, C.text, 2.4)}${T(35, 408.3, t.add, { weight: 700 })}${divider(424, L, R)}
      ${role(443, t.oracle, t.global, false)}
      ${candidate(510, "1", "Fable 5.2", "Claude · high", { primary: true, upOn: false })}${divider(547, L, R)}
      ${candidate(568, "2", "GPT-6.3-Astra", "Codex · xhigh", { downOn: false })}
      ${icon(ICONS.plus, 19, 610, 12, C.text, 2.4)}${T(35, 620.3, t.add, { weight: 700 })}${divider(636, L, R)}
      ${T(L, 668, t.rubrics, { size: 14, weight: 700 })}${icon(ICONS.right, L + measure(t.rubrics, 14) + 6, 657, 12, C.muted)}
      <clipPath id="fold"><rect width="${W}" height="687"/></clipPath><g clip-path="url(#fold)">${T(L, 691, t.rubricsSub, { fill: C.muted })}</g>
      ${rect(0, 688, W, 40, 0, C.bg)}${footer(t, 704)}`);
  },
};

export const PANEL_VIEWS = Object.keys(VIEWS);
export const panelSvg = (view, lang) => VIEWS[view](COPY[lang === "en" ? "en" : "zh"]);
