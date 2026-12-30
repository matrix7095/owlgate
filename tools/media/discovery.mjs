import { owlMark, text } from "./owl.mjs";

const copy = {
  en: {
    title: "How agents find the next improvement",
    sources: ["User workflows", "SDK updates", "Open source"],
    steps: [
      ["External agent", "Daily project-improve scan"],
      ["GitHub Issue", "Post if authorized"],
      ["Orca bot", "Check & assign every 10 min"],
      ["OwlGate", "Plan and code review"],
    ],
    feedback: "Check the result before the next change",
    compactFeedback: "Check the result next time",
  },
  zh: {
    title: "如何发现下一项改进",
    sources: ["用户操作", "SDK 更新", "开源项目"],
    steps: [
      ["外部 Agent", "每天用 project-improve 调研"],
      ["GitHub Issue", "获授权后提交证据"],
      ["Orca Bot", "每 10 分钟核查并派单"],
      ["OwlGate", "审核方案与代码"],
    ],
    feedback: "下一轮先验证改动效果",
  },
};

const icons = {
  cursor: '<path d="m7.7 8.3 13.8 5.2-6.1 1.9-1.9 6zM5 5 3 3M2 10.1H4.1M10.1 2V4.1M16 4l-2 2M4 16l2-2"/><path stroke="var(--tone)" d="m16 16 5 5"/>',
  package: '<path d="m12 2 9 5.1v9.8l-9 5.1-9-5.1V7.1zM3 7.1l9 5 9-5M12 12.1V22"/><path stroke="var(--tone)" d="m7.5 4.6 9 5.1v4.5"/>',
  branch: '<path d="M6 8v8m.5-.5c.5-6 11 .1 11-7.7"/><circle cx="6" cy="5" r="2.6"/><circle cx="6" cy="19" r="2.6"/><circle cx="17.5" cy="5" r="2.6" stroke="var(--tone)"/>',
  search: '<path d="M44 45 59 60" stroke-width="6"/><circle cx="27.5" cy="27.5" r="21.9" fill="var(--paper)" stroke-width="3.5"/><path d="M16 32 25 23 32 30 40 22" stroke="var(--tone)" stroke-width="3.6"/><circle cx="25" cy="23" r="2.6" fill="var(--tone)" stroke="none"/><circle cx="40" cy="22" r="2.6" fill="var(--tone)" stroke="none"/>',
  issue: '<path d="M17 5h24l12 12v34a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5V10a5 5 0 0 1 5-5Z" fill="var(--paper)" stroke-width="3.2"/><path d="M40 5v10a3 3 0 0 0 3 3h9M21 22h8m-8 10h18M21 42h10" stroke-width="3.2"/><circle cx="46" cy="47" r="13" fill="var(--paper)" stroke="var(--tone)" stroke-width="3.6"/><circle cx="46" cy="47" r="3.65" fill="var(--tone)" stroke="none"/>',
  bot: '<path d="M32 18V8M4 31v7m56-7v7" stroke-width="3.6"/><rect x="9.5" y="17" width="45" height="35" rx="11" stroke-width="3.5" fill="var(--paper)"/><path d="M23 31v6m16-6v5" stroke-width="4.5"/><circle cx="32" cy="6" r="4" fill="var(--tone)" stroke="none"/><circle cx="49" cy="47.5" r="12.5" stroke="var(--tone)" fill="var(--paper)" stroke-width="3.3"/><path d="M49 41v7l4 2" stroke="var(--tone)" stroke-width="2.85"/>',
};
const sources = ["cursor", "package", "branch"];
const steps = ["search", "issue", "bot", "owl"];

function icon(name, cx, cy, size) {
  const x = cx - size / 2, y = cy - size / 2;
  if (name === "owl") {
    return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${size * 0.22}" fill="#12161e"/>` + owlMark(x, y, size);
  }
  const scale = size / (sources.includes(name) ? 24 : 64);
  return `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="var(--ink)" stroke-width="1.75">${icons[name]}</g>`;
}

const label = (s, x, y, size, weight = 500, color = "ink", anchor = "middle") =>
  text(x, y, s, { size, weight, anchor, fill: `var(--${color})`, family: "inherit", spacing: weight > 600 ? -0.48 : 0 });
