import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Desktop fallback for shared changes or failed Git discovery. Renderer CI covers every scenario.
const REPRESENTATIVE_BASE_VIEWS = [
  "timeline_worktree",
  "timeline_worktree_empty",
  "timeline_confirm",
  "timeline_owner",
  "timeline_unconfirmed",
  "timeline_question",
  "timeline_project",
  "timeline_host",
  "delegation_active",
  "settings_policy",
  "settings_system",
];

const EXTRA_TARGETED_BASE_VIEWS = [
  "settings_system_ready",
  "orca_cli_missing",
  "cli_missing",
  "offline",
  "settings_policy_dirty",
  "policy_error",
  "error_no_snapshot",
  "paused",
  "lease_drawer",
  "host_menu",
  "review_drawer",
  "timeline_step_open",
  "settings_rubric_open",
];

const TIMELINE_BASE_VIEWS = [
  "timeline_worktree",
  "timeline_worktree_empty",
  "timeline_confirm",
  "timeline_owner",
  "timeline_unconfirmed",
  "timeline_question",
  "timeline_project",
  "timeline_host",
];

const TIMELINE_RENDER_VIEWS = [...TIMELINE_BASE_VIEWS, "delegation_active", "timeline_step_open"];
const DELEGATION_VIEWS = ["timeline_worktree", "timeline_host", "delegation_active", "settings_policy"];

/**
 * The views that show one part of the panel. The first match counts. A path that ends in `/` stands for the whole folder.
 * @type {readonly (readonly [string, readonly string[]])[]}
 */
export const PANEL_PARTS = [
  ["src/kernel/case-summary.ts", TIMELINE_BASE_VIEWS],
  ["src/kernel/delegation-time.ts", ["delegation_active"]],
  ["src/kernel/pipeline/", TIMELINE_BASE_VIEWS],
  ["src/apps/plugin/panel/timeline/", TIMELINE_RENDER_VIEWS],
  ["src/apps/plugin/panel/format/", [...TIMELINE_RENDER_VIEWS, "settings_policy", "settings_system"]],
  ["src/apps/plugin/panel/policy/delegation-hints.ts", DELEGATION_VIEWS],
  ["src/apps/plugin/panel/delegation-demos.ts", DELEGATION_VIEWS],
  ["src/apps/plugin/panel/policy/compensation.ts", ["delegation_active"]],
  ["src/apps/plugin/panel/policy/rubrics.ts", ["settings_policy", "settings_rubric_open"]],
  ["src/apps/plugin/panel/policy/quota.ts", ["settings_policy"]],
  ["src/apps/plugin/panel/policy/", ["settings_policy", "settings_policy_dirty"]],
  ["src/apps/plugin/panel/settings/badge-card.tsx", ["settings_system"]],
  ["src/apps/plugin/panel/settings/connection-card.tsx", ["settings_system"]],
  ["src/apps/plugin/panel/settings/guidance-card.tsx", ["settings_system", "settings_system_ready"]],
  ["src/apps/plugin/panel/settings/rubrics-section.tsx", ["settings_policy", "settings_policy_dirty", "settings_rubric_open"]],
  ["src/apps/plugin/panel/settings/system-page.tsx", ["settings_system"]],
  ["src/apps/plugin/panel/settings/version-card.tsx", ["settings_system"]],
  ["src/apps/plugin/panel/settings/settings-page.tsx", ["settings_policy", "settings_policy_dirty", "settings_system"]],
  ["src/apps/plugin/panel/settings/", ["settings_policy", "settings_policy_dirty"]],
  ["src/apps/plugin/panel/flow/save-policy.ts", ["settings_policy", "settings_policy_dirty"]],
  ["src/apps/plugin/panel/header.tsx", [...REPRESENTATIVE_BASE_VIEWS, "host_menu"]],
  ["src/apps/plugin/panel/notice.tsx", ["timeline_worktree", "settings_policy", "orca_cli_missing", "cli_missing", "offline", "policy_error", "error_no_snapshot"]],
  ["src/apps/plugin/panel/review-drawer.tsx", ["timeline_worktree", "review_drawer"]],
  ["src/apps/plugin/panel/footer.tsx", ["timeline_worktree", "delegation_active", "cli_missing", "paused", "lease_drawer", "settings_policy_dirty"]],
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
 * On an unmapped plugin or shared UI change, fullRebuild adds the representative
 * desktop views to any targeted scenarios already selected.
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
      for (const v of REPRESENTATIVE_BASE_VIEWS) baseViews.add(v);
      reasons.push(`${file} -> representative en views`);
      continue;
    }
    if (file === "messages/zh-CN.json") {
      locales.add("zh-CN");
      for (const v of REPRESENTATIVE_BASE_VIEWS) baseViews.add(v);
      reasons.push(`${file} -> representative zh-CN views`);
      continue;
    }
    const known = PANEL_PARTS.find(([part]) => (part.endsWith("/") ? file.startsWith(part) : file === part));
    if (known) {
      locales.add("zh-CN");
      locales.add("en");
      for (const v of known[1]) baseViews.add(v);
      reasons.push(`${file} -> ${known[1].join(", ")}`);
      continue;
    }
    if (
      file === "orca-plugin.json" ||
      file === "src/kernel/utils.ts" ||
      file.startsWith("src/apps/plugin/") ||
      file.startsWith("assets/") ||
      file.startsWith("messages/")
    ) {
      fullRebuild = true;
      locales.add("zh-CN");
      locales.add("en");
      for (const v of REPRESENTATIVE_BASE_VIEWS) baseViews.add(v);
      reasons.push(`${file} -> representative desktop views (shared plugin/UI surface)`);
      continue;
    }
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

  const orderedBase = [...REPRESENTATIVE_BASE_VIEWS, ...EXTRA_TARGETED_BASE_VIEWS].filter((v) => baseViews.has(v));
  const views = toScenarioNames(orderedBase, effectiveLocales);
  return {
    skip: false,
    fullRebuild,
    locales: effectiveLocales,
    views,
    reasons,
  };
}

