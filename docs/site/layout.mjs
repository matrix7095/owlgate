// Static navigation and page templates. All copy and links come from reviewed local sources.
const github = "https://github.com/matrix7095/owlgate";
export const base = "https://matrix7095.github.io/owlgate/";
const groups = [
  [
    ["使用指南", "Get started"],
    [
      ["start", "快速开始", "Install OwlGate"],
      ["setup", "接入项目", "Set up a project"],
      ["scope", "项目定位", "Project scope"],
      ["agents", "给 Agent 的指引", "For agents"],
    ],
  ],
  [
    ["改进项目", "Improve a project"],
    [
      ["improve", "寻找改进机会", "Find opportunities"],
      ["plan", "审核方案", "Review a plan"],
      ["review", "独立代码审查", "Review a commit"],
      ["overnight", "限时委托", "Delegate a choice"],
    ],
  ],
  [
    ["参考", "Reference"],
    [
      ["models", "选择审查员", "Reviewers"],
      ["cli", "命令行", "CLI reference"],
      ["report", "检查实际效果", "Measure results"],
      ["remove", "移除 OwlGate", "Uninstall OwlGate"],
    ],
  ],
];
export const topics = ["index", ...groups.flatMap(([, items]) => items.map(([key]) => key))];
export const file = (key, zh) => key + (zh ? "-zh" : "") + ".html";

