import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  checkKeyPermissions,
  ensureRepoKey,
  importRepoKey,
  readRepoKeys,
  rotateRepoKey,
} from "../../../adapters/crypto/keys.js";
import {
  applyForgeProtection,
  detectForge,
  probeDefenseCapabilities,
  resolveForgeToken,
} from "../../../adapters/forge/index.js";
import {
  createDefaultConfig,
  defaultConfigDir,
  defaultLedgerPath,
  detectRepoCommands,
  loadRepoConfig,
  saveRepoConfig,
} from "../../../adapters/fs/config.js";
import {
  ensureGitInfoExclude,
  installPrePushHook,
  parseRepoSlugFromUrl,
  resolvePrimaryRepoName,
  resolveDefaultBranch,
  resolveOriginUrl,
  resolveRepoRoot,
} from "../../../adapters/git/index.js";
import {
  discoverOrcaModelCatalog,
  getOrcaVersion,
  isOrcaVersionSupported,
} from "../../../adapters/orca-cli/index.js";
import { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import { createOrcaCatalogModelProvider } from "../../../extensions/model-providers/index.js";
import { computeProbedDefenseTier } from "../../../kernel/defense.js";
import { evaluateAfkPrerequisites } from "../../../kernel/presence.js";
import type { ForgePort } from "../../../ports/forge.js";
import type { OrcaPort } from "../../../ports/orca.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";

export interface CliRuntimeContext {
  readonly cwd: string;
  readonly ledgerPath?: string;
  readonly v1DbPath?: string;
  readonly stateDir?: string;
  readonly pollIntervalMs?: number;
  readonly stdinText?: string;
  readonly orca?: Partial<OrcaPort>;
  readonly forge?: ForgePort;
}

export interface CliTestHarnessContext extends CliRuntimeContext {
  readonly allowVerdictInjection?: boolean;
}

export async function handleInit(args: ParsedArgs, ctx: CliRuntimeContext) {
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const defaultBranch = resolveDefaultBranch(repoRoot);
  const originUrl = resolveOriginUrl(repoRoot);
  const repoSlug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(repoRoot));
  const detectedCommands = detectRepoCommands(repoRoot);
  const forge = await detectForge({ remoteUrl: originUrl });
  const warnings: string[] = [];

  const catalog = discoverOrcaModelCatalog();
  let modelSelectionSummary: Record<string, unknown> = { discoveredCount: catalog.length };
  if (catalog.length > 0) {
    const provider = createOrcaCatalogModelProvider(catalog);
    const sel = await provider.selectModel({
      role: "reviewer",
      budget: "medium",
      authorFamily: catalog[0]?.family ?? null,
      catalog,
    });
    modelSelectionSummary = {
      discoveredCount: catalog.length,
      primary: sel.primary,
      sameFamily: sel.same_family,
    };
    if (sel.warnings) warnings.push(...sel.warnings);
  } else {
    warnings.push("No Orca agent model catalog detected; configure models or run inside Orca.");
  }

  const config = createDefaultConfig({
    defaultBranch,
    forgeType: forge.type,
    ...(detectedCommands.setupCommand ? { setupCommand: detectedCommands.setupCommand } : {}),
    keepDirs: detectedCommands.keepDirs,
    preflightCommands: detectedCommands.preflightCommands,
  });
  const configPath = saveRepoConfig(repoRoot, config);

  const ledgerPath = ctx.ledgerPath ?? defaultLedgerPath();
  const ledger = new SqliteLedger(ledgerPath);
  const schemaVersion = ledger.migrationState.dbVersion;
  ledger.close();

  const hook = installPrePushHook(repoRoot);
  const excludeAdded = ensureGitInfoExclude(repoRoot, ".owlgate/");
  const keyInfo = ensureRepoKey(repoSlug);

  const defenseTier = computeProbedDefenseTier({
    tagPushVerified: false,
    requiredChecksVerified: false,
    ciRunnerVerified: false,
    serverHooksVerified: false,
  });

  const protectPreview = buildForgeProtectPlan(forge.type, repoSlug, defaultBranch);

  return okOutput(
    "init",
    {
      repoRoot,
      repoSlug,
      defaultBranch,
      configPath,
      ledgerPath,
      ledgerSchemaVersion: schemaVersion,
      hook,
      excludeAdded,
      keyPath: keyInfo.path,
      keyCreated: keyInfo.created,
      forge,
      defenseTier,
      models: modelSelectionSummary,
      forgeProtectPreview: protectPreview,
    },
    warnings,
  );
}