function runGitStrict(args, cwd) {
  try {
    return {
      ok: true,
      stdout: execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
      error: null,
    };
  } catch (err) {
    const stderr = typeof err?.stderr === "string" ? err.stderr.trim() : "";
    const msg = stderr || (err instanceof Error ? err.message : String(err));
    return { ok: false, stdout: "", error: `git ${args.join(" ")} failed: ${msg}` };
  }
}

export function collectChangedFiles(baseRef, cwd) {
  const mergeBase = runGitStrict(["merge-base", baseRef, "HEAD"], cwd);
  if (!mergeBase.ok || !mergeBase.stdout.trim()) {
    return {
      ok: false,
      files: [],
      error: mergeBase.error || `git merge-base ${baseRef} HEAD returned empty output`,
    };
  }

  const queries = [
    ["diff", "--name-only", `${baseRef}...HEAD`],
    ["diff", "--name-only", "--cached"],
    ["diff", "--name-only"],
    ["ls-files", "--others", "--exclude-standard"],
  ];

  const files = new Set();
  for (const args of queries) {
    const res = runGitStrict(args, cwd);
    if (!res.ok) {
      return { ok: false, files: [], error: res.error };
    }
    for (const line of res.stdout.split(/\r?\n/)) {
      if (line.trim()) files.add(line.trim());
    }
  }
  return { ok: true, files: [...files], error: null };
}

function buildRepresentativeFallback(locale, error) {
  const effectiveLocales = locale === "all" ? ["zh-CN", "en"] : [locale];
  return {
    skip: false,
    fullRebuild: true,
    discoveryFailed: true,
    discoveryError: error,
    locales: effectiveLocales,
    views: toScenarioNames(REPRESENTATIVE_BASE_VIEWS, effectiveLocales),
    reasons: [`git change discovery failed (${error}); falling back to representative desktop views`],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  const args = process.argv.slice(2);
  let baseRef = "origin/main";
  let locale = "all";
  let cwd = process.cwd();
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--base" && args[i + 1]) { baseRef = args[++i]; }
    else if (args[i] === "--locale" && args[i + 1]) { locale = args[++i]; }
    else if (args[i] === "--cwd" && args[i + 1]) { cwd = args[++i]; }
  }
  const collected = collectChangedFiles(baseRef, cwd);
  if (!collected.ok) {
    process.stderr.write(`[resolve-changed-panel-views] WARNING: ${collected.error}; falling back to representative desktop views.\n`);
    const fallback = buildRepresentativeFallback(locale, collected.error);
    process.stdout.write(`${JSON.stringify({ baseRef, changedCount: 0, ...fallback })}\n`);
  } else {
    const result = resolveChangedPanelTargets(collected.files, { locale });
    process.stdout.write(`${JSON.stringify({ baseRef, changedCount: collected.files.length, ...result })}\n`);
  }
}
