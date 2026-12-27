import { fileURLToPath } from "node:url";
import { applyBundle } from "../../../adapters/fs/upgrade-bundle.js";
import { planUpgrade, type InstallMethod, type UpgradePlan } from "../../../usecases/upgrade.js";
import { boolFlag, stringFlag, type ParsedArgs } from "../args.js";
import { APPLY_UPGRADE as APPLY } from "../command-table.js";
import type { CliRuntimeContext } from "../context.js";
import { errorOutput, okOutput, type CommandResult } from "../output.js";

export interface UpgradeCommandDeps { readonly fetcher?: typeof fetch; readonly platform?: NodeJS.Platform; readonly currentModulePath?: string; readonly installRoot?: string }

const CHECK = "owlgate upgrade --check";
const SYNC_REMOVED = 'Asset sync has been removed. Update the OwlGate plugin in Orca Plugins UI and click "Install / Reinstall CLI", or run npm install -g owlgate@latest.';
const isSource = (raw: string): raw is InstallMethod | "auto" => raw === "auto" || raw === "github" || raw === "npm";

/** `owlgate upgrade`. */
export async function handleV1Upgrade({ flags }: ParsedArgs, ctx: CliRuntimeContext, currentVersion: string, deps: UpgradeCommandDeps = {}): Promise<CommandResult> {
  if (flags.has("sync-assets")) {
    return { ...errorOutput("upgrade", "UPGRADE_MANUAL_REQUIRED", SYNC_REMOVED, 1, "npm install -g owlgate@latest", { currentVersion, manualOnly: true, updated: false }), plainText: `${SYNC_REMOVED}\n` };
  }
  const apply = boolFlag(flags, "apply");
  if (apply && flags.size !== 1) return errorOutput("upgrade", "INVALID_ARGUMENT", "Use --apply alone or with --json.", 2, CHECK);
  const source = (stringFlag(flags, "source") ?? "auto").trim().toLowerCase(), wanted = stringFlag(flags, "version");
  if (!isSource(source)) return errorOutput("upgrade", "INVALID_ARGUMENT", `Unsupported --source "${source}". Expected: auto | github | npm.`, 2, CHECK);
  const plan = await planUpgrade({
    currentVersion, source, ...(wanted ? { wanted } : {}), modulePath: deps.currentModulePath ?? fileURLToPath(import.meta.url), ...(deps.installRoot ? { installRoot: deps.installRoot } : {}),
    env: ctx.env ?? process.env, platform: deps.platform ?? process.platform, fetcher: deps.fetcher ?? fetch,
  });
  if ("problem" in plan) return plan.problem === "INVALID_VERSION" ? errorOutput("upgrade", plan.problem, plan.message, 2, CHECK) : errorOutput("upgrade", plan.problem, plan.message, 1);
  if (apply) return applyUpgrade(plan, ctx.stdinText);
  const { targetVersion, method, order, releaseUrl, npmCommand, upgrade } = plan, isLatest = order === 0 && !boolFlag(flags, "force");
  return {
    ...okOutput("upgrade", {
      currentVersion, targetVersion, updateAvailable: order > 0, upToDate: order === 0, downgrade: order < 0, method, manualOnly: !upgrade, updated: false,
      commands: { ...(upgrade ? { apply: APPLY } : {}), npm: npmCommand, orcaPlugin: 'Update the OwlGate plugin in Orca Plugins UI and click "Install / Reinstall CLI".', releaseUrl },
    }),
    plainText: isLatest ? `Already on latest version v${currentVersion}.\n` : describePlan(plan, currentVersion),
  };
}

function applyUpgrade({ upgrade, targetVersion, order, method }: UpgradePlan, input: string | undefined): CommandResult {
  if (!upgrade) return errorOutput("upgrade", "UPGRADE_UNAVAILABLE", "Requires a paired CLI and a verified stable release at or above the installed version.", 2, CHECK);
  const updated = order > 0, { currentVersion } = upgrade;
  if (updated) {
    if (!input) return errorOutput("upgrade", "UPGRADE_INPUT_REQUIRED", "Pipe the official .mjs release into --apply (16 MiB maximum).", 2, APPLY);
    try { applyBundle(upgrade, input); }
    catch (err) { return errorOutput("upgrade", "UPGRADE_FAILED", err instanceof Error ? err.message : String(err), 1, CHECK); }
  }
  return {
    ...okOutput("upgrade", { currentVersion, targetVersion, installedVersion: targetVersion, method, manualOnly: false, updated, updateAvailable: false, upToDate: true, downgrade: false }),
    plainText: updated ? `Updated OwlGate CLI from v${currentVersion} to v${targetVersion}.\n` : `Already on latest version v${currentVersion}.\n`,
  };
}

function describePlan({ targetVersion, order, npmCommand, releaseUrl, upgrade }: UpgradePlan, currentVersion: string): string {
  const compared = order > 0 ? `New version v${targetVersion} available (current: v${currentVersion}).`
    : order === 0 ? `Current version is v${currentVersion}; target version is v${targetVersion}.` : `Current version v${currentVersion} is newer than target v${targetVersion}.`;
  if (upgrade) return `${compared}\nApply the latest stable CLI with GitHub CLI:\n  ${APPLY}\n`;
  return `${compared}
Upgrade manually:
  - Orca plugin users: update the OwlGate plugin in Orca Plugins UI, then click "Install / Reinstall CLI" to sync local or paired hosts.
  - Standalone CLI users: run \`${npmCommand}\`
  - Release page: ${releaseUrl}
`;
}