export async function handleDoctor(args: ParsedArgs, ctx: CliRuntimeContext) {
  const serverMode = boolFlag(args.flags, "server");
  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
  const nodeOk = nodeMajor >= 24;

  if (serverMode) {
    const hasEnvKey = Boolean(process.env["OWLGATE_ATTEST_KEY"]?.trim());
    return okOutput("doctor", {
      mode: "server",
      nodeVersion: process.version,
      nodeOk,
      attestationKeyConfigured: hasEnvKey,
      preReceiveReady: nodeOk && hasEnvKey,
    });
  }

  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const originUrl = resolveOriginUrl(repoRoot);
  const repoSlug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(repoRoot));
  const config = loadRepoConfig(repoRoot);
  const reprobe = boolFlag(args.flags, "reprobe");
  const forge = await detectForge({
    ...(config && !reprobe ? { configuredType: config.forge.type } : {}),
    ...(config?.forge.baseUrl ? { configuredBaseUrl: config.forge.baseUrl } : {}),
    remoteUrl: originUrl,
  });

  const orcaVersion = getOrcaVersion();
  const orcaSupported = orcaVersion ? isOrcaVersionSupported(orcaVersion) : false;
  const keyPerm = checkKeyPermissions(repoSlug);
  const tokenPresent = Boolean(resolveForgeToken(originUrl));

  const ledgerPath = ctx.ledgerPath ?? defaultLedgerPath();
  const ledger = new SqliteLedger(ledgerPath);
  const migration = ledger.migrationState;
  const nowMs = Date.now();
  const cutoff14d = new Date(nowMs - 14 * 86_400_000).toISOString();
  const cutoff7d = new Date(nowMs - 7 * 86_400_000).toISOString();
  const events14d = ledger.listEvents().filter((e) => e.at >= cutoff14d);
  const completedRuns14d = ledger.listRuns().filter((r) => r.status === "completed" && r.gate !== "decision" && r.updated_at >= cutoff14d).length;
  const manualOverrides14d = events14d.filter((e) => e.payload["manual"] === true).length;
  const overrideRate = completedRuns14d === 0 ? 0 : manualOverrides14d / completedRuns14d;
  const hasRecentPreflight =
    Boolean(config && config.preflight.commands.length > 0) &&
    events14d.some((e) => e.at >= cutoff7d && e.kind === "attestation_issued");
  ledger.close();

  const token = resolveForgeToken(originUrl);
  const probeRemote = boolFlag(args.flags, "reprobe") || boolFlag(args.flags, "probe-remote");
  const probed = await probeDefenseCapabilities({
    repoRoot,
    repoSlug,
    defaultBranch: config?.defaultBranch ?? resolveDefaultBranch(repoRoot),
    forgeType: forge.type,
    apiBaseUrl: forge.apiBaseUrl,
    token,
    probeTagPush: probeRemote && originUrl !== null,
  });
  const defenseTier = computeProbedDefenseTier(probed);

  const afkCheck = evaluateAfkPrerequisites({
    hasPreflightPassed7d: hasRecentPreflight,
    onlineCompletedRuns14d: completedRuns14d,
    humanOverrideRate14d: overrideRate,
    defenseTier,
  });

  const warnings: string[] = [];
  if (!orcaVersion) warnings.push("orca CLI not found; headless direct agent-cli dispatch will be used.");
  else if (!orcaSupported) warnings.push(`orca version ${orcaVersion} is below minimum 1.4.290.`);
  if (!keyPerm.exists) warnings.push("Repository attestation key missing; run `owlgate init`.");
  else if (!keyPerm.modeOk) warnings.push(`Key permissions ${keyPerm.modeOctal} are too open; expected 0600.`);
  if (defenseTier === "detect") {
    warnings.push("Defense tier is `detect`; run `owlgate forge protect` to upgrade to `server` or `receive`.");
  }

  return okOutput(
    "doctor",
    {
      repoRoot,
      repoSlug,
      nodeVersion: process.version,
      nodeOk,
      orcaVersion,
      orcaSupported,
      configPresent: config !== null,
      ledgerSchemaVersion: migration.dbVersion,
      ledgerReadOnly: migration.readOnly,
      keyPermissions: keyPerm,
      forge,
      forgeTokenPresent: tokenPresent,
      defenseTier,
      afkPrerequisites: afkCheck,
      relaxedChecks: config && config.preflight.commands.length === 0 ? ["preflight.commands is empty"] : [],
    },
    warnings,
  );
}

