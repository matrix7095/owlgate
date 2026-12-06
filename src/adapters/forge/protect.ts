import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProbedDefenseCapabilities } from "../../kernel/defense.js";
import { resolvePackagedAsset } from "../fs/package-asset.js";
import { runGit } from "../git/index.js";
import type { DetectedForgeType } from "./detect.js";
import { defaultFetch, trimTrailingSlash, type FetchLike } from "./http.js";

export interface ProbeDefenseInput {
  readonly repoRoot: string;
  readonly repoSlug: string;
  readonly defaultBranch: string;
  readonly forgeType: DetectedForgeType;
  readonly apiBaseUrl: string | null;
  readonly token: string | null;
  readonly probeTagPush: boolean;
  readonly fetchFn?: FetchLike;
}

export async function probeDefenseCapabilities(
  input: ProbeDefenseInput,
): Promise<ProbedDefenseCapabilities> {
  const fetchFn = input.fetchFn ?? defaultFetch();

  let tagPushVerified = false;
  if (input.probeTagPush) {
    const probeTag = `owlgate/probe-${Date.now()}`;
    try {
      const headSha = runGit(input.repoRoot, ["rev-parse", "HEAD"]);
      runGit(input.repoRoot, ["tag", "-f", probeTag, headSha]);
      try {
        runGit(input.repoRoot, ["push", "--no-verify", "origin", `refs/tags/${probeTag}`]);
        tagPushVerified = true;
      } finally {
        try {
          runGit(input.repoRoot, ["push", "--no-verify", "origin", `:refs/tags/${probeTag}`]);
        } catch {
        }
        try {
          runGit(input.repoRoot, ["tag", "-d", probeTag]);
        } catch {
        }
      }
    } catch {
      tagPushVerified = false;
    }
  }

  let requiredChecksVerified = false;
  let ciRunnerVerified = false;

  if (input.forgeType === "github" && input.apiBaseUrl) {
    ciRunnerVerified = existsSync(join(input.repoRoot, ".github", "workflows", "owlgate-attest.yml"));
    if (input.token) {
      try {
        const res = await fetchFn(
          `${trimTrailingSlash(input.apiBaseUrl)}/repos/${input.repoSlug}/branches/${input.defaultBranch}/protection`,
          {
            method: "GET",
            headers: {
              Accept: "application/vnd.github+json",
              Authorization: `Bearer ${input.token}`,
            },
          },
        );
        if (res.ok) {
          const data = (await res.json()) as {
            required_status_checks?: { contexts?: string[]; checks?: Array<{ context?: string }> };
          };
          const contexts = [
            ...(data.required_status_checks?.contexts ?? []),
            ...(data.required_status_checks?.checks?.map((c) => c.context ?? "") ?? []),
          ];
          requiredChecksVerified = contexts.includes("owlgate/attest");
        }
      } catch {
        requiredChecksVerified = false;
      }
    }
  } else if (input.forgeType === "gitlab" && input.apiBaseUrl) {
    const glCiPath = join(input.repoRoot, ".gitlab-ci.yml");
    ciRunnerVerified = existsSync(glCiPath) && readFileSync(glCiPath, "utf8").includes("owlgate-attest");
    if (input.token) {
      try {
        const enc = encodeURIComponent(input.repoSlug);
        const res = await fetchFn(
          `${trimTrailingSlash(input.apiBaseUrl)}/projects/${enc}/protected_branches/${encodeURIComponent(input.defaultBranch)}`,
          {
            method: "GET",
            headers: { Accept: "application/json", "PRIVATE-TOKEN": input.token },
          },
        );
        requiredChecksVerified = res.ok;
      } catch {
        requiredChecksVerified = false;
      }
    }
  } else if (input.forgeType === "gitea" && input.apiBaseUrl) {
    ciRunnerVerified = existsSync(join(input.repoRoot, ".gitea", "workflows", "owlgate-attest.yml"));
    if (input.token) {
      try {
        const res = await fetchFn(
          `${trimTrailingSlash(input.apiBaseUrl)}/repos/${input.repoSlug}/branch_protections/${encodeURIComponent(input.defaultBranch)}`,
          {
            method: "GET",
            headers: { Accept: "application/json", Authorization: `token ${input.token}` },
          },
        );
        if (res.ok) {
          const data = (await res.json()) as { status_check_contexts?: string[] };
          requiredChecksVerified = Boolean(data.status_check_contexts?.includes("owlgate/attest"));
        }
      } catch {
        requiredChecksVerified = false;
      }
    }
  }

  let serverHooksVerified = false;
  const preReceivePath = join(input.repoRoot, "hooks", "pre-receive");
  if (existsSync(preReceivePath)) {
    serverHooksVerified = readFileSync(preReceivePath, "utf8").includes("owlgate attest verify-receive");
  }

  return {
    tagPushVerified,
    requiredChecksVerified,
    ciRunnerVerified,
    serverHooksVerified,
  };
}

function readTemplateOrFallback(relPath: string, fallback: string): string {
  const candidate = resolvePackagedAsset(relPath);
  return candidate ? readFileSync(candidate, "utf8") : fallback;
}

