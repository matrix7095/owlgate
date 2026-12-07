import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  validateOwlGateConfig,
  type OwlGateConfig,
} from "../../contracts/index.js";
import { resolvePrimaryWorktreeRoot } from "../git/index.js";

export const CONFIG_REL_PATH = ".owlgate/config.json";
export const CURRENT_DEFAULTS_VERSION = 1;

export function defaultStateDir(): string {
  return process.env["OWLGATE_STATE_DIR"] ?? join(homedir(), ".local", "state", "owlgate");
}

export function defaultConfigDir(): string {
  return process.env["OWLGATE_CONFIG_DIR"] ?? join(homedir(), ".config", "owlgate");
}

export function defaultLedgerPath(): string {
  return join(defaultStateDir(), "ledger.v1.sqlite");
}

export function detectRepoCommands(repoRoot: string): {
  readonly setupCommand?: string;
  readonly keepDirs: readonly string[];
  readonly preflightCommands: readonly string[];
} {
  const pkgPath = join(repoRoot, "package.json");
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const scripts = pkg.scripts ?? {};
    const setupCommand = existsSync(join(repoRoot, "pnpm-lock.yaml"))
      ? "pnpm install --frozen-lockfile"
      : existsSync(join(repoRoot, "package-lock.json"))
        ? "npm ci"
        : "npm install";
    const preflight: string[] = [];
    if ("verify" in scripts) {
      preflight.push("npm run verify");
    } else {
      if ("typecheck" in scripts) preflight.push("npm run typecheck");
      if ("test" in scripts) preflight.push("npm test");
    }
    return {
      setupCommand,
      keepDirs: ["node_modules"],
      preflightCommands: preflight.length > 0 ? preflight : ["npm test"],
    };
  }

  if (existsSync(join(repoRoot, "pyproject.toml"))) {
    const setupCommand = existsSync(join(repoRoot, "uv.lock")) ? "uv sync --frozen" : undefined;
    return {
      ...(setupCommand ? { setupCommand } : {}),
      keepDirs: [".venv"],
      preflightCommands: ["pytest"],
    };
  }

  if (existsSync(join(repoRoot, "Makefile"))) {
    const makefile = readFileSync(join(repoRoot, "Makefile"), "utf8");
    const preflight = /^test:/m.test(makefile) ? ["make test"] : [];
    return { keepDirs: [], preflightCommands: preflight };
  }

  return { keepDirs: [], preflightCommands: [] };
}

export function createDefaultConfig(input: {
  readonly defaultBranch: string;
  readonly timezone?: string;
  readonly forgeType?: OwlGateConfig["forge"]["type"];
  readonly setupCommand?: string;
  readonly keepDirs?: readonly string[];
  readonly preflightCommands?: readonly string[];
}): OwlGateConfig {
  const tz = input.timezone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  return {
    configVersion: 1,
    defaultsVersion: CURRENT_DEFAULTS_VERSION,
    preset: "balanced-overnight",
    timezone: tz,
    defaultBranch: input.defaultBranch,
    overnightWindow: { start: "23:00", end: "09:00" },
    models: { mode: "simple", budget: "medium" },
    ...(input.setupCommand || (input.keepDirs && input.keepDirs.length > 0)
      ? {
          setup: {
            ...(input.setupCommand ? { command: input.setupCommand } : {}),
            ...(input.keepDirs && input.keepDirs.length > 0 ? { keep: [...input.keepDirs] } : {}),
          },
        }
      : {}),
    preflight: {
      commands: [...(input.preflightCommands ?? [])],
      timeoutSec: 300,
    },
    limits: {
      maxQaRounds: 3,
      maxExtendedRounds: 5,
      maxWaiveFollowUps: 3,
      diffReviewMaxLines: 150,
      staleMultiplier: 1.5,
      defaultTimeoutMinutes: 30,
    },
    forge: {
      type: input.forgeType ?? "auto",
    },
  };
}

export function loadRepoConfig(repoRoot: string): OwlGateConfig | null {
  const localPath = join(repoRoot, CONFIG_REL_PATH);
  let configPath: string | null = existsSync(localPath) ? localPath : null;
  if (!configPath) {
    // Linked worktrees do not share gitignored .owlgate/ files; inherit the primary checkout's config when present.
    const primaryRoot = resolvePrimaryWorktreeRoot(repoRoot);
    if (primaryRoot && primaryRoot !== repoRoot) {
      const primaryPath = join(primaryRoot, CONFIG_REL_PATH);
      if (existsSync(primaryPath)) configPath = primaryPath;
    }
  }
  if (!configPath) return null;
  const raw = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
  const checked = validateOwlGateConfig(raw);
  if (!checked.ok) {
    throw new Error(
      `Invalid ${CONFIG_REL_PATH}: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
    );
  }
  return checked.value;
}

export function saveRepoConfig(repoRoot: string, config: OwlGateConfig): string {
  const checked = validateOwlGateConfig(config);
  if (!checked.ok) {
    throw new Error(
      `Cannot save invalid config: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`,
    );
  }
  const configPath = join(repoRoot, CONFIG_REL_PATH);
  mkdirSync(join(repoRoot, ".owlgate"), { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(checked.value, null, 2)}\n`, "utf8");
  return configPath;
}

export type GateSettings = Pick<OwlGateConfig, "overnightWindow" | "models"> & {
  readonly timezone?: string;
};

export function globalSettingsPath(): string {
  return join(defaultConfigDir(), "settings.json");
}

function validateSettings(raw: Partial<GateSettings>, source: string): Partial<GateSettings> {
  const probe = { ...createDefaultConfig({ defaultBranch: "main", timezone: "UTC" }), ...raw };
  const checked = validateOwlGateConfig(probe);
  if (!checked.ok) {
    throw new Error(`Invalid ${source}: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  }
  return {
    ...(raw.overnightWindow ? { overnightWindow: checked.value.overnightWindow } : {}),
    ...(raw.models ? { models: checked.value.models } : {}),
    ...(typeof raw.timezone === "string" && raw.timezone.trim() ? { timezone: checked.value.timezone } : {}),
  };
}

export function loadGlobalSettings(): Partial<GateSettings> {
  const p = globalSettingsPath();
  if (!existsSync(p)) return {};
  return validateSettings(JSON.parse(readFileSync(p, "utf8")) as Partial<GateSettings>, p);
}

export function saveGlobalSettings(settings: GateSettings): string {
  const p = globalSettingsPath();
  const checked = validateSettings(settings, "settings");
  mkdirSync(defaultConfigDir(), { recursive: true });
  writeFileSync(p, `${JSON.stringify(checked, null, 2)}\n`, "utf8");
  return p;
}

export function resolveGateSettings(config: OwlGateConfig | null): Required<GateSettings> {
  const g = loadGlobalSettings();
  const fallbackTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return {
    overnightWindow: g.overnightWindow ?? config?.overnightWindow ?? { start: "23:00", end: "09:00" },
    models: g.models ?? config?.models ?? { mode: "simple", budget: "medium" },
    timezone: g.timezone ?? config?.timezone ?? fallbackTz,
  };
}
