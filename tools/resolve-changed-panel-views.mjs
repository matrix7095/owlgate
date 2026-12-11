import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ALL_BASE_VIEWS = [
  "timeline_worktree",
  "timeline_worktree_empty",
  "timeline_project",
  "timeline_host",
  "settings_policy",
  "settings_system",
];

const TIMELINE_BASE_VIEWS = [
  "timeline_worktree",
  "timeline_worktree_empty",
  "timeline_project",
  "timeline_host",
];

function toScenarioNames(baseViews, locales) {
  const out = [];
  for (const base of baseViews) {
    if (locales.includes("zh-CN")) out.push(base);
    if (locales.includes("en")) out.push(`${base}_en`);
  }
  return out;
}

/**
 * Maps changed repository file paths to the minimal required Orca panel
 * scenario list (TurboSnap-style selective visual regression).
 *
 * Fail-closed: any unmapped file under `src/apps/plugin/`, `src/apps/shared/`,
 * `assets/`, `messages/`, or `orca-plugin.json` triggers a full visual rebuild.
 *
 * @param {readonly string[]} changedFiles
 * @param {{ locale?: "zh-CN" | "en" | "all" }} [options]
 */
export function resolveChangedPanelTargets(changedFiles, options = {}) {
  const requestedLocale = options.locale ?? "all";
  const normalized = [...new Set(changedFiles.map((f) => f.replace(/\\/g, "/").trim()).filter(Boolean))];
  if (normalized.length === 0) {
    return { skip: true, fullRebuild: false, locales: [], views: [], reasons: ["no changed files"] };
  }

  let fullRebuild = false;
  const baseViews = new Set();
  const locales = new Set();
  const reasons = [];

  for (const file of normalized) {
    if (file === "messages/en.json") {
      locales.add("en");
      for (const v of ALL_BASE_VIEWS) baseViews.add(v);
      reasons.push(`${file} -> all en views`);
      continue;
    }
    if (file === "messages/zh-CN.json") {
      locales.add("zh-CN");
      for (const v of ALL_BASE_VIEWS) baseViews.add(v);
      reasons.push(`${file} -> all zh-CN views`);
      continue;
    }
    if (
      file === "src/apps/plugin/panel/timeline.tsx" ||
      file === "src/apps/plugin/panel/format.ts" ||
      file === "src/apps/shared/pipeline-view.ts" ||
      file === "src/kernel/case-summary.ts"
    ) {
      locales.add("zh-CN");
      locales.add("en");
      for (const v of TIMELINE_BASE_VIEWS) baseViews.add(v);
      reasons.push(`${file} -> timeline views`);
      continue;
    }
    if (file === "src/apps/plugin/panel/rubrics.ts" || file === "src/apps/plugin/panel/quota.ts") {
      locales.add("zh-CN");
      locales.add("en");
      baseViews.add("settings_policy");
      reasons.push(`${file} -> settings_policy`);
      continue;
    }
    if (file === "src/apps/plugin/panel/delegation.ts" || file === "src/apps/plugin/delegation-demos.ts") {
      locales.add("zh-CN");
      locales.add("en");
      baseViews.add("timeline_worktree");
      baseViews.add("timeline_host");
      baseViews.add("settings_policy");
      reasons.push(`${file} -> delegation views`);
      continue;
    }
    if (
      file === "orca-plugin.json" ||
      file === "src/kernel/utils.ts" ||
      file.startsWith("src/apps/plugin/") ||
      file.startsWith("src/apps/shared/") ||
      file.startsWith("assets/") ||
      file.startsWith("messages/")
    ) {
      fullRebuild = true;
      locales.add("zh-CN");
      locales.add("en");
      for (const v of ALL_BASE_VIEWS) baseViews.add(v);
      reasons.push(`${file} -> full rebuild (shared plugin/UI surface)`);
      continue;
    }
    // Non-UI file (docs, tests, CLI, adapters, pure kernel, workflows, tools)
  }

  if (baseViews.size === 0) {
    return { skip: true, fullRebuild: false, locales: [], views: [], reasons: ["no UI or plugin surface files changed"] };
  }

  const effectiveLocales = requestedLocale === "all"
    ? [...locales]
    : locales.has(requestedLocale) || fullRebuild
      ? [requestedLocale]
      : [];

  if (effectiveLocales.length === 0) {
    return {
      skip: true,
      fullRebuild: false,
      locales: [],
      views: [],
      reasons: [`changes only affected locale(s) [${[...locales].join(", ")}], not requested --locale ${requestedLocale}`],
    };
  }

  const orderedBase = ALL_BASE_VIEWS.filter((v) => baseViews.has(v));
  const views = toScenarioNames(orderedBase, effectiveLocales);
  return {
    skip: false,
    fullRebuild,
    locales: effectiveLocales,
    views,
    reasons,
  };
}

function collectChangedFiles(baseRef, cwd) {
  const files = new Set();
  const runGit = (args) => {
    try {
      return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      return "";
    }
  };
  for (const line of runGit(["diff", "--name-only", `${baseRef}...HEAD`]).split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }
  for (const line of runGit(["diff", "--name-only", "--cached"]).split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }
  for (const line of runGit(["diff", "--name-only"]).split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }
  for (const line of runGit(["ls-files", "--others", "--exclude-standard"]).split(/\r?\n/)) {
    if (line.trim()) files.add(line.trim());
  }
  return [...files];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  let baseRef = "origin/main";
  let locale = "all";
  let cwd = process.cwd();
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--base" && args[i + 1]) { baseRef = args[++i]; }
    else if (args[i] === "--locale" && args[i + 1]) { locale = args[++i]; }
    else if (args[i] === "--cwd" && args[i + 1]) { cwd = args[++i]; }
  }
  const changed = collectChangedFiles(baseRef, cwd);
  const result = resolveChangedPanelTargets(changed, { locale });
  process.stdout.write(`${JSON.stringify({ baseRef, changedCount: changed.length, ...result })}\n`);
}
