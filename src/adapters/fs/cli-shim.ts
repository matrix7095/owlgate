import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The `owlgate` command of this host: a small file that starts the CLI inside the plugin. A file without the marker is the owner's and is never touched. */
const UNIX_MARKER = "# owlgate-plugin-shim", WINDOWS_MARKER = "rem owlgate-plugin-shim";
/** Orca installs each version of a plugin in a folder of its own, so a path to another one points to an old version. */
const INSTALLED_PLUGIN = /[\\/](?:appdata[\\/](?:roaming|local)|\.config|library[\\/]application support)[\\/]orca[\\/]plugins[\\/][^\\/]*owlgate[^\\/]*(?:[\\/][^\\/]+)?[\\/]bin[\\/]owlgate\.mjs$/i;

export const resolvePluginRoot = (): string => {
  const file = fileURLToPath(import.meta.url);
  return file.endsWith(".ts") ? resolve(dirname(file), "..", "..", "..") : resolve(dirname(file), "..");
};

function shimPathIn(home: string, platform: NodeJS.Platform): string {
  return platform === "win32" ? join(process.env["LOCALAPPDATA"] ?? join(home, "AppData", "Local"), "owlgate", "owlgate.cmd") : join(home, ".local", "bin", "owlgate");
}
function findBundledEntry(pluginRoot: string): string | null {
  const entry = join(pluginRoot, "bin", "owlgate.mjs"), hasProgram = [join("dist", "owlgate.mjs"), join("bin", "owlgate.bundle.mjs")].some((file) => existsSync(join(pluginRoot, file)));
  return existsSync(entry) && hasProgram ? entry : null;
}
export function resolveLocalCliPath(pluginRoot = resolvePluginRoot(), homeDir = homedir(), platform: NodeJS.Platform = process.platform): string | null {
  const shim = shimPathIn(homeDir, platform);
  return existsSync(shim) ? shim : findBundledEntry(pluginRoot);
}

interface Shim { readonly exists: boolean; readonly isManaged: boolean; readonly content?: string }
function readShim(path: string, isWindows: boolean): Shim {
  try {
    if (!lstatSync(path).isFile()) return { exists: true, isManaged: false };
    const content = readFileSync(path, "utf8"), marker = isWindows ? WINDOWS_MARKER : UNIX_MARKER;
    return { exists: true, isManaged: content.split(/\r?\n/).some((line) => (isWindows ? line.trim().toLowerCase() : line.trim()) === marker), content };
  } catch (err) { return (err as NodeJS.ErrnoException).code === "ENOENT" ? { exists: false, isManaged: true } : { exists: true, isManaged: false }; }
}

function describeShim(node: string, entry: string, isWindows: boolean): string {
  const quote = (text: string) => `'${text.replace(/'/g, "'\\''")}'`;
  return isWindows
    ? `@echo off\r\n${WINDOWS_MARKER}\r\nsetlocal\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${node}" "${entry}" %*\r\n`
    : `#!/bin/sh\n${UNIX_MARKER}\nELECTRON_RUN_AS_NODE=1 exec ${quote(node)} ${quote(entry)} "$@"\n`;
}

/** Puts the file in place in one step, so that a shell never starts half of it. */
function writeShim(path: string, content: string, isWindows: boolean): void {
  const draft = join(dirname(path), `.owlgate-shim-${process.pid}-${Math.random().toString(36).slice(2, 10)}`);
  try {
    writeFileSync(draft, content, isWindows ? "utf8" : { encoding: "utf8", mode: 0o755 });
    if (!isWindows) chmodSync(draft, 0o755);
    renameSync(draft, path);
  } catch (err) {
    rmSync(draft, { force: true });
    throw err;
  }
}

