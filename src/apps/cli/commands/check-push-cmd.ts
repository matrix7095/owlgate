import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CliOutput } from "../../../contracts/index.js";
import {
  OWLGATE_REVIEW_CONTEXT,
  resolveRepoForgePort,
} from "../../../adapters/forge/status-port.js";
import { defaultV1StateDir } from "../../../adapters/sqlite/store.js";
import { loadPolicy, parsePolicyOverlayFile, POLICY_REL_PATH } from "../../../adapters/fs/policy.js";
import { findRedundantRepoOverrides } from "../../../adapters/fs/policy-writer.js";
import {
  installPrePushHook,
  resolveDefaultBranch,
  resolveGitDir,
  resolvePrimaryRepoRoot,
  resolveRepoRoot,
  runGit,
} from "../../../adapters/git/index.js";
import {
  discoverOrcaModelCatalog,
  getOrcaVersion,
  isOrcaVersionSupported,
  MIN_ORCA_VERSION,
} from "../../../adapters/orca-cli/index.js";
import { pickModel } from "../../../kernel/policy.js";
import { errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import { evaluateLocalReviewGate } from "../../shared/review-gate.js";
import type { CliRuntimeContext } from "../context.js";

const ZERO_SHA = "0000000000000000000000000000000000000000";

export interface PushRefUpdate {
  readonly localRef: string;
  readonly localSha: string;
  readonly remoteRef: string;
  readonly remoteSha: string;
}

function parsePrePushStdin(stdinText: string | undefined): readonly PushRefUpdate[] {
  if (!stdinText) return [];
  const out: PushRefUpdate[] = [];
  for (const rawLine of stdinText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;
    out.push({
      localRef: parts[0]!,
      localSha: parts[1]!,
      remoteRef: parts[2]!,
      remoteSha: parts[3]!,
    });
  }
  return out;
}

export function handleCheckPush(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string } {
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const updates = parsePrePushStdin(ctx.stdinText);
  const nonDeleteUpdates = updates.filter((u) => u.localSha !== ZERO_SHA);

  if (updates.length > 0 && nonDeleteUpdates.length === 0) {
    return okOutput("check-push", {
      allowed: true,
      reason: "branch_deletion_only",
    });
  }

  const peelCommit = (sha: string): string | null => {
    try {
      return runGit(repoRoot, ["rev-parse", "--verify", `${sha}^{commit}`]);
    } catch {
      return null;
    }
  };
  const targetRemote = args.positionals[1]?.trim() || undefined;
  const targets: Array<{
    targetHeadSha?: string;
    targetBaseSha?: string;
    targetBranch?: string;
    targetRemote?: string;
    isNewRemoteRef?: boolean;
  }> = [];
  if (nonDeleteUpdates.length > 0) {
    for (const u of nonDeleteUpdates) {
      const peeledHead = peelCommit(u.localSha);
      if (!peeledHead && u.localRef.startsWith("refs/tags/")) continue;
      const targetBranch = u.localRef.startsWith("refs/heads/")
        ? u.localRef.slice("refs/heads/".length)
        : undefined;
      const isNewRemoteRef = u.remoteSha === ZERO_SHA;
      const targetBaseSha =
        u.remoteSha && !isNewRemoteRef ? (peelCommit(u.remoteSha) ?? u.remoteSha) : undefined;
      targets.push({
        targetHeadSha: peeledHead ?? u.localSha,
        ...(targetBaseSha ? { targetBaseSha } : {}),
        ...(targetBranch ? { targetBranch } : {}),
        ...(targetRemote ? { targetRemote } : {}),
        ...(isNewRemoteRef ? { isNewRemoteRef: true } : {}),
      });
    }
    if (targets.length === 0) {
      return okOutput("check-push", { allowed: true, reason: "non_commit_tags_only" });
    }
  } else {
    targets.push({});
  }

  const warnings: string[] = [];
  let lastGate: ReturnType<typeof evaluateLocalReviewGate> | null = null;
  for (const t of targets) {
    const gate = evaluateLocalReviewGate({
      repoRoot,
      event: "push",
      ...(ctx.v1DbPath ? { v1DbPath: ctx.v1DbPath } : {}),
      ...(ctx.env ? { env: ctx.env } : {}),
      ...t,
    });
    if (gate.notifyBody && !warnings.includes(gate.notifyBody)) warnings.push(gate.notifyBody);
    if (gate.decision !== "allow") {
      const msg = gate.denyMessage ?? "owlgate: HEAD has not passed Reviewer.";
      const err = errorOutput(
        "check-push",
        "UNREVIEWED_HEAD",
        msg,
        1,
        'owlgate review --skip --reason "<原因>"',
        {
          ...(gate.headSha ? { headSha: gate.headSha } : {}),
          ...(warnings.length > 0 ? { warnings } : {}),
          elapsedMs: gate.elapsedMs,
        },
      );
      return {
        ...err,
        plainText: `${[...warnings, msg].join("\n")}\n`,
      };
    }
    lastGate = gate;
  }

  const gate = lastGate!;
  const ok = okOutput(
    "check-push",
    {
      allowed: true,
      reason: gate.reason,
      ...(gate.headSha ? { headSha: gate.headSha } : {}),
      ...(gate.carriedForwardFrom ? { carriedForwardFrom: gate.carriedForwardFrom } : {}),
      ...(gate.carriedForwardFromSha ? { carriedForwardFromSha: gate.carriedForwardFromSha } : {}),
      elapsedMs: gate.elapsedMs,
    },
    warnings,
  );
  return {
    ...ok,
    ...(warnings.length > 0 ? { plainText: `${warnings.join("\n")}\n` } : {}),
  };
}

function buildMinimalRepoOverlayTemplate(): string {
  return [
    "# OwlGate repository policy overlay.",
    "# Unset fields inherit from global (~/.config/owlgate/policy.yaml) and built-in defaults.",
    "# Run `owlgate config show` to inspect merged values and field sources.",
    "version: 1",
    "",
  ].join("\n");
}

export async function handleV1Init(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const defaultBranch = resolveDefaultBranch(repoRoot);
  const ownPolicyPath = join(repoRoot, POLICY_REL_PATH);
  const primaryRoot = resolvePrimaryRepoRoot(repoRoot);
  const primaryPolicyPath = primaryRoot ? join(primaryRoot, POLICY_REL_PATH) : null;
  let policyPath = ownPolicyPath;
  let policyCreated = false;
  const warnings: string[] = [];

  if (!existsSync(ownPolicyPath)) {
    if (primaryPolicyPath && existsSync(primaryPolicyPath)) {
      policyPath = primaryPolicyPath;
      warnings.push(
        `已在主仓检测到策略文件 ${primaryPolicyPath}，当前工作树自动继承；如需本分支独立覆盖，请手动创建 ${ownPolicyPath}。`,
      );
    } else {
      mkdirSync(join(repoRoot, ".owlgate"), { recursive: true });
      writeFileSync(ownPolicyPath, buildMinimalRepoOverlayTemplate(), "utf8");
      policyCreated = true;
    }
  }

  const hook = installPrePushHook(repoRoot);
  const forgeRes = ctx.forge
    ? { forge: ctx.forge, remoteUrl: null, hasToken: true }
    : await resolveRepoForgePort(repoRoot);
  const reqStatus = await forgeRes.forge.requireStatus(defaultBranch, OWLGATE_REVIEW_CONTEXT);

  if (!reqStatus.configured && reqStatus.manualSteps.length > 0) {
    warnings.push(...reqStatus.manualSteps);
  }

  return okOutput(
    "init",
    {
      repoRoot,
      defaultBranch,
      policyPath,
      policyCreated,
      prePushHook: hook,
      forgeKind: forgeRes.forge.kind,
      requiredStatusContext: OWLGATE_REVIEW_CONTEXT,
      requiredStatusConfigured: reqStatus.configured,
      manualSteps: reqStatus.manualSteps,
    },
    warnings,
  );
}

export async function handleV1Doctor(
  args: ParsedArgs,
  ctx: CliRuntimeContext,
): Promise<{ readonly exitCode: number; readonly output: CliOutput }> {
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const warnings: string[] = [];
  const checks: Record<string, unknown> = {};

  const orcaVersion = ctx.orca?.version ? await ctx.orca.version() : getOrcaVersion();
  const orcaOk = Boolean(orcaVersion && isOrcaVersionSupported(orcaVersion));
  checks["orca"] = { version: orcaVersion, minimum: MIN_ORCA_VERSION, ok: orcaOk };
  if (!orcaOk) {
    warnings.push(`Orca CLI >= ${MIN_ORCA_VERSION} is required (detected: ${orcaVersion ?? "none"}).`);
  }

  const inOrcaTerminal = Boolean(process.env["ORCA_TERMINAL_HANDLE"]?.trim());
  checks["orcaTerminal"] = { active: inOrcaTerminal };
  if (!inOrcaTerminal) {
    warnings.push(
      "ORCA_TERMINAL_HANDLE is not set: `owlgate review` must run inside an Orca terminal (or pass `--from <handle>`).",
    );
  }

  const loadedPolicy = loadPolicy(repoRoot, ctx.env ? { env: ctx.env } : undefined);
  checks["policy"] = loadedPolicy.ok
    ? {
        ok: true,
        source: loadedPolicy.source,
        path: loadedPolicy.path,
        layers: loadedPolicy.layers,
        enforce: loadedPolicy.policy.enforce ?? true,
      }
    : { ok: false, path: loadedPolicy.path, error: loadedPolicy.error };
  if (!loadedPolicy.ok) {
    warnings.push(loadedPolicy.error);
  } else {
    warnings.push(...loadedPolicy.warnings);
    if (loadedPolicy.layers.repo) {
      const repoOverlay = parsePolicyOverlayFile(loadedPolicy.layers.repo, "repo");
      const lower = loadPolicy(repoRoot, {
        ...(ctx.env ? { env: ctx.env } : {}),
        globalPolicyPath: loadedPolicy.layers.global ?? null,
        repoPolicyOverride: null,
      });
      if (repoOverlay.ok && lower.ok) {
        const redundant = findRedundantRepoOverrides(repoOverlay.overlay, lower.policy);
        if (redundant.length > 0) {
          warnings.push(
            `Repo policy duplicates lower-layer keys (${redundant.join(", ")}); run \`owlgate config unset --scope repo ${redundant.join(" ")}\` to inherit.`,
          );
        }
      }
    }
  }

  let available: { agent: string; model: string; family: string }[] = [];
  if (ctx.orca?.listInstalledAgents && ctx.orca?.listModels) {
    const installed = await ctx.orca.listInstalledAgents();
    for (const a of installed) {
      const models = await ctx.orca.listModels(a.id);
      for (const m of models) available.push({ agent: m.agent, model: m.model, family: m.family });
    }
  } else {
    available = discoverOrcaModelCatalog().map((m) => ({
      agent: m.agent,
      model: m.model,
      family: m.family,
    }));
  }

  if (loadedPolicy.ok) {
    const oraclePick = pickModel(loadedPolicy.policy.roles.oracle, available, null, "xhigh");
    const reviewerPick = pickModel(loadedPolicy.policy.roles.reviewer, available, null, "high");
    checks["models"] = {
      availableCount: available.length,
      oracleAvailable: Boolean(oraclePick),
      reviewerAvailable: Boolean(reviewerPick),
    };
    if (!oraclePick) warnings.push("No available model matches `roles.oracle` candidates.");
    if (!reviewerPick) warnings.push("No available model matches `roles.reviewer` candidates.");

    const primaryReviewerEffort =
      loadedPolicy.policy.roles.reviewer.find((c) => c.enabled !== false)?.effort ?? "high";
    const effortOverrides: string[] = [];
    loadedPolicy.policy.rules.forEach((rule, idx) => {
      if (rule.then.action === "review" && rule.then.effort && rule.then.effort !== primaryReviewerEffort) {
        effortOverrides.push(`#${idx}(${rule.then.effort})`);
      }
    });
    if (effortOverrides.length > 0) {
      warnings.push(
        `Policy rules ${effortOverrides.join(", ")} in ${loadedPolicy.path} override Reviewer candidate effort (${primaryReviewerEffort}); remove rule-level \`effort\` to follow the model effort setting.`,
      );
    }
  }

  const forgeRes = ctx.forge
    ? { forge: ctx.forge, remoteUrl: null, hasToken: true }
    : await resolveRepoForgePort(repoRoot);
  checks["forge"] = {
    kind: forgeRes.forge.kind,
    hasToken: forgeRes.hasToken,
    softOnly: forgeRes.forge.kind === "generic-git",
  };
  if (forgeRes.forge.kind === "generic-git") {
    warnings.push("纯 git 远端（generic-git）不支持平台必需状态检查，只能软拦截（依赖本地 pre-push）。");
  } else if (!forgeRes.hasToken) {
    warnings.push(`No forge token found for ${forgeRes.forge.kind}; commit status writes will be skipped.`);
  }

  const gitDir = resolveGitDir(repoRoot);
  const hookPath = join(gitDir, "hooks", "pre-push");
  const hookInstalled =
    existsSync(hookPath) && readFileSync(hookPath, "utf8").includes("owlgate check-push");
  checks["prePushHook"] = { installed: hookInstalled, path: hookPath };
  if (!hookInstalled) {
    warnings.push("pre-push hook is not configured for `owlgate check-push`; run `owlgate init`.");
  }

  const legacyLedger = join(ctx.stateDir ?? defaultV1StateDir(), "ledger.v1.sqlite");
  if (existsSync(legacyLedger)) {
    checks["legacyLedger"] = { exists: true, path: legacyLedger };
    warnings.push(`旧版台账 ${legacyLedger} 在 v1 中不再读取或迁移，可手动删除。`);
  }

  return okOutput("doctor", { repoRoot, checks, ok: warnings.length === 0 }, warnings);
}
