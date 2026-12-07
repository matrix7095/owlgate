import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  dispatchWorkerProcess,
  type DispatchWorkerResult,
} from "../../../adapters/agent-cli/index.js";
import { defaultStateDir, resolveGateSettings } from "../../../adapters/fs/config.js";
import { resolvePackagedAsset } from "../../../adapters/fs/package-asset.js";
import { discoverOrcaModelCatalog } from "../../../adapters/orca-cli/index.js";
import type { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import {
  validateVerdict,
  VERDICT_SCHEMA_JSON,
  type ModelSelection,
  type OwlGateConfig,
  type Verdict,
} from "../../../contracts/index.js";
import {
  createExternalCommandModelProvider,
  createOrcaCatalogModelProvider,
} from "../../../extensions/model-providers/index.js";
import { inferModelFamily, isProvenCrossFamily } from "../../../kernel/model-family.js";
import type { GateKind } from "../../../kernel/ports.js";
import { buildGatePrompt, computeStaleTimeoutMs } from "../../../kernel/prompts.js";

export interface RunGateWorkerInput {
  readonly gate: GateKind;
  readonly role: ModelSelection["role"];
  readonly runId: string;
  readonly headSha: string;
  readonly cwd: string;
  readonly allowedDecisions: readonly Verdict["decision"][];
  readonly untrustedSections: readonly { readonly label: string; readonly content: string }[];
  readonly extraInstructions?: string;
  readonly config: OwlGateConfig | null;
  readonly ledger: SqliteLedger;
  readonly authorFamily: string | null;
  readonly explicitAgent?: string;
  readonly explicitModel?: string;
  readonly explicitEffort?: "low" | "medium" | "high" | "xhigh";
  readonly effortCap?: "low" | "medium" | "high" | "xhigh";
  readonly dispatchFn?: (
    input: Parameters<typeof dispatchWorkerProcess>[0],
  ) => Promise<DispatchWorkerResult>;
}

export interface RunGateWorkerOutcome {
  readonly ok: boolean;
  readonly verdict: Verdict | null;
  readonly nonce: string;
  readonly agent: string;
  readonly model: string;
  readonly family: string;
  readonly sameFamily: boolean;
  readonly attempts: number;
  readonly durationMs: number;
  /** Tokens summed over every attempt; null when no attempt reported usage. */
  readonly tokens: number | null;
  readonly warnings: readonly string[];
  readonly error?: string;
}

/** Fields every `settled` event carries so the cockpit can show who ran, how long, and at what cost. */
export function workerUsagePayload(ran: Pick<RunGateWorkerOutcome, "agent" | "model" | "durationMs" | "tokens">): Record<string, unknown> {
  return { agent: ran.agent, model: ran.model, duration_ms: ran.durationMs, ...(ran.tokens !== null ? { tokens: ran.tokens } : {}) };
}

export function orderRoleChain<T extends { readonly family: string }>(
  chain: readonly T[],
  authorFamily: string | null,
  crossFamily: boolean,
): T[] {
  if (!crossFamily || !authorFamily || authorFamily === "unknown") return [...chain];
  return [
    ...chain.filter((c) => isProvenCrossFamily(authorFamily, c.family)),
    ...chain.filter((c) => !isProvenCrossFamily(authorFamily, c.family)),
  ];
}

const ROLE_CONFIG_FALLBACKS: Readonly<Record<ModelSelection["role"], readonly string[]>> = {
  reviewer: ["reviewer"],
  oracle: ["oracle"],
  arbitrator: ["arbitrator", "oracle"],
  planner: ["planner", "oracle", "reviewer"],
  ketchup: ["ketchup", "oracle", "reviewer"],
};

export function resolveConfiguredRole(
  roles: OwlGateConfig["models"]["roles"],
  role: ModelSelection["role"],
) {
  if (!roles) return undefined;
  for (const candidate of ROLE_CONFIG_FALLBACKS[role]) {
    const cfg = roles[candidate];
    if (cfg) return cfg;
  }
  return undefined;
}

export async function selectModelsForRole(input: {
  readonly role: ModelSelection["role"];
  readonly config: OwlGateConfig | null;
  readonly authorFamily: string | null;
  readonly explicitAgent?: string;
  readonly explicitModel?: string;
  readonly explicitEffort?: "low" | "medium" | "high" | "xhigh";
}): Promise<ModelSelection> {
  if (input.explicitAgent && input.explicitModel) {
    const family = inferModelFamily(input.explicitModel);
    const sameFamily = !isProvenCrossFamily(input.authorFamily, family);
    return {
      schema_version: 1,
      role: input.role,
      primary: {
        agent: input.explicitAgent,
        model: input.explicitModel,
        ...(input.explicitEffort ? { effort: input.explicitEffort } : {}),
        family,
      },
      fallbacks: [],
      same_family: sameFamily,
      ...(sameFamily ? { warnings: ["Explicit model matches or cannot verify against author family."] } : {}),
    };
  }

  const routerCmd = resolveGateSettings(input.config).models.externalRouterCommand;
  if (routerCmd) {
    const extProvider = createExternalCommandModelProvider(async (req) => {
      const out = execSync(routerCmd, {
        input: JSON.stringify(req),
        encoding: "utf8",
        timeout: 10_000,
      });
      return JSON.parse(out) as unknown;
    });
    return extProvider.selectModel({
      role: input.role,
      budget: resolveGateSettings(input.config).models.budget,
      authorFamily: input.authorFamily,
      catalog: [],
    });
  }

  const models = resolveGateSettings(input.config).models;
  const roleCfg = models.mode === "detailed" ? resolveConfiguredRole(models.roles, input.role) : undefined;
  if (roleCfg) {
    const chain = orderRoleChain(
      [roleCfg, ...(roleCfg.fallbacks ?? [])].map((t) => ({ agent: t.agent, model: t.model, ...(t.effort ? { effort: t.effort } : {}), family: inferModelFamily(t.model) })),
      input.authorFamily,
      roleCfg.crossFamily === true,
    );
    const primary = chain[0]!;
    const sameFamily = !isProvenCrossFamily(input.authorFamily, primary.family);
    return {
      schema_version: 1,
      role: input.role,
      primary,
      fallbacks: chain.slice(1),
      same_family: sameFamily,
      ...(sameFamily && primary.family === "unknown"
        ? { warnings: [`Model "${primary.model}" has an unknown underlying family; conservatively marked as same_family.`] }
        : {}),
    };
  }

  const discovered = discoverOrcaModelCatalog();
  const fallbackCatalog =
    discovered.length > 0
      ? discovered
      : [
          { agent: "claude", model: "claude-sonnet-5-5", family: "claude" },
          { agent: "codex", model: "gpt-5.3-codex", family: "openai" },
        ];
  const provider = createOrcaCatalogModelProvider(fallbackCatalog);
  return provider.selectModel({
    role: input.role,
    budget: resolveGateSettings(input.config).models.budget,
    authorFamily: input.authorFamily,
    catalog: fallbackCatalog,
  });
}

function collectHistoricalDurations(ledger: SqliteLedger, gate: GateKind): number[] {
  const out: number[] = [];
  for (const ev of ledger.listEvents()) {
    if (ev.payload["gate"] === gate && typeof ev.payload["duration_ms"] === "number") {
      out.push(ev.payload["duration_ms"]);
    }
  }
  return out;
}

const EFFORT_RANK: Readonly<Record<"low" | "medium" | "high" | "xhigh", number>> = {
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
};

export function capEffort(
  effort: "low" | "medium" | "high" | "xhigh" | undefined,
  cap?: "low" | "medium" | "high" | "xhigh",
): "low" | "medium" | "high" | "xhigh" | undefined {
  if (!cap) return effort;
  // An agent's own default effort is unknown, so a capped run pins the cap instead of trusting it.
  if (!effort) return cap;
  return EFFORT_RANK[effort] > EFFORT_RANK[cap] ? cap : effort;
}

export function resolveEffectiveEffort(input: {
  readonly agent: string;
  readonly model: string;
  readonly configuredEffort?: "low" | "medium" | "high" | "xhigh" | undefined;
  readonly explicitEffort?: "low" | "medium" | "high" | "xhigh" | undefined;
  readonly effortCap?: "low" | "medium" | "high" | "xhigh" | undefined;
}): "low" | "medium" | "high" | "xhigh" | undefined {
  if (input.explicitEffort) return input.configuredEffort;
  if (input.agent === "opencode") {
    const hashIdx = input.model.indexOf("#");
    const inlineRaw = hashIdx > 0 ? input.model.slice(hashIdx + 1).trim().toLowerCase() : "";
    // On uncapped runs with no separately configured effort, preserve inline variants such as #max or #ultra verbatim.
    if (!input.configuredEffort && !input.effortCap) return undefined;
    const inlineEffort =
      inlineRaw === "low" || inlineRaw === "medium" || inlineRaw === "high" || inlineRaw === "xhigh"
        ? inlineRaw
        : inlineRaw === "max" || inlineRaw === "ultra" || inlineRaw.includes("high")
          ? "xhigh"
          : undefined;
    const baseEffort = input.configuredEffort ?? inlineEffort;
    if (!baseEffort) {
      return inlineRaw && input.effortCap ? input.effortCap : undefined;
    }
    return capEffort(baseEffort, input.effortCap);
  }
  return capEffort(input.configuredEffort, input.effortCap);
}

export function loadPackagedPrompt(fileName: string): string | null {
  if (!/^[A-Za-z0-9._-]+$/.test(fileName)) return null;
  const asset = resolvePackagedAsset("prompts", fileName);
  if (!asset) return null;
  try {
    return readFileSync(asset, "utf8").trim();
  } catch {
    return null;
  }
}

export function finalVerdictPath(runId: string): string | null {
  if (!/^[A-Za-z0-9._-]+$/.test(runId)) return null;
  return join(defaultStateDir(), "runs", runId, "final-verdict.json");
}

export function persistFinalVerdict(runId: string, verdict: unknown): void {
  const filePath = finalVerdictPath(runId);
  if (!filePath) return;
  try {
    mkdirSync(join(defaultStateDir(), "runs", runId), { recursive: true });
    writeFileSync(filePath, `${JSON.stringify(verdict, null, 2)}\n`, "utf8");
  } catch {
  }
}

export function loadFinalVerdict(runId: string): Verdict | null {
  const filePath = finalVerdictPath(runId);
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    const checked = validateVerdict(raw);
    return checked.ok ? checked.value : null;
  } catch {
    return null;
  }
}

