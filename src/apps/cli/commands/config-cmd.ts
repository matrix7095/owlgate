import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkKeyPermissions } from "../../../adapters/crypto/keys.js";
import { detectForge, resolveForgeToken } from "../../../adapters/forge/index.js";
import {
  createDefaultConfig,
  defaultLedgerPath,
  defaultStateDir,
  detectRepoCommands,
  globalSettingsPath,
  loadRepoConfig,
  resolveGateSettings,
  saveGlobalSettings,
  saveRepoConfig,
} from "../../../adapters/fs/config.js";
import {
  parseRepoSlugFromUrl,
  resolvePrimaryRepoName,
  resolveDefaultBranch,
  resolveGitDir,
  resolveOriginUrl,
  resolveRepoRoot,
} from "../../../adapters/git/index.js";
import { discoverOrcaModelCatalog } from "../../../adapters/orca-cli/index.js";
import { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import type { OwlGateConfig } from "../../../contracts/index.js";
import { evaluateAfkPrerequisites, isValidIanaTimezone, resolvePresence, type PresenceOverride } from "../../../kernel/presence.js";
import { evaluateEscalations } from "../../../kernel/escalations.js";
import { PROTOCOL_RANGE } from "../../../kernel/ports.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "./init-doctor.js";

const VALID_PRESETS = new Set(["balanced-overnight", "afk-autopilot", "strict-guard", "lightweight-gate"]);
const VALID_MODES = new Set(["simple", "detailed"]);
const VALID_BUDGETS = new Set(["small", "medium", "large"]);
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function hasPrePushHook(repoRoot: string): boolean {
  const lh = join(repoRoot, "lefthook.yml");
  if (existsSync(lh) && readFileSync(lh, "utf8").includes("owlgate verify-push")) {
    return true;
  }
  try {
    const gitDir = resolveGitDir(repoRoot);
    const hook = join(gitDir, "hooks", "pre-push");
    return existsSync(hook) && readFileSync(hook, "utf8").includes("owlgate verify-push");
  } catch {
    return false;
  }
}

const CATALOG_TTL_MS = 10 * 60_000;
const EMPTY_CATALOG_TTL_MS = 60_000;

function cachedModelCatalog(): ReturnType<typeof discoverOrcaModelCatalog> {
  const cachePath = join(defaultStateDir(), "model-catalog.json");
  try {
    const cached = JSON.parse(readFileSync(cachePath, "utf8")) as { atMs: number; catalog: ReturnType<typeof discoverOrcaModelCatalog> };
    const ttl = cached.catalog.length > 0 ? CATALOG_TTL_MS : EMPTY_CATALOG_TTL_MS;
    if (Date.now() - cached.atMs < ttl) return cached.catalog;
  } catch {
  }
  const catalog = discoverOrcaModelCatalog();
  try {
    mkdirSync(defaultStateDir(), { recursive: true });
    writeFileSync(cachePath, JSON.stringify({ atMs: Date.now(), catalog }), "utf8");
  } catch {
  }
  return catalog;
}

function parseAgentModelSpec(spec: string): { readonly agent: string; readonly model: string } | null {
  const idx = spec.indexOf("/");
  if (idx <= 0 || idx === spec.length - 1) return null;
  return { agent: spec.slice(0, idx).trim(), model: spec.slice(idx + 1).trim() };
}

export async function handleConfig(args: ParsedArgs, ctx: CliRuntimeContext, cliVersion = "") {
  const sub = args.positionals[1] ?? "show";
  const rawRoot = stringFlag(args.flags, "repo-root") ?? ctx.cwd;

  if (sub === "show") {
    let repoRoot: string | null = null;
    try {
      repoRoot = resolveRepoRoot(rawRoot);
    } catch {
      repoRoot = null;
    }

    const originUrl = repoRoot ? resolveOriginUrl(repoRoot) : null;
    const repoSlug = repoRoot ? parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(repoRoot)) : null;
    const loadedConfig = repoRoot ? loadRepoConfig(repoRoot) : null;
    const defaultBranch = repoRoot ? (loadedConfig?.defaultBranch ?? resolveDefaultBranch(repoRoot)) : "main";
    const forge = await detectForge({
      ...(loadedConfig ? { configuredType: loadedConfig.forge.type } : {}),
      remoteUrl: originUrl,
    });
    const baseConfig: OwlGateConfig =
      loadedConfig ??
      createDefaultConfig({
        defaultBranch,
        forgeType: forge.type,
      });
    const effectiveConfig: OwlGateConfig = { ...baseConfig, ...resolveGateSettings(loadedConfig) };

    const skipModels = boolFlag(args.flags, "no-models");
    const catalog = skipModels ? [] : cachedModelCatalog();
    const keyPerm = repoSlug ? checkKeyPermissions(repoSlug) : { exists: false, modeOk: false, modeOctal: null };
    const prePushHookInstalled = repoRoot ? hasPrePushHook(repoRoot) : false;
    const tokenPresent = Boolean(resolveForgeToken(originUrl));

    const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
    try {
      const nowMs = Date.now();
      const cutoff7d = new Date(nowMs - 7 * 86_400_000).toISOString();
      const cutoff14d = new Date(nowMs - 14 * 86_400_000).toISOString();
      const allRuns = ledger.listRuns();
      const allEvents = ledger.listEvents();
      const events14d = allEvents.filter((e) => e.at >= cutoff14d);

      const completed7d = allRuns.filter((r) => r.status === "completed" && r.updated_at >= cutoff7d);
      const firstRoundApproved = completed7d.filter((r) => r.round === 1 && r.decision === "APPROVED").length;
      const firstRoundPassRate7d = completed7d.length === 0 ? 0 : firstRoundApproved / completed7d.length;

      const completed14d = allRuns.filter((r) => r.status === "completed" && r.gate !== "decision" && r.updated_at >= cutoff14d).length;
      const manualOverrides14d = events14d.filter((e) => e.payload["manual"] === true).length;
      const overrideRate = completed14d === 0 ? 0 : manualOverrides14d / completed14d;
      const hasRecentPreflight =
        Boolean(loadedConfig && loadedConfig.preflight.commands.length > 0) &&
        events14d.some((e) => e.at >= cutoff7d && e.kind === "attestation_issued");

      const defenseTier = "detect" as const;
      const afkPrerequisites = evaluateAfkPrerequisites({
        hasPreflightPassed7d: hasRecentPreflight,
        onlineCompletedRuns14d: completed14d,
        humanOverrideRate14d: overrideRate,
        defenseTier,
      });

      let manualOverride: PresenceOverride | null = null;
      let presenceExpiresAt: string | null = null;
      const rawPres = ledger.getKv("presence_override");
      if (rawPres) {
        try {
          const p = JSON.parse(rawPres) as { mode?: string; expiresAtMs?: number };
          if ((p.mode === "online" || p.mode === "resting") && (!p.expiresAtMs || p.expiresAtMs > nowMs)) {
            manualOverride = { mode: p.mode, expiresAtMs: p.expiresAtMs ?? Number.MAX_SAFE_INTEGER };
            presenceExpiresAt = p.expiresAtMs ? new Date(p.expiresAtMs).toISOString() : null;
          }
        } catch {
        }
      }
      const resolvedPresence = resolvePresence({
        nowMs,
        preset: effectiveConfig.preset,
        overnightWindow: effectiveConfig.overnightWindow,
        timezone: effectiveConfig.timezone,
        manualOverride,
        afkStats: afkPrerequisites.stats,
      });

      const paused = ledger.getKv("paused") === "1";
      const unauditedMergedCount = Number.parseInt(ledger.getKv("audit:latest_unaudited") ?? "0", 10) || 0;
      const mergedPrs = allEvents.filter((e) => e.result === "merged_confirmed").length;
      const delegatedDecisions = allEvents.filter((e) => e.result === "delegated").length;
      const escalationEval = evaluateEscalations(allRuns, allEvents);
      const pendingEscalations = escalationEval.active.length;

      const sortedRuns = [...allRuns].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      const priorityRuns = sortedRuns.filter(
        (r) =>
          r.status === "running" ||
          r.status === "settling" ||
          ((r.status === "escalated" || r.decision === "ESCALATE_HUMAN") && !escalationEval.supersededByRunId.has(r.run_id)),
      );
      const priorityIds = new Set(priorityRuns.map((r) => r.run_id));
      const recentOther = sortedRuns.filter((r) => !priorityIds.has(r.run_id)).slice(0, 20);
      const settledByRun = new Map<string, Record<string, unknown>>();
      const createdAtByRun = new Map<string, string>();
      for (const e of allEvents) {
        if (e.kind === "settled" || e.kind === "escalated") settledByRun.set(e.run_id, e.payload);
        if (e.kind === "run_created" && !createdAtByRun.has(e.run_id)) createdAtByRun.set(e.run_id, e.at);
      }
      const existingRunIds = new Set(allRuns.map((r) => r.run_id));
      const standaloneEscalationRuns = escalationEval.active
        .filter((e) => !existingRunIds.has(e.runId))
        .map((e) => ({
          run_id: e.runId,
          repo: e.repo,
          branch: e.branch,
          base_sha: "",
          head_sha: e.headSha,
          gate: e.gate,
          round: 1,
          status: "escalated",
          author_session_id: e.authorSessionId ?? "unknown",
          reviewer_session_id: null,
          decision: "ESCALATE_HUMAN",
          settle_token: null,
          settled_at: e.updatedAt,
          updated_at: e.updatedAt,
          ...(e.createdAt ? { created_at: e.createdAt } : {}),
          ...(e.createdSeq !== undefined ? { created_seq: e.createdSeq } : {}),
          escalation_reason: e.reason,
        }));
      const visibleRuns = [
        ...standaloneEscalationRuns,
        ...[...priorityRuns, ...recentOther].map((r) => {
          const p = settledByRun.get(r.run_id) ?? {};
          const pick = (k: string, t: "string" | "number") => (typeof p[k] === t ? { [k]: p[k] } : {});
          const supersededReason = escalationEval.supersededByRunId.get(r.run_id);
          const escalationReason = escalationEval.reasonByRunId.get(r.run_id);
          const createdSeq = escalationEval.createdSeqByRunId.get(r.run_id);
          return {
            ...r,
            ...(createdAtByRun.has(r.run_id) ? { created_at: createdAtByRun.get(r.run_id) } : {}),
            ...(createdSeq !== undefined ? { created_seq: createdSeq } : {}),
            ...(supersededReason ? { superseded: true, superseded_reason: supersededReason } : {}),
            ...(escalationReason && (r.status === "escalated" || r.decision === "ESCALATE_HUMAN")
              ? { escalation_reason: escalationReason }
              : {}),
            ...pick("agent", "string"),
            ...pick("model", "string"),
            ...pick("model_family", "string"),
            ...pick("tokens", "number"),
            ...pick("duration_ms", "number"),
            ...(typeof p["blockingCount"] === "number" ? { findings: p["blockingCount"] } : typeof p["findingsCount"] === "number" ? { findings: p["findingsCount"] } : {}),
          };
        }),
      ];

      return okOutput("config", {
        cliVersion,
        protocolRange: PROTOCOL_RANGE,
        repoRoot,
        repoSlug,
        initialized: loadedConfig !== null,
        settingsPath: globalSettingsPath(),
        config: effectiveConfig,
        discoveredModels: catalog.map((m) => ({
          id: `${m.agent}/${m.model}`,
          agent: m.agent,
          model: m.model,
          family: m.family,
        })),
        defense: {
          defenseTier,
          prePushHookInstalled,
          keyExists: keyPerm.exists,
          keyModeOk: keyPerm.modeOk,
          forgeType: forge.type,
          forgeTokenPresent: tokenPresent,
        },
        afkPrerequisites,
        presence: {
          mode: resolvedPresence.mode,
          source: resolvedPresence.source,
          expiresAt: resolvedPresence.source === "manual_override" ? presenceExpiresAt : null,
        },
        paused,
        unauditedMergedCount,
        firstRoundPassRate7d,
        ketchup: { mergedPrs, delegatedDecisions, pendingEscalations },
        runs: visibleRuns,
      });
    } finally {
      ledger.close();
    }
  }

  if (sub === "set") {
    let seedConfig: OwlGateConfig | null = null;
    try {
      seedConfig = loadRepoConfig(resolveRepoRoot(rawRoot));
    } catch {
      seedConfig = null;
    }
    const base = resolveGateSettings(seedConfig);

    const presetFlag = stringFlag(args.flags, "preset");
    if (presetFlag && !VALID_PRESETS.has(presetFlag)) {
      return errorOutput("config", "INVALID_PRESET", `Unsupported preset "${presetFlag}".`, 1);
    }
    const modeFlag = stringFlag(args.flags, "models-mode");
    if (modeFlag && !VALID_MODES.has(modeFlag)) {
      return errorOutput("config", "INVALID_MODELS_MODE", `Unsupported models-mode "${modeFlag}".`, 1);
    }
    const budgetFlag = stringFlag(args.flags, "budget");
    if (budgetFlag && !VALID_BUDGETS.has(budgetFlag)) {
      return errorOutput("config", "INVALID_BUDGET", `Unsupported budget "${budgetFlag}".`, 1);
    }
    const startFlag = stringFlag(args.flags, "overnight-start");
    const endFlag = stringFlag(args.flags, "overnight-end");
    if ((startFlag && !TIME_RE.test(startFlag)) || (endFlag && !TIME_RE.test(endFlag))) {
      return errorOutput("config", "INVALID_WINDOW", "Schedule window must use HH:MM (00:00–23:59).", 1);
    }
    const enabledFlag = stringFlag(args.flags, "overnight-enabled");
    let nextEnabled: boolean | undefined = base.overnightWindow.enabled;
    if (enabledFlag !== undefined) {
      const normalized = enabledFlag.trim().toLowerCase();
      if (normalized === "true" || normalized === "1") nextEnabled = true;
      else if (normalized === "false" || normalized === "0") nextEnabled = false;
      else return errorOutput("config", "INVALID_WINDOW", "--overnight-enabled must be true or false.", 1);
    }
    const timezoneFlag = stringFlag(args.flags, "timezone");
    if (timezoneFlag !== undefined && !isValidIanaTimezone(timezoneFlag)) {
      return errorOutput("config", "INVALID_TIMEZONE", `Unsupported IANA timezone "${timezoneFlag}".`, 1);
    }

    const nextRoles: Record<string, NonNullable<NonNullable<OwlGateConfig["models"]["roles"]>[string]>> = {};
    for (const [k, v] of Object.entries(base.models.roles ?? {})) {
      if (v) nextRoles[k] = v;
    }
    const reviewerFlag = stringFlag(args.flags, "reviewer");
    const oracleFlag = stringFlag(args.flags, "oracle");
    if (reviewerFlag !== undefined) {
      if (reviewerFlag === "auto" || reviewerFlag === "") {
        delete nextRoles["reviewer"];
      } else {
        const parsed = parseAgentModelSpec(reviewerFlag);
        if (!parsed) return errorOutput("config", "INVALID_MODEL", `Invalid reviewer "${reviewerFlag}"; use agent/model.`, 1);
        nextRoles["reviewer"] = { agent: parsed.agent, model: parsed.model, effort: "medium" };
      }
    }
    if (oracleFlag !== undefined) {
      if (oracleFlag === "auto" || oracleFlag === "") {
        delete nextRoles["oracle"];
      } else {
        const parsed = parseAgentModelSpec(oracleFlag);
        if (!parsed) return errorOutput("config", "INVALID_MODEL", `Invalid oracle "${oracleFlag}"; use agent/model.`, 1);
        nextRoles["oracle"] = { agent: parsed.agent, model: parsed.model, effort: "medium" };
      }
    }

    const rolesJson = stringFlag(args.flags, "roles-json");
    let explicitMode: OwlGateConfig["models"]["mode"] | undefined;
    if (rolesJson !== undefined) {
      let parsedRoles: unknown;
      try {
        parsedRoles = JSON.parse(rolesJson);
      } catch {
        return errorOutput("config", "INVALID_MODEL", "--roles-json must be a JSON object.", 1);
      }
      if (!parsedRoles || typeof parsedRoles !== "object" || Array.isArray(parsedRoles)) {
        return errorOutput("config", "INVALID_MODEL", "--roles-json must be a JSON object.", 1);
      }
      for (const [k, v] of Object.entries(parsedRoles as Record<string, unknown>)) {
        if (v === null) delete nextRoles[k];
        else nextRoles[k] = v as (typeof nextRoles)[string];
      }
      explicitMode = "detailed";
    }

    const { roles: _oldRoles, ...modelsRest } = base.models;
    const updated = {
      overnightWindow: {
        ...(nextEnabled !== undefined ? { enabled: nextEnabled } : {}),
        start: startFlag ?? base.overnightWindow.start,
        end: endFlag ?? base.overnightWindow.end,
      },
      timezone: timezoneFlag?.trim() ?? base.timezone,
      models: {
        ...modelsRest,
        mode: (modeFlag as OwlGateConfig["models"]["mode"] | undefined) ?? explicitMode ?? base.models.mode,
        budget: (budgetFlag as OwlGateConfig["models"]["budget"] | undefined) ?? base.models.budget,
        ...(Object.keys(nextRoles).length > 0 ? { roles: nextRoles } : {}),
      },
    };

    let repoConfigPath: string | null = null;
    if (presetFlag) {
      let repoRoot: string;
      try {
        repoRoot = resolveRepoRoot(rawRoot);
      } catch {
        return errorOutput("config", "INVALID_ARGS", "--preset is per-repo; run inside a repo or pass --repo-root.", 1);
      }
      const existing = loadRepoConfig(repoRoot);
      const detected = detectRepoCommands(repoRoot);
      const repoBase =
        existing ??
        createDefaultConfig({
          defaultBranch: resolveDefaultBranch(repoRoot),
          forgeType: (await detectForge({ remoteUrl: resolveOriginUrl(repoRoot) })).type,
          ...(detected.setupCommand ? { setupCommand: detected.setupCommand } : {}),
          keepDirs: detected.keepDirs,
          preflightCommands: detected.preflightCommands,
        });
      repoConfigPath = saveRepoConfig(repoRoot, { ...repoBase, preset: presetFlag as OwlGateConfig["preset"] });
    }

    const globalTouched = [startFlag, endFlag, modeFlag, budgetFlag, reviewerFlag, oracleFlag, rolesJson].some((f) => f !== undefined);
    let configPath: string | null = null;
    if (globalTouched) {
      try {
        configPath = saveGlobalSettings(updated);
      } catch (err) {
        return errorOutput("config", "INVALID_MODEL", err instanceof Error ? err.message : String(err), 1);
      }
    }
    return okOutput("config", { saved: true, scope: "global", configPath, repoConfigPath, config: updated });
  }

  return errorOutput("config", "INVALID_ARGS", "Usage: owlgate config <show|set> [--repo-root <dir>]", 1);
}