const line = (d, color = "tone") => `<path d="${d}" fill="none" stroke="var(--${color})" stroke-width="2"/>`;
const arrow = (x, y, angle = 0) =>
  `<g transform="translate(${x} ${y}) rotate(${angle})">${line("M-7 -6 0 0 -7 6")}</g>`;
const joint = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--paper)" stroke="var(--tone)" stroke-width="2"/>`;

function landscape(c, zh) {
  const start = zh ? 123 : 169;
  const centers = zh ? [301, 535, 747, 957] : [309, 530, 740, 953];
  const parts = [
    line(`M${start} 26C202 26 181 85 219 85M${start} 144C202 144 181 85 219 85M${start} 85H219`, "wire"),
    line(`M219 85H${centers[0] - 49}`), joint(219, 85, 4), arrow(centers[0] - 49, 85),
  ];
  c.sources.forEach((name, i) => {
    const y = 26 + i * 59;
    parts.push(icon(sources[i], 15, y, 25), label(name, 40, y + 6, zh ? 17.5 : 15.5, 500, "ink", "start"));
  });
  c.steps.forEach(([name, action], i) => {
    const x = centers[i];
    parts.push(icon(steps[i], x, 85, 59), label(name, x, 154, 21.5, 660),
      label(action, x, 185, zh && i > 0 ? 16.5 : 15.5, 400, "sub"));
    if (i + 1 < centers.length) {
      const end = centers[i + 1] - 49;
      parts.push(line(`M${x + 50} 85H${end}`), arrow(end, 85));
    }
  });
  const first = centers[0], last = centers.at(-1);
  const middle = (first + last) / 2, gap = zh ? 107 : 181;
  parts.push(line(`M${last + 49} 85h12q31 0 31 31V214q0 33-33 33H${middle + gap}M${middle - gap} 247H${first + 30}q-30 0-30-30V206`),
    arrow(first, 206, -90), label(c.feedback, middle, 253, zh ? 17 : 15.7, 500, "link"));
  return parts.join("\n");
}

function portrait(c, zh) {
  const parts = [line("M54 71v4q0 17-17 17H32M176 71v4q0 17-17 17H37M298 71v4q0 17-17 17H159", "wire"),
    line("M32 92q-9 0-9 11v9"), arrow(23, 112, 90), joint(32, 92, 3.5)];
  c.sources.forEach((name, i) => {
    const x = 54 + i * 122;
    parts.push(icon(sources[i], x, 19, 25), label(name, x, 57, zh ? 15.5 : 13.2));
  });
  c.steps.forEach(([name, action], i) => {
    const y = 151 + i * 98;
    parts.push(icon(steps[i], 23, y, 44), label(name, 67, y - 4, 18, 660, "ink", "start"),
      label(action, 67, y + 21, zh ? 15.5 : 15, 400, "sub", "start"));
    if (i + 1 < c.steps.length) parts.push(line(`M23 ${y + 32}v34`), arrow(23, y + 66, 90));
  });
  parts.push(line("M23 479v6q0 25 25 25h18M294 510h16q26 0 26-26V177q0-26-26-26h-13"), arrow(297, 151, 180),
    label(c.compactFeedback ?? c.feedback, 180, 515, 15, 500, "link"));
  return parts.join("\n");
}

export function discoverySvg(locale, mobile) {
  const zh = locale === "zh", c = copy[locale];
  const [width, height] = mobile ? [352, 524] : [1080, 272];
  return `<svg xmlns="http://www.w3.org/2000/svg" lang="${zh ? "zh-CN" : "en"}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" stroke-linecap="round" stroke-linejoin="round">
<title>${c.title}</title>
<style>
svg{font-family:system-ui,"PingFang SC","Microsoft YaHei",sans-serif;--ink:#1d1d1f;--sub:#545459;--wire:#85858c;--tone:#c8780a;--link:#884b00;--paper:#fff}
@media(prefers-color-scheme:dark){svg{--ink:#f5f5f7;--sub:#bdbdc3;--wire:#82828b;--tone:#f1b557;--link:#ffc265;--paper:#151517}}
</style>
${mobile ? portrait(c, zh) : landscape(c, zh)}
</svg>
`;
}