function buildForgeProtectPlan(
  forgeType: string,
  repoSlug: string,
  defaultBranch: string,
): Record<string, unknown> {
  if (forgeType === "github") {
    return {
      forge: "github",
      targetBranch: defaultBranch,
      ciTemplate: "templates/ci/github-actions.yml -> .github/workflows/owlgate-attest.yml",
      requiredCheck: "owlgate/attest",
      secretName: "OWLGATE_ATTEST_KEY",
      mergePolicy: "Allow squash & merge commit; disable rebase merge (4.8).",
    };
  }
  if (forgeType === "gitlab") {
    return {
      forge: "gitlab",
      targetBranch: defaultBranch,
      ciTemplate: "templates/ci/gitlab-ci.yml -> .gitlab-ci.yml",
      requiredCheck: "owlgate-attest (Pipelines must succeed)",
      secretName: "OWLGATE_ATTEST_KEY",
      mergePolicy: "Protected branch + squash/merge commit; disable rebase merge.",
    };
  }
  if (forgeType === "gitea") {
    return {
      forge: "gitea",
      targetBranch: defaultBranch,
      ciTemplate: "templates/ci/gitea-actions.yml -> .gitea/workflows/owlgate-attest.yml",
      requiredCheck: "owlgate/attest",
      secretName: "OWLGATE_ATTEST_KEY",
      mergePolicy: "Required status checks on protected branch.",
    };
  }
  return {
    forge: "generic-git",
    repoSlug,
    targetBranch: defaultBranch,
    serverHook: "Install templates/hooks/pre-receive on server for `receive` tier; otherwise use `owlgate audit` (`detect` tier).",
  };
}

export async function handleForge(args: ParsedArgs, ctx: CliRuntimeContext) {
  const sub = args.positionals[1];
  if (sub !== "protect") {
    return errorOutput("forge", "INVALID_SUBCOMMAND", "Expected: owlgate forge protect [--dry-run]", 1);
  }
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const originUrl = resolveOriginUrl(repoRoot);
  const repoSlug = parseRepoSlugFromUrl(originUrl, resolvePrimaryRepoName(repoRoot));
  const config = loadRepoConfig(repoRoot);
  const defaultBranch = config?.defaultBranch ?? resolveDefaultBranch(repoRoot);
  const forge = await detectForge({
    ...(config ? { configuredType: config.forge.type } : {}),
    remoteUrl: originUrl,
  });
  const dryRun = boolFlag(args.flags, "dry-run");
  const plan = buildForgeProtectPlan(forge.type, repoSlug, defaultBranch);
  const token = resolveForgeToken(originUrl);

  if (dryRun) {
    return okOutput("forge", {
      subcommand: "protect",
      dryRun: true,
      applied: false,
      tokenPresent: Boolean(token),
      plan,
      adminSteps: token
        ? ["Run `owlgate forge protect` without --dry-run to write workflow and apply branch protection."]
        : ["Set OWLGATE_FORGE_TOKEN or apply the CI template and branch protection rules as repository admin."],
    });
  }

  const { key: repoSigningKey } = ensureRepoKey(repoSlug);
  const appliedRes = await applyForgeProtection({
    repoRoot,
    repoSlug,
    defaultBranch,
    forgeType: forge.type,
    apiBaseUrl: forge.apiBaseUrl,
    token,
    repoSigningKey,
  });

  return okOutput("forge", {
    subcommand: "protect",
    dryRun: false,
    tokenPresent: Boolean(token),
    plan,
    ...appliedRes,
  });
}

