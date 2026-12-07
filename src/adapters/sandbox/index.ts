import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Verdict } from "../../contracts/index.js";
import { validateReproFiles } from "../../kernel/events.js";
import type { EmpiricalReproCheck, ReproOutcome } from "../../kernel/settle.js";
import { listTrackedFiles } from "../git/index.js";

export type SandboxMode = "container" | "weak";

export interface SandboxPlan {
  readonly mode: SandboxMode;
  readonly runtime?: "podman" | "docker";
  readonly image?: string;
  readonly timeoutSec: number;
  readonly networkEnabledForRepro: false;
}

export function detectContainerRuntime(): "podman" | "docker" | null {
  for (const bin of ["podman", "docker"] as const) {
    const r = spawnSync(bin, ["--version"], { stdio: "ignore" });
    if (r.status === 0) return bin;
  }
  return null;
}

export function planSandbox(input: {
  readonly image?: string;
  readonly containerRuntimeAvailable: boolean;
  readonly runtime?: "podman" | "docker";
  readonly timeoutSec?: number;
}): SandboxPlan {
  const mode: SandboxMode =
    input.image && input.containerRuntimeAvailable ? "container" : "weak";
  return {
    mode,
    ...(mode === "container" && input.runtime ? { runtime: input.runtime } : {}),
    ...(mode === "container" && input.image ? { image: input.image } : {}),
    timeoutSec: input.timeoutSec ?? 120,
    networkEnabledForRepro: false,
  };
}

export function compileOutputRegex(pattern: string): RegExp {
  if (pattern.length > 256) throw new Error("repro expect.output_regex longer than 256 chars");
  const flagSet = new Set<string>(["m"]);
  let body = pattern;
  while (true) {
    const m = /^\(\?([ims]+)\)/.exec(body);
    if (!m?.[1]) break;
    for (const ch of m[1]) flagSet.add(ch);
    body = body.slice(m[0].length);
  }
  if (body.length === 0) {
    throw new Error("repro expect.output_regex cannot consist only of inline flags");
  }
  const flags = ["i", "m", "s"].filter((f) => flagSet.has(f)).join("");
  return new RegExp(body, flags);
}

function matchesExpectation(
  exitCode: number | null,
  combinedOutput: string,
  expect: NonNullable<Verdict["findings"][number]["repro"]>["expect"],
): boolean {
  if (exitCode === null) return false;
  const exitMatches =
    expect.exit === "nonzero" ? exitCode !== 0 : exitCode === expect.exit;
  if (!exitMatches) return false;
  if (expect.output_regex) {
    const re = compileOutputRegex(expect.output_regex);
    return re.test(combinedOutput);
  }
  return true;
}

export function executeReproOnce(input: {
  readonly worktreePath: string;
  readonly repro: NonNullable<Verdict["findings"][number]["repro"]>;
  readonly plan: SandboxPlan;
  readonly allowedEnvKeys?: readonly string[];
}): { readonly outcome: ReproOutcome; readonly exitCode: number | null; readonly outputExcerpt: string } {
  const tracked = listTrackedFiles(input.worktreePath);
  const files = input.repro.files ?? [];
  const check = validateReproFiles(files, tracked);
  if (!check.ok) {
    return { outcome: "error_or_timeout", exitCode: null, outputExcerpt: check.reason };
  }

  const createdPaths: string[] = [];
  const tempHome = mkdtempSync(join(tmpdir(), "owlgate-repro-home-"));

  try {
    for (const f of files) {
      const target = join(input.worktreePath, f.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, f.content, "utf8");
      createdPaths.push(target);
    }

    const timeoutMs = input.plan.timeoutSec * 1000;
    let res;
    if (input.plan.mode === "container" && input.plan.runtime && input.plan.image) {
      res = spawnSync(
        input.plan.runtime,
        [
          "run",
          "--rm",
          "--network=none",
          "-v",
          `${input.worktreePath}:/workspace:rw`,
          "-w",
          "/workspace",
          input.plan.image,
          "sh",
          "-c",
          input.repro.cmd,
        ],
        { encoding: "utf8", timeout: timeoutMs },
      );
    } else {
      const cleanEnv: Record<string, string> = {
        PATH: process.env["PATH"] ?? process.env["Path"] ?? "/usr/bin:/bin",
        LANG: process.env["LANG"] ?? "C.UTF-8",
        HOME: tempHome,
      };
      if (process.platform === "win32") {
        for (const winKey of ["ComSpec", "SYSTEMROOT", "SystemRoot", "WINDIR", "PATHEXT", "USERPROFILE"]) {
          const val = process.env[winKey];
          if (val !== undefined) cleanEnv[winKey] = val;
        }
      }
      for (const k of input.allowedEnvKeys ?? []) {
        const v = process.env[k];
        if (v !== undefined) cleanEnv[k] = v;
      }
      res = spawnSync(input.repro.cmd, {
        cwd: input.worktreePath,
        env: cleanEnv,
        shell: true,
        encoding: "utf8",
        timeout: timeoutMs,
      });
    }

    const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim();
    const excerpt = combined.slice(0, 1000);
    if (res.error) {
      return { outcome: "error_or_timeout", exitCode: null, outputExcerpt: String(res.error) };
    }
    let matched: boolean;
    try {
      matched = matchesExpectation(res.status, combined, input.repro.expect);
    } catch (err) {
      return { outcome: "error_or_timeout", exitCode: res.status, outputExcerpt: String(err) };
    }
    return {
      outcome: matched ? "reproduced" : "not_reproduced",
      exitCode: res.status,
      outputExcerpt: excerpt,
    };
  } finally {
    for (const p of createdPaths) {
      rmSync(p, { force: true });
    }
    rmSync(tempHome, { recursive: true, force: true });
  }
}

export function verifyFindingEmpirically(input: {
  readonly findingId: string;
  readonly repro: NonNullable<Verdict["findings"][number]["repro"]>;
  readonly headWorktreePath: string;
  readonly baseWorktreePath: string;
  readonly plan: SandboxPlan;
  readonly diffAddsCallToFaultyCode?: boolean;
  readonly allowedEnvKeys?: readonly string[];
}): EmpiricalReproCheck {
  const head1 = executeReproOnce({
    worktreePath: input.headWorktreePath,
    repro: input.repro,
    plan: input.plan,
    ...(input.allowedEnvKeys ? { allowedEnvKeys: input.allowedEnvKeys } : {}),
  });
  const head2 = executeReproOnce({
    worktreePath: input.headWorktreePath,
    repro: input.repro,
    plan: input.plan,
    ...(input.allowedEnvKeys ? { allowedEnvKeys: input.allowedEnvKeys } : {}),
  });
  const base = executeReproOnce({
    worktreePath: input.baseWorktreePath,
    repro: input.repro,
    plan: input.plan,
    ...(input.allowedEnvKeys ? { allowedEnvKeys: input.allowedEnvKeys } : {}),
  });

  return {
    findingId: input.findingId,
    headRun1: head1.outcome,
    headRun2: head2.outcome,
    baseRun: base.outcome,
    diffAddsCallToFaultyCode: input.diffAddsCallToFaultyCode ?? false,
  };
}
