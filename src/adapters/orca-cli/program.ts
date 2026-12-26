import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * How to start the `orca` command. Node gives each address of a host 250 ms, which is too short for a host that is far away,
 * and Orca's own launcher drops the option that changes this. So its program is started directly where the launcher is known.
 */
export const DNS_RESULT_ORDER_FLAG = "--dns-result-order=ipv4first", HAPPY_EYEBALLS_TIMEOUT_FLAG = "--network-family-autoselection-attempt-timeout=2000";
const MAX_LAUNCHER_BYTES = 4_096;

export interface OrcaProgram { readonly file: string; readonly args: readonly string[]; readonly env: NodeJS.ProcessEnv }
type Start = Omit<OrcaProgram, "args"> & { readonly before: readonly string[] };

export function withHappyEyeballsEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const options = baseEnv["NODE_OPTIONS"]?.trim() ?? "";
  return /(?:^|\s)--network-family-autoselection-attempt-timeout(?:=|\s|$)/.test(options) ? baseEnv : { ...baseEnv, NODE_OPTIONS: `${options} ${HAPPY_EYEBALLS_TIMEOUT_FLAG}`.trim() };
}

const without = (env: NodeJS.ProcessEnv, names: readonly string[]): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));

/** The macOS app: its command is a script inside the bundle. */
function findInApp(file: string, env: NodeJS.ProcessEnv): Start | null {
  const contents = /^(.*\/[^/]+\.app\/Contents)\/Resources\/bin\/[^/]+$/.exec(file.replace(/\\/g, "/"))?.[1];
  if (!contents) return null;
  const script = join(contents, "Resources", "app.asar.unpacked", "out", "cli", "index.js"), app = join(contents, "MacOS", "Orca");
  const helper = join(contents, "Helpers", "Orca Agents.app", "Contents", "MacOS", "Orca Agents"), hasHelper = existsSync(helper);
  if (!existsSync(script) || (!hasHelper && !existsSync(app))) return null;
  const clean = without(env, ["NODE_OPTIONS", "NODE_REPL_EXTERNAL_MODULE", "BUN_OPTIONS"]);
  return { file: hasHelper ? helper : app, before: [DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, script], env: hasHelper ? clean : { ...clean, ELECTRON_RUN_AS_NODE: "1" } };
}

/** The Linux launcher: a short shell script that clears some variables and starts Node. */
function readLauncher(file: string, env: NodeJS.ProcessEnv): Start | null {
  const { size } = statSync(file);
  if (!statSync(file).isFile() || size === 0 || size > MAX_LAUNCHER_BYTES) return null;
  const text = readFileSync(file, "utf8"), cleared = /^\s*unset\s+([^\n]+)$/m.exec(text)?.[1] ?? "", [, node, script] = /^\s*exec\s+'([^']+)'\s+'([^']+)'\s+"\$@"\s*$/m.exec(text) ?? [];
  if (!text.startsWith("#!") || !/\bNODE_OPTIONS\b/.test(cleared) || !node || !script || !existsSync(node) || !existsSync(script)) return null;
  const clean = without(env, cleared.trim().split(/\s+/)), userData = /^\s*export\s+ORCA_USER_DATA_PATH='([^']+)'\s*$/m.exec(text)?.[1];
  return { file: node, before: [HAPPY_EYEBALLS_TIMEOUT_FLAG, script], env: userData && !clean["ORCA_USER_DATA_PATH"] ? { ...clean, ORCA_USER_DATA_PATH: userData } : clean };
}

export function resolveOrcaExecSpec(file: string, args: readonly string[], baseEnv: NodeJS.ProcessEnv = process.env): OrcaProgram {
  // Bare commands are resolved by PATH, not relative to the current directory.
  if (process.platform !== "win32" && file.includes("/") && existsSync(file)) {
    try {
      const real = realpathSync(file), start = findInApp(real, baseEnv) ?? readLauncher(real, baseEnv);
      if (start) return { file: start.file, args: [...start.before, ...args], env: start.env };
    } catch { /* Not a launcher that is known here. */ }
  }
  return { file, args, env: withHappyEyeballsEnv(baseEnv) };
}
