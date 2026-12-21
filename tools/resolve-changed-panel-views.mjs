import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ALL_BASE_VIEWS = [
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
      file === "src/apps/shared/pipeline-view.ts" ||
      file === "src/kernel/case-summary.ts"
    ) {
      locales.add("zh-CN");
      locales.add("en");
      for (const v of TIMELINE_BASE_VIEWS) baseViews.add(v);
      reasons.push(`${file} -> timeline views`);
      continue;
    }
    if (file === "src/apps/plugin/panel/format.ts") {
      locales.add("zh-CN");
      locales.add("en");
      for (const v of TIMELINE_BASE_VIEWS) baseViews.add(v);
      baseViews.add("settings_policy");
      baseViews.add("settings_system");
      reasons.push(`${file} -> timeline + settings views`);
      continue;
    }
    if (
      file === "src/apps/plugin/panel/rubrics.ts" ||
      file === "src/apps/plugin/panel/quota.ts" ||
      file === "src/apps/plugin/panel/candidate-editor.tsx" ||
      file === "src/apps/plugin/panel/rubrics-section.tsx"
    ) {
      locales.add("zh-CN");
      locales.add("en");
      baseViews.add("settings_policy");
      reasons.push(`${file} -> settings_policy`);
      continue;
    }
    if (
      file === "src/apps/plugin/panel/settings-policy.tsx" ||
      file === "src/apps/plugin/panel/delegation-section.tsx" ||
      file === "src/apps/plugin/panel/policy-draft.ts" ||
      file === "src/apps/plugin/panel/config-save.ts"
    ) {
      locales.add("zh-CN");
      locales.add("en");
      baseViews.add("settings_policy");
      baseViews.add("settings_policy_dirty");
      reasons.push(`${file} -> settings_policy + settings_policy_dirty`);
      continue;
    }
    if (
      file === "src/apps/plugin/panel/system-tab.tsx" ||
      file === "src/apps/plugin/panel/guidance-card.tsx"
    ) {
      locales.add("zh-CN");
      locales.add("en");
      baseViews.add("settings_system");
      reasons.push(`${file} -> settings_system`);
      continue;
    }
    if (file === "src/apps/plugin/panel/notice.tsx") {
      locales.add("zh-CN");
      locales.add("en");
      for (const v of ["timeline_worktree", "settings_policy", "orca_cli_missing", "cli_missing", "offline", "policy_error", "error_no_snapshot"]) {
        baseViews.add(v);
      }
      reasons.push(`${file} -> status/notice alert views`);
      continue;
    }
    if (file === "src/apps/plugin/panel/host-menu.tsx" || file === "src/apps/plugin/panel/review-drawer.tsx") {
      locales.add("zh-CN");
      locales.add("en");
      const view = file.endsWith("host-menu.tsx") ? "host_menu" : "review_drawer";
      baseViews.add("timeline_worktree");
      baseViews.add(view);
      reasons.push(`${file} -> ${view}`);
      continue;
    }
    if (file === "src/apps/plugin/panel/footer.tsx") {
      locales.add("zh-CN");
      locales.add("en");
      for (const v of ["timeline_worktree", "delegation_active", "cli_missing", "paused", "lease_drawer", "settings_policy_dirty"]) {
        baseViews.add(v);
      }
      reasons.push(`${file} -> footer, lease drawer, and sticky save bar views`);
      continue;
    }
    if (
      file === "src/apps/plugin/panel/delegation.ts" ||
      file === "src/apps/plugin/panel/delegation-hints.ts" ||
      file === "src/apps/plugin/panel/delegation-demos.ts" ||
      file === "src/apps/plugin/delegation-demos.ts"
    ) {
      locales.add("zh-CN");
      locales.add("en");
      baseViews.add("timeline_worktree");
      baseViews.add("timeline_host");
      baseViews.add("delegation_active");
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

  const orderedBase = [...ALL_BASE_VIEWS, ...EXTRA_TARGETED_BASE_VIEWS].filter((v) => baseViews.has(v));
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

function buildFullCoverageFallback(locale, error) {
  const effectiveLocales = locale === "all" ? ["zh-CN", "en"] : [locale];
  return {
    skip: false,
    fullRebuild: true,
    discoveryFailed: true,
    discoveryError: error,
    locales: effectiveLocales,
    views: toScenarioNames(ALL_BASE_VIEWS, effectiveLocales),
    reasons: [`git change discovery failed (${error}); falling back to full coverage`],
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
    process.stderr.write(`[resolve-changed-panel-views] WARNING: ${collected.error}; falling back to full coverage.\n`);
    const fallback = buildFullCoverageFallback(locale, collected.error);
    process.stdout.write(`${JSON.stringify({ baseRef, changedCount: 0, ...fallback })}\n`);
  } else {
    const result = resolveChangedPanelTargets(collected.files, { locale });
    process.stdout.write(`${JSON.stringify({ baseRef, changedCount: collected.files.length, ...result })}\n`);
  }
}