export function handleKey(args: ParsedArgs, ctx: CliRuntimeContext) {
  const sub = args.positionals[1];
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const repoSlug =
    stringFlag(args.flags, "repo") ??
    args.positionals[2] ??
    parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));

  if (sub === "export") {
    const keys = readRepoKeys(repoSlug);
    if (!keys[0]) {
      return errorOutput("key", "KEY_NOT_FOUND", `No key found for ${repoSlug}.`, 1, "owlgate init");
    }
    return okOutput("key", { action: "export", repo: repoSlug, key: keys[0] });
  }
  if (sub === "import") {
    const rawKey = stringFlag(args.flags, "key") ?? ctx.stdinText ?? "";
    const path = importRepoKey(repoSlug, rawKey);
    return okOutput("key", { action: "import", repo: repoSlug, path });
  }
  if (sub === "rotate") {
    const rotated = rotateRepoKey(repoSlug);
    return okOutput("key", {
      action: "rotate",
      repo: repoSlug,
      path: rotated.path,
      previousKeyRetainedFor24h: rotated.previousKey !== null,
      nextStep: "Update CI secret OWLGATE_ATTEST_KEY (and OWLGATE_ATTEST_KEY_PREV during 24h window).",
    });
  }
  return errorOutput("key", "INVALID_SUBCOMMAND", "Expected: owlgate key <export|import|rotate>", 1);
}

export function handleSelf(args: ParsedArgs) {
  const sub = args.positionals[1];
  const pinFile = join(defaultConfigDir(), "version-pin.json");
  mkdirSync(defaultConfigDir(), { recursive: true });

  if (sub === "pin") {
    const version = args.positionals[2];
    if (!version) {
      return errorOutput("self", "MISSING_VERSION", "Usage: owlgate self pin <version>", 1);
    }
    const prev = existsSync(pinFile)
      ? (JSON.parse(readFileSync(pinFile, "utf8")) as { current?: string }).current ?? null
      : null;
    writeFileSync(pinFile, `${JSON.stringify({ current: version, previous: prev }, null, 2)}\n`, "utf8");
    return okOutput("self", { action: "pin", pinnedVersion: version, previousVersion: prev });
  }

  if (sub === "rollback") {
    if (!existsSync(pinFile)) {
      return errorOutput("self", "NO_PREVIOUS_VERSION", "No previous pinned version found to rollback.", 1);
    }
    const data = JSON.parse(readFileSync(pinFile, "utf8")) as { current?: string; previous?: string | null };
    if (!data.previous) {
      return errorOutput("self", "NO_PREVIOUS_VERSION", "Previous version is empty.", 1);
    }
    writeFileSync(
      pinFile,
      `${JSON.stringify({ current: data.previous, previous: data.current ?? null }, null, 2)}\n`,
      "utf8",
    );
    return okOutput("self", {
      action: "rollback",
      activeVersion: data.previous,
      rolledBackFrom: data.current ?? null,
    });
  }

  return errorOutput("self", "INVALID_SUBCOMMAND", "Expected: owlgate self <pin|rollback>", 1);
}