export interface ApplyForgeProtectResult {
  readonly applied: boolean;
  readonly workflowWritten: string | null;
  readonly secretUploaded: boolean;
  readonly branchProtectionUpdated: boolean;
  readonly rebaseMergeDisabled: boolean;
  readonly adminSteps: readonly string[];
}

export async function applyForgeProtection(input: {
  readonly repoRoot: string;
  readonly repoSlug: string;
  readonly defaultBranch: string;
  readonly forgeType: DetectedForgeType;
  readonly apiBaseUrl: string | null;
  readonly token: string | null;
  readonly repoSigningKey: string;
  readonly fetchFn?: FetchLike;
}): Promise<ApplyForgeProtectResult> {
  const fetchFn = input.fetchFn ?? defaultFetch();
  let workflowWritten: string | null = null;
  let secretUploaded = false;
  let branchProtectionUpdated = false;
  let rebaseMergeDisabled = false;
  const adminSteps: string[] = [];

  if (input.forgeType === "github") {
    const wfDir = join(input.repoRoot, ".github", "workflows");
    mkdirSync(wfDir, { recursive: true });
    const wfPath = join(wfDir, "owlgate-attest.yml");
    const tpl = readTemplateOrFallback(
      "templates/ci/github-actions.yml",
      "name: owlgate/attest\non:\n  pull_request_target:\n    types: [opened, synchronize, reopened]\n",
    );
    writeFileSync(wfPath, tpl, "utf8");
    workflowWritten = ".github/workflows/owlgate-attest.yml";

    // Upload OWLGATE_ATTEST_KEY via gh CLI when available (avoids libsodium dependency).
    const ghCheck = spawnSync("gh", ["auth", "status"], { stdio: "ignore" });
    if (ghCheck.status === 0) {
      try {
        execFileSync("gh", ["secret", "set", "OWLGATE_ATTEST_KEY", "--repo", input.repoSlug], {
          input: input.repoSigningKey,
          stdio: ["pipe", "ignore", "pipe"],
          timeout: 15_000,
        });
        secretUploaded = true;
      } catch {
        adminSteps.push(`Upload secret OWLGATE_ATTEST_KEY to ${input.repoSlug}.`);
      }
    } else {
      adminSteps.push(`Upload secret OWLGATE_ATTEST_KEY to ${input.repoSlug}.`);
    }

    if (input.token && input.apiBaseUrl) {
      const base = trimTrailingSlash(input.apiBaseUrl);
      const headers = {
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.token}`,
      };
      const repoPatch = await fetchFn(`${base}/repos/${input.repoSlug}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          allow_rebase_merge: false,
          allow_squash_merge: true,
          allow_merge_commit: true,
        }),
      });
      rebaseMergeDisabled = repoPatch.ok;
      if (!rebaseMergeDisabled) {
        adminSteps.push("Disable rebase merge in repository settings (keep squash & merge commit).");
      }

      const curProt = await fetchFn(
        `${base}/repos/${input.repoSlug}/branches/${input.defaultBranch}/protection`,
        { method: "GET", headers },
      );
      let existingContexts: string[] = [];
      if (curProt.ok) {
        const p = (await curProt.json()) as { required_status_checks?: { contexts?: string[] } };
        existingContexts = p.required_status_checks?.contexts ?? [];
      }
      const nextContexts = Array.from(new Set([...existingContexts, "owlgate/attest"]));
      const putChecks = await fetchFn(
        `${base}/repos/${input.repoSlug}/branches/${input.defaultBranch}/protection/required_status_checks`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({ strict: true, contexts: nextContexts }),
        },
      );
      branchProtectionUpdated = putChecks.ok;
      if (!branchProtectionUpdated) {
        adminSteps.push(
          `Add required status check "owlgate/attest" to branch protection on "${input.defaultBranch}".`,
        );
      }
    } else {
      adminSteps.push(
        `Set OWLGATE_FORGE_TOKEN (or use admin UI) to require "owlgate/attest" on "${input.defaultBranch}" and disable rebase merge.`,
      );
    }
  } else if (input.forgeType === "gitea") {
    const wfDir = join(input.repoRoot, ".gitea", "workflows");
    mkdirSync(wfDir, { recursive: true });
    const wfPath = join(wfDir, "owlgate-attest.yml");
    writeFileSync(wfPath, readTemplateOrFallback("templates/ci/gitea-actions.yml", ""), "utf8");
    workflowWritten = ".gitea/workflows/owlgate-attest.yml";
    adminSteps.push(
      `Upload OWLGATE_ATTEST_KEY secret and add "owlgate/attest" to branch protection on "${input.defaultBranch}".`,
    );
  } else if (input.forgeType === "gitlab") {
    adminSteps.push(
      `Include templates/ci/gitlab-ci.yml in .gitlab-ci.yml, add masked CI variable OWLGATE_ATTEST_KEY, and enable "Pipelines must succeed" on "${input.defaultBranch}".`,
    );
  } else {
    adminSteps.push(
      `Copy templates/hooks/pre-receive into the bare repository's hooks/pre-receive and set OWLGATE_ATTEST_KEY on the Git server.`,
    );
  }

  return {
    applied: Boolean(workflowWritten) && (secretUploaded || branchProtectionUpdated),
    workflowWritten,
    secretUploaded,
    branchProtectionUpdated,
    rebaseMergeDisabled,
    adminSteps,
  };
}