const icons = {
  world: "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20M2 12h20M12 2c-6 6-6 14 0 20m0-20c6 6 6 14 0 20",
  out: "M4 20 20 4M6 4h14v14",
  go: "m8 4 8 8-8 8",
  index: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  start: "M3 5q4-2 9 0 5-2 9 0v15q-5-2-9 0-5 2-9 0zM12 5v15",
  agents: "M9 3H5a2 2 0 0 0-2 2v14q0 2 2 2h4m6 0h4q2 0 2-2V5q0-2-2-2h-4M7 12h.1m4.9 0h.1m4.9 0h.1",
  cli: "M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM6 9l3 3-3 3m6 0h5",
};
function icon(name) {
  return `<svg aria-hidden="true" class="ico ${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}

// Use the stable section links in the Markdown. Editing a paragraph never moves an action or hides a step.
function landing(html) {
  const [intro, story, how, explore, fit] = html.split(/<a id="(?:why-owlgate|how-it-works|explore|fit)"><\/a>/);
  if (!fit) throw Error("Missing home page sections");
  const [title, purpose] = intro.split("</h1>");
  const [lead, ...steps] = how.split(/(?=<h3 )/);
  const [next, summary, prompt] = explore.split(/<h3 [^>]+>(.*?)<\/h3>/);
  const columns = story.trim().split(/(?=<h2 )/);
  if (columns.length !== 2 || steps.length !== 3 || !prompt)
    throw Error("Expected a story in two parts, three steps and a research prompt");
  function actions(section, arrow = "") {
    const match = section.trim().match(/<p>(<a href=[^\n]+<\/a>)<\/p>$/);
    if (!match) throw Error("Missing home page action links");
    return [
      section.slice(0, match.index),
      `<div class="actions">${match[1].replaceAll(" · ", "").replace(/<\/a>$/, arrow + "</a>")}</div>`,
    ];
  }
  const [manifesto, start] = actions(purpose.trim(), icon("go"));
  const [discovery, links] = actions(next.trim());
  return `<main id="main">
    <section class="hero">
      <picture class="branches"><source media="(prefers-color-scheme: dark)" srcset="media/branch-dark.svg"><img src="media/branch.svg" width="1040" height="236" alt=""></picture>
      ${title.replace("<h1>", "<h1><span>").replace(/([.，])/, "$1</span><span>")}</span></h1>
      <div class="manifesto">${manifesto}</div>${start}
    </section>
    <section class="story" id="why-owlgate"><div class="container scene">${columns.map((c) => `<div>${c}</div>`).join("")}</div></section>
    <section class="inside container" id="how-it-works"><div>${lead}</div>
      <div class="steps">${steps.map((s) => `<section>${s}</section>`).join("")}</div>
    </section>
    <section class="next"><div class="container">${discovery}${links}
      <details id="explore"><summary>${summary}</summary>${prompt}</details>
    </div></section>
    <section class="fit container" id="fit">${fit}</section>
  </main>`;
}

export function layout(key, zh, { title, description, html }) {
  const t = (cn, en) => (zh ? cn : en);
  const lang = t("zh-CN", "en");
  const other = t("en", "zh-CN");
  const home = key === "index";
  const canonical = base + file(key, zh);
  const route = (topic, label) =>
    `<a href="${file(topic, zh)}"${key === topic ? ' aria-current="page"' : ""}>${label}</a>`;
  const nav = (mobile = false) =>
    ["index", "start", "agents", "cli"]
      .map((topic, i) => {
        const text = t(
          ["概览", "快速开始", "给 Agent", "命令参考"],
          mobile
            ? ["Overview", "Start", "Agents", "CLI"]
            : ["Overview", "Get Started", "For Agents", "CLI Reference"],
        )[i];
        return route(topic, (mobile ? icon(topic) : "") + text);
      })
      .join("");
  const menu = groups
    .map(
      ([name, items]) =>
        `<section><h2>${t(...name)}</h2>${items.map(([topic, cn, en]) => route(topic, t(cn, en))).join("")}</section>`,
    )
    .join("");
  const guide = t("浏览文档", "Browse Documentation");
  const mainNav = t("主导航", "Main");
  const heading = home
    ? t("OwlGate · 你定方向，编程 Agent 自主改进项目（Orca 开源插件）", "OwlGate · Let coding agents improve your project while you set the direction")
    : `${title} · OwlGate`;
  // Search tools and agents read this block without rendering the page.
  const data = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "OwlGate",
    description,
    url: canonical,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "macOS, Windows, Linux",
    softwareRequirements: "Orca 1.4.292 or later, Node.js 24 or later",
    license: "https://opensource.org/license/mit",
    codeRepository: github,
    inLanguage: lang,
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
  }).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="${lang}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${heading}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${canonical}">
<link rel="alternate" hreflang="en" href="${base + file(key, false)}">
<link rel="alternate" hreflang="zh-CN" href="${base + file(key, true)}">
<link rel="alternate" hreflang="x-default" href="${base + file(key, false)}">
<link rel="describedby" type="text/plain" href="llms.txt">
<meta property="og:type" content="website">
<meta property="og:url" content="${canonical}">
<meta property="og:title" content="${heading}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${base}cover.png">
<meta property="og:image:alt" content="${t("OwlGate · 你定方向，Agent 自主改进项目。", "OwlGate · You set the direction. Agents make the improvements.")}">
<meta property="og:site_name" content="OwlGate">
<meta property="og:locale" content="${t("zh_CN", "en_US")}">
<meta name="twitter:card" content="summary_large_image">
${home ? `<script type="application/ld+json">${data}</script>\n` : ""}<link rel="icon" href="icon.png">
<link rel="stylesheet" href="site.css">
<script defer src="site.js"></script></head>
<body>
<a class="skip" href="#main">${t("跳到正文", "Skip to content")}</a>
<header class="top"><div class="container">
  <a href="${file("index", zh)}" class="sign"><img src="icon.png" width="30" height="30" alt="">OwlGate</a>
  <nav aria-label="${mainNav}">${nav()}</nav>
  <div class="aux"><a lang="${other}" hreflang="${other}" href="${file(key, !zh)}">${icon("world")}${t("English", "简体中文")}</a><a href="${github}">GitHub${icon("out")}</a></div>
</div></header>
${
  home
    ? landing(html)
    : `<main id="main" class="container guide">
  <nav class="sidebar" aria-label="${guide}">${menu}</nav>
  <details class="menu"><summary>${guide}</summary><nav aria-label="${guide}">${menu}</nav></details>
  <article>${html}</article>
</main>`
}
<footer><div class="container"><span>OwlGate · MIT</span><div class="aux">
  ${route("scope", t("项目定位", "Project Scope"))}${route("remove", t("移除", "Uninstall"))}
  <a href="llms.txt">llms.txt</a><a href="${github}">GitHub ${icon("out")}</a>
</div></div></footer>
<nav class="bottom" aria-label="${mainNav}">${nav(true)}</nav>
</body></html>
`;
}
