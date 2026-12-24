import { loadPolicy } from "../../adapters/fs/policy.js";
import { loadRubricCatalog, REPO_RUBRICS_REL_DIR } from "../../adapters/fs/rubrics.js";
import { resolveHeadSha, runGit } from "../../adapters/git/index.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { resolveOracleConfig } from "../../kernel/policy.js";
import type { RoundOutcome } from "../../kernel/round-outcome.js";
import { resolveEffectiveRubricEnforcement } from "../../kernel/rubrics.js";
import { resolveReviewBaseDetails } from "./base.js";
import { loadPolicyForRef } from "./policy-at-ref.js";
import { digest, type ProjectScope } from "./project-scope.js";

export type PlanRules = { readonly ok: true; readonly key: string; readonly policy: OwlGatePolicy; readonly ref: string | null } | { readonly ok: false; readonly key: null; readonly error: string };

/** The round limit and rubrics that judge a plan, from the default branch. The same rules are applied, recorded and compared. `planConfirmationOn` reads `confirm_plans`. */
export function readPlanRules(repoRoot: string, scope: ProjectScope, env?: NodeJS.ProcessEnv): PlanRules {
  const ref = scope.sha ?? guessBase(repoRoot), options = env ? { env } : {};
  const loaded = ref ? loadPolicyForRef(repoRoot, ref, options) : loadPolicy(repoRoot, options);
  if (!loaded.ok) return { ok: false, key: null, error: loaded.error };
  const { policy } = loaded, { confirm_plans: _confirm, ...oracle } = policy.oracle ?? {}, own = readUserRubrics(policy, options);
  return { ok: true, key: digest(oracle, policy.rubrics ?? null, ref ? readRubricsTree(repoRoot, ref) : "", ...(own.length ? [own] : [])), policy, ref };
}

function guessBase(repoRoot: string): string | null {
  try { return resolveReviewBaseDetails(repoRoot, resolveHeadSha(repoRoot)).baseSha; } catch { return null; }
}

/** One object ID stands for all rubrics that the commit brings. */
function readRubricsTree(repoRoot: string, ref: string): string {
  try { return runGit(repoRoot, ["rev-parse", "--verify", "-q", `${ref}:${REPO_RUBRICS_REL_DIR}`]); } catch { return ""; }
}

const readUserRubrics = (policy: OwlGatePolicy, options: { readonly env?: NodeJS.ProcessEnv }) => loadRubricCatalog({ repoMode: "none", ...options }).docs
  .filter((d) => d.namespace === "user" && resolveEffectiveRubricEnforcement(policy, d) !== "off" && d.roles.includes("oracle") && d.stages.includes("plan"))
  .map((d) => [d.id, d.version, d.defaultEnforcement, d.body]);

/** True while the owner confirms every plan. An unreadable policy counts as on, so that no unconfirmed approval is used. */
export function planConfirmationOn(repoRoot: string, env?: NodeJS.ProcessEnv): boolean {
  const loaded = loadPolicy(repoRoot, env ? { env } : undefined);
  return !loaded.ok || resolveOracleConfig(loaded.policy).confirm_plans;
}

/** An older round without a digest of its rules is compared by the round limit that it stored. With neither, nothing is proven. */
export const judgedUnderRules = (outcome: Pick<RoundOutcome, "planRules" | "planMaxRounds">, rules: PlanRules): boolean => rules.ok &&
  (outcome.planRules ? outcome.planRules === rules.key : outcome.planMaxRounds === resolveOracleConfig(rules.policy).plan_max_rounds);
