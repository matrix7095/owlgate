import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from "yaml";
import { runGit } from "./run.js";

const OWLGATE_HOOK = '#!/bin/sh\nexec owlgate check-push --stdin "$@"\n';

const resolvePrePushHook = (repoRoot: string): string => resolve(repoRoot, runGit(repoRoot, ["rev-parse", "--git-path", "hooks/pre-push"]));

export function inspectPrePushHook(repoRoot: string): { installed: boolean; path: string } {
  const path = resolvePrePushHook(repoRoot);
  try {
    const hook = readFileSync(path, "utf8");
    const executable = process.platform === "win32" || (statSync(path).mode & 0o111) !== 0;
    const active = (s: string) => s.split(/\r?\n/).filter((line) => !line.trimStart().startsWith("#")).join("\n");
    const invokes = (s: string) => /\bowlgate\s+check-push\b/.test(active(s));
    if (executable && (invokes(hook) || (/\blefthook\b/.test(active(hook)) && lefthookHasOwlgate(repoRoot)))) {
      return { installed: true, path };
    }
  } catch {}
  return { installed: false, path };
}

const LEFTHOOK_CONFIG_NAMES = ["lefthook.yml", "lefthook.yaml", ".lefthook.yml", ".lefthook.yaml"] as const;
const OWLGATE_LEFTHOOK_RUN = "owlgate check-push --stdin";
const OWLGATE_RUN_RE = /\bowlgate\s+check-push\b/;

/** First lefthook main config present in the repo root, in lefthook's own lookup order. */
export function findLefthookConfig(repoRoot: string): string | null {
  for (const name of LEFTHOOK_CONFIG_NAMES) {
    const path = join(repoRoot, name);
    if (existsSync(path)) return path;
  }
  return null;
}

const prePushCommands = (doc: ReturnType<typeof parseDocument>): YAMLMap | null => {
  const prePush = doc.get("pre-push", true);
  if (!isMap(prePush)) return null;
  const commands = prePush.get("commands", true);
  return isMap(commands) ? commands : null;
};

const runsOwlgate = (node: unknown): boolean => {
  if (!isMap(node)) return false;
  const run = node.get("run", true);
  return isScalar(run) && typeof run.value === "string" && OWLGATE_RUN_RE.test(run.value);
};

const commandsInvokeOwlgate = (commands: YAMLMap | null): boolean =>
  commands !== null && commands.items.some((pair) => runsOwlgate(pair.value));

/** lefthook >= 1.10 also accepts a `jobs` list next to (or instead of) `commands`. */
const jobsInvokeOwlgate = (doc: ReturnType<typeof parseDocument>): boolean => {
  const jobs = doc.getIn(["pre-push", "jobs"], true);
  return isSeq(jobs) && jobs.items.some(runsOwlgate);
};

const prePushInvokesOwlgate = (doc: ReturnType<typeof parseDocument>): boolean =>
  commandsInvokeOwlgate(prePushCommands(doc)) || jobsInvokeOwlgate(doc);

function lefthookHasOwlgate(repoRoot: string): boolean {
  const path = findLefthookConfig(repoRoot);
  if (!path) return false;
  const doc = parseDocument(readFileSync(path, "utf8"));
  return doc.errors.length === 0 && prePushInvokesOwlgate(doc);
}

/**
 * Adds the owlgate command to an existing lefthook config. The YAML is edited as a document,
 * so an existing `pre-push` section keeps its other commands and comments instead of being
 * shadowed by a second top-level `pre-push:` key.
 */
export function mergeLefthookPrePush(raw: string): string | null {
  const doc = parseDocument(raw);
  if (doc.errors.length > 0) throw new Error(`Cannot parse lefthook config: ${doc.errors[0]?.message ?? "invalid YAML"}`);
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error("Cannot parse lefthook config: top level is not a mapping");
  if (prePushInvokesOwlgate(doc)) return null;
  const isEmpty = (node: unknown): boolean => node === undefined || node === null || (isScalar(node) && node.value === null);
  const prePush = doc.get("pre-push", true);
  if (!isEmpty(prePush) && !isMap(prePush)) throw new Error("Cannot merge into lefthook config: pre-push is not a mapping");
  const commands = isMap(prePush) ? prePush.get("commands", true) : undefined;
  if (!isEmpty(commands) && !isMap(commands)) throw new Error("Cannot merge into lefthook config: pre-push.commands is not a mapping");
  let key = "owlgate";
  for (let i = 2; isMap(commands) && commands.has(key); i++) key = `owlgate-${i}`;
  const entry = doc.createNode({ run: OWLGATE_LEFTHOOK_RUN });
  if (isMap(commands)) commands.set(key, entry);
  else if (isMap(prePush)) prePush.set("commands", doc.createNode({ [key]: entry }));
  else doc.set("pre-push", doc.createNode({ commands: { [key]: entry } }));
  return doc.toString();
}

export function installPrePushHook(repoRoot: string): { readonly mode: "lefthook" | "git-hook"; readonly path: string } {
  const lefthookPath = findLefthookConfig(repoRoot);
  if (lefthookPath) {
    const merged = mergeLefthookPrePush(readFileSync(lefthookPath, "utf8"));
    if (merged !== null) writeFileSync(lefthookPath, merged, "utf8");
    return { mode: "lefthook", path: lefthookPath };
  }
  const { path: hookPath, installed } = inspectPrePushHook(repoRoot);
  if (!installed) {
    if (existsSync(hookPath)) {
      if (readFileSync(hookPath, "utf8") !== OWLGATE_HOOK) {
        throw new Error(`Existing pre-push hook at ${hookPath}. Integrate owlgate check-push --stdin manually.`);
      }
    } else {
      mkdirSync(dirname(hookPath), { recursive: true });
      writeFileSync(hookPath, OWLGATE_HOOK, { encoding: "utf8", mode: 0o755, flag: "wx" });
    }
    chmodSync(hookPath, 0o755);
  }
  return { mode: "git-hook", path: hookPath };
}
