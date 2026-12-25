import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Build } from "./sandbox.js";

export const ROOT = resolve(import.meta.dirname, "../..");
/** The release that new code is compared with: the newest one that this source follows. */
export const REFERENCE = `v${(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version}`;
/** The release whose bundles hold the texts of defects.ts. */
export const DEFECT_BASE = "v5.2.7";
/** Fixed releases: the one that a user of the new source tree can go back to, and the last whose status has no `snapshotVersion` (ADR-0021). */
export const GO_BACK = "v5.2.7", OLD_STATUS = "v5.0.0";
const INSTALLED = ["bin", "messages", "orca-plugin.json", "package.json", "policy", "prompts", "skills", "src", "tsconfig.json"];

function ensureTag(ref: string): void {
  if (!/^v\d/.test(ref)) return;
  try { execFileSync("git", ["rev-parse", "-q", "--verify", `${ref}^{commit}`], { cwd: ROOT, stdio: "ignore" }); }
  catch { execFileSync("git", ["fetch", "-q", "--depth", "1", "origin", `refs/tags/${ref}:refs/tags/${ref}`], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] }); }
}

/** Lays out one build as users install it: a Git ref with its shipped bundles, or `.` for the bundles in `dist/`. */
export function prepareBuild(source: string, into: string): Build {
  mkdirSync(into, { recursive: true });
  if (source !== ".") {
    ensureTag(source);
    const archive = execFileSync("git", ["archive", source, ...INSTALLED], { cwd: ROOT, maxBuffer: 512 * 1024 * 1024 });
    execFileSync("tar", ["-x", "-C", into], { input: archive });
    return into;
  }
  for (const [built, shipped] of [["dist/owlgate.mjs", "bin/owlgate.bundle.mjs"], ["dist/owlgate-worker.mjs", "bin/owlgate-worker.bundle.mjs"]] as const) {
    if (!existsSync(join(ROOT, built))) throw new Error(`Missing ${built}. Run \`pnpm run build\` first.`);
    mkdirSync(join(into, "bin"), { recursive: true });
    cpSync(join(ROOT, built), join(into, shipped));
  }
  for (const path of INSTALLED.filter((p) => p !== "bin")) cpSync(join(ROOT, path), join(into, path), { recursive: true });
  cpSync(join(ROOT, "bin/owlgate.mjs"), join(into, "bin/owlgate.mjs"));
  return into;
}

/** Copies a build and changes one piece of its code. `file` is a shipped bundle, or the path of a panel source, which Orca builds itself. The text must occur exactly once, so a planted defect cannot silently miss. */
export function plantDefect(from: Build, into: string, file: "cli" | "worker" | (string & {}), find: string, replace: string): Build {
  cpSync(from, into, { recursive: true });
  const path = join(into, file === "cli" ? "bin/owlgate.bundle.mjs" : file === "worker" ? "bin/owlgate-worker.bundle.mjs" : file), code = readFileSync(path, "utf8");
  const hits = code.split(find).length - 1;
  if (hits !== 1) throw new Error(`Expected the code to change exactly once, found ${hits}: ${find}`);
  writeFileSync(path, code.replace(find, () => replace));
  return into;
}