export function ensureLocalCliAutoInstalled(
  pluginRoot = resolvePluginRoot(), homeDir = homedir(), platform: NodeJS.Platform = process.platform, nodeExec = process.execPath,
): { readonly installedPath: string | null; readonly created: boolean; readonly preserved?: boolean; readonly error?: string } {
  const entry = findBundledEntry(pluginRoot), isWindows = platform === "win32", path = shimPathIn(homeDir, platform);
  if (!entry) return { installedPath: null, created: false, error: "Bundled CLI entry file not found in plugin." };
  try {
    mkdirSync(dirname(path), { recursive: true });
    const { exists, isManaged, content } = readShim(path, isWindows), wanted = describeShim(nodeExec, entry, isWindows);
    if (exists && !isManaged) return { installedPath: path, created: false, preserved: true };
    if (exists && content === wanted) return { installedPath: path, created: false };
    writeShim(path, wanted, isWindows);
    return { installedPath: path, created: true };
  } catch (err) { return { installedPath: null, created: false, error: err instanceof Error ? err.message : String(err) }; }
}

/** The program that a managed shim starts. */
function entryOf(content: string, isWindows: boolean): string | null {
  const word = String.raw`('(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"|\S+)`, unixLine = new RegExp(String.raw`(?:^|\s)exec\s+${word}\s+${word}\s+"\$@"$`);
  for (const line of content.split(/\r?\n/).map((text) => text.trim())) {
    if (isWindows) {
      const [, first, second] = /^"([^"]+)"\s+"([^"]+)"\s+%\*$/i.exec(line) ?? /^node\s+"([^"]+)"\s+%\*$/i.exec(line) ?? [];
      if (first) return second ?? first;
    } else {
      const quoted = unixLine.exec(line)?.[2];
      if (quoted) return unquote(quoted);
    }
  }
  return null;
}
function unquote(word: string): string {
  if (word.length < 2) return word;
  if (word.startsWith("'") && word.endsWith("'")) return word.slice(1, -1).replace(/'\\''/g, "'");
  return word.startsWith('"') && word.endsWith('"') ? word.slice(1, -1).replace(/\\(["\\])/g, "$1") : word;
}

export function pointsToManagedBundle(home: string, platform: NodeJS.Platform, bundle: string): boolean {
  const isWindows = platform === "win32", shim = readShim(shimPathIn(home, platform), isWindows);
  return Boolean(shim.isManaged && shim.content && entryOf(shim.content, isWindows) === bundle);
}

/** Renews the shim after an update of the plugin has removed the folder that it points to. It never creates one. */
export function repairStaleManagedLocalCliShim(
  pluginRoot = resolvePluginRoot(), homeDir = homedir(), platform: NodeJS.Platform = process.platform, nodeExec = process.execPath,
): { readonly repaired: boolean; readonly installedPath: string | null; readonly reason: "absent" | "unmanaged" | "up_to_date" | "no_entry" | "repaired" | "error"; readonly error?: string } {
  const entry = findBundledEntry(pluginRoot), isWindows = platform === "win32", path = shimPathIn(homeDir, platform);
  if (!entry) return { repaired: false, installedPath: null, reason: "no_entry" };
  const { exists, isManaged, content } = readShim(path, isWindows);
  if (!exists) return { repaired: false, installedPath: null, reason: "absent" };
  if (!isManaged || !content) return { repaired: false, installedPath: path, reason: "unmanaged" };
  const target = entryOf(content, isWindows), keyOf = (file: string) => (isWindows ? file.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase() : file.replace(/\/+$/, ""));
  if (target && existsSync(target) && !(INSTALLED_PLUGIN.test(target) && keyOf(target) !== keyOf(entry))) return { repaired: false, installedPath: path, reason: "up_to_date" };
  const { installedPath, created, error } = ensureLocalCliAutoInstalled(pluginRoot, homeDir, platform, nodeExec);
  if (!installedPath || error) return { repaired: false, installedPath, reason: "error", ...(error ? { error } : {}) };
  return { repaired: created, installedPath, reason: created ? "repaired" : "up_to_date" };
}