const FAMILY_CIRCUIT_BREAKER_LIMIT = 2;
const FAMILY_WIDE_INFRA_ERROR_RE =
  /\b(?:ENOENT|EACCES|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|unauthorized|authentication|invalid[_ ]api[_ ]key|forbidden|401|403|429|rate[_ ]limit|quota)\b/i;

export function isFamilyWideInfraFailure(res: Pick<DispatchWorkerResult, "ok" | "exitCode" | "stalled" | "error">): boolean {
  if (res.ok) return false;
  if (res.stalled) return true;
  if (res.exitCode === 0) return false;
  return FAMILY_WIDE_INFRA_ERROR_RE.test(res.error ?? "");
}

export async function runGateWithModelFallback(
  input: RunGateWorkerInput,
): Promise<RunGateWorkerOutcome> {
  const selection = await selectModelsForRole({
    role: input.role,
    config: input.config,
    authorFamily: input.authorFamily,
    ...(input.explicitAgent ? { explicitAgent: input.explicitAgent } : {}),
    ...(input.explicitModel ? { explicitModel: input.explicitModel } : {}),
    ...(input.explicitEffort ? { explicitEffort: input.explicitEffort } : {}),
  });

  const candidates = [selection.primary, ...selection.fallbacks];
  const stale = computeStaleTimeoutMs({
    historicalDurationsMs: collectHistoricalDurations(input.ledger, input.gate),
    defaultTimeoutMinutes: input.config?.limits.defaultTimeoutMinutes ?? 30,
    multiplier: input.config?.limits.staleMultiplier ?? 1.5,
  });

  const runDir = join(defaultStateDir(), "runs", input.runId);
  const dispatch = input.dispatchFn ?? dispatchWorkerProcess;
  const warnings = [...(selection.warnings ?? [])];
  const errors: string[] = [];
  const familyInfraFailures = new Map<string, number>();
  const trippedFamilies = new Set<string>();
  let totalDurationMs = 0;
  let totalTokens: number | null = null;
  let attemptsRun = 0;

  for (let i = 0; i < candidates.length; i++) {
    const target = candidates[i]!;
    const fam = target.family ?? inferModelFamily(target.model);
    const familyKey = `${target.agent}:${fam}`;
    if ((familyInfraFailures.get(familyKey) ?? 0) >= FAMILY_CIRCUIT_BREAKER_LIMIT) {
      if (!trippedFamilies.has(familyKey)) {
        trippedFamilies.add(familyKey);
        warnings.push(`Circuit breaker skipped remaining ${familyKey} candidates after ${FAMILY_CIRCUIT_BREAKER_LIMIT} consecutive worker failures.`);
      }
      continue;
    }

    attemptsRun += 1;
    const nonce = randomUUID();
    const attemptDir = attemptsRun === 1 ? runDir : join(runDir, `attempt-${attemptsRun}`);
    const verdictPath = join(attemptDir, "verdict.json");

    if (attemptsRun > 1) {
      input.ledger.appendEvent({
        run_id: input.runId,
        at: new Date().toISOString(),
        phase: "retrying_fallback",
        kind: "state_changed",
        decision: "",
        reason: `Retrying with fallback ${target.agent}/${target.model}`,
        evidence_ref: "",
        result: "retrying",
        rollback_plan: "",
        payload: { gate: input.gate, attempt: attemptsRun, agent: target.agent, model: target.model },
      });
    }

    const effectiveEffort = resolveEffectiveEffort({
      agent: target.agent,
      model: target.model,
      configuredEffort: target.effort,
      explicitEffort: input.explicitEffort,
      effortCap: input.effortCap,
    });
    const prompt = buildGatePrompt({
      gate: input.gate,
      runId: input.runId,
      nonce,
      headSha: input.headSha,
      verdictPath,
      verdictSchemaJson: VERDICT_SCHEMA_JSON,
      allowedDecisions: input.allowedDecisions,
      untrustedSections: input.untrustedSections,
      ...(input.extraInstructions ? { extraInstructions: input.extraInstructions } : {}),
    });

    const res = await dispatch({
      agent: target.agent,
      model: target.model,
      effort: effectiveEffort,
      prompt,
      schemaJson: VERDICT_SCHEMA_JSON,
      cwd: input.cwd,
      runId: input.runId,
      runDir: attemptDir,
      nonce,
      staleTimeoutMs: stale.timeoutMs,
      ...(input.config?.setup?.env ? { allowedEnvKeys: input.config.setup.env } : {}),
    });
    totalDurationMs += res.durationMs;
    if (res.tokens !== undefined) totalTokens = (totalTokens ?? 0) + res.tokens;

    if (!res.ok || !res.verdictRaw) {
      // Only count provider/binary/auth/quota-wide infra failures toward the family circuit breaker, never model-specific rejections.
      if (isFamilyWideInfraFailure(res)) {
        familyInfraFailures.set(familyKey, (familyInfraFailures.get(familyKey) ?? 0) + 1);
      }
      errors.push(`${target.agent}/${target.model}: ${res.error ?? "worker failed"}`);
      continue;
    }
    familyInfraFailures.set(familyKey, 0);

    const normalizedRaw =
      typeof res.verdictRaw === "object" && res.verdictRaw !== null
        ? Object.fromEntries(
            Object.entries({
              ...(res.verdictRaw as Record<string, unknown>),
              schema_version: 1,
              run_id: input.runId,
              nonce,
              gate: input.gate,
              head_sha: input.headSha,
            }).filter(([, v]) => v !== null),
          )
        : res.verdictRaw;

    const checked = validateVerdict(normalizedRaw);
    if (!checked.ok) {
      errors.push(
        `${target.agent}/${target.model}: schema mismatch (${checked.issues
          .map((x) => `${x.path} ${x.message}`)
          .join("; ")})`,
      );
      continue;
    }

    if (!input.allowedDecisions.includes(checked.value.decision)) {
      errors.push(
        `${target.agent}/${target.model}: disallowed decision "${checked.value.decision}" for ${input.gate}`,
      );
      continue;
    }

    const sameFamily = !isProvenCrossFamily(input.authorFamily, fam);
    const finalVerdict = { ...checked.value, same_family: sameFamily };
    persistFinalVerdict(input.runId, finalVerdict);
    return {
      ok: true,
      verdict: finalVerdict,
      nonce,
      agent: target.agent,
      model: target.model,
      family: fam,
      sameFamily,
      attempts: attemptsRun,
      durationMs: totalDurationMs,
      tokens: totalTokens,
      warnings,
    };
  }

  return {
    ok: false,
    verdict: null,
    nonce: "",
    agent: candidates[0]?.agent ?? "unknown",
    model: candidates[0]?.model ?? "unknown",
    family: candidates[0]?.family ?? "unknown",
    sameFamily: selection.same_family,
    attempts: attemptsRun,
    durationMs: totalDurationMs,
    tokens: totalTokens,
    warnings,
    error: `All ${attemptsRun} attempted model candidate(s) failed: ${errors.join(" | ")}`,
  };
}
