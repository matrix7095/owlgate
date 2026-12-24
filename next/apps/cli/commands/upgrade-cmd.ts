import { fileURLToPath } from "node:url";
import type { CliOutput } from "../../../contracts/index.js";
import { planUpgrade, type InstallMethod, type UpgradePlan } from "../../../usecases/upgrade.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";

export interface UpgradeCommandDeps { readonly fetcher?: typeof fetch; readonly platform?: NodeJS.Platform; readonly currentModulePath?: string; readonly installRoot?: string }
interface Shown { readonly exitCode: number; readonly output: CliOutput; readonly plainText?: string }

const CHECK = "owlgate upgrade --check";
const SYNC_REMOVED = 'Runtime self-upgrade and asset sync have been removed. Update the OwlGate plugin in Orca Plugins UI and click "Install / Reinstall CLI", or run npm install -g owlgate@latest.';
const isSource = (raw: string): raw is InstallMethod | "auto" => raw === "auto" || raw === "github" || raw === "npm";

/** `owlgate upgrade`. */
export async function handleV1Upgrade({ flags }: ParsedArgs, ctx: CliRuntimeContext, currentVersion: string, deps: UpgradeCommandDeps = {}): Promise<Shown> {
  if (flags.has("sync-assets")) {
    return { ...errorOutput("upgrade", "UPGRADE_MANUAL_REQUIRED", SYNC_REMOVED, 1, "npm install -g owlgate@latest", { currentVersion, manualOnly: true, updated: false }), plainText: `${SYNC_REMOVED}\n` };
  }
  const source = (stringFlag(flags, "source") ?? "auto").trim().toLowerCase(), wanted = stringFlag(flags, "version");
  if (!isSource(source)) return errorOutput("upgrade", "INVALID_ARGUMENT", `Unsupported --source "${source}". Expected: auto | github | npm.`, 2, CHECK);
  const plan = await planUpgrade({
    currentVersion, source, ...(wanted ? { wanted } : {}), modulePath: deps.currentModulePath ?? fileURLToPath(import.meta.url), ...(deps.installRoot ? { installRoot: deps.installRoot } : {}),
    env: ctx.env ?? process.env, platform: deps.platform ?? process.platform, fetcher: deps.fetcher ?? fetch,
  });
  if ("problem" in plan) return plan.problem === "INVALID_VERSION" ? errorOutput("upgrade", plan.problem, plan.message, 2, CHECK) : errorOutput("upgrade", plan.problem, plan.message, 1);
  const { targetVersion, method, order, releaseUrl, npmCommand } = plan, isLatest = order === 0 && !boolFlag(flags, "force");
  return {
    ...okOutput("upgrade", {
      currentVersion, targetVersion, updateAvailable: order > 0, upToDate: order === 0, downgrade: order < 0, method, manualOnly: true, updated: false,
      commands: { npm: npmCommand, orcaPlugin: 'Update the OwlGate plugin in Orca Plugins UI and click "Install / Reinstall CLI".', releaseUrl },
    }),
    plainText: isLatest ? `Already on latest version v${currentVersion}.\n` : describePlan(plan, currentVersion),
  };
}

function describePlan({ targetVersion, order, npmCommand, releaseUrl }: UpgradePlan, currentVersion: string): string {
  const compared = order > 0 ? `New version v${targetVersion} available (current: v${currentVersion}).`
    : order === 0 ? `Current version is v${currentVersion}; target version is v${targetVersion}.` : `Current version v${currentVersion} is newer than target v${targetVersion}.`;
  return `${compared}
OwlGate CLI does not auto-download or execute code at runtime. Upgrade manually:
  - Orca plugin users: update the OwlGate plugin in Orca Plugins UI, then click "Install / Reinstall CLI" to sync local or paired hosts.
  - Standalone CLI users: run \`${npmCommand}\`
  - Release page: ${releaseUrl}
`;
}
