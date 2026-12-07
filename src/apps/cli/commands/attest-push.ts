import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { NodeHmacSigner } from "../../../adapters/crypto/hmac.js";
import { readRepoKeys } from "../../../adapters/crypto/keys.js";
import { defaultLedgerPath, loadRepoConfig } from "../../../adapters/fs/config.js";
import {
  computeCommitFirstParentPatchId,
  computePatchId,
  getMergeBase,
  isCleanMergeCommit,
  listLocalAttestationShas,
  parseRepoSlugFromUrl,
  resolvePrimaryRepoName,
  pushAttestationTag,
  readAttestationTag,
  resolveDefaultBranch,
  resolveOriginUrl,
  resolveRepoRoot,
  runGit,
  writeAttestationTag,
} from "../../../adapters/git/index.js";
import { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import {
  isMainBranchCommitAttested,
  issueAttestation,
  verifyAttestation,
} from "../../../kernel/attestation.js";
import { evaluatePreReceiveHook, type PreReceiveRefUpdate } from "../../../kernel/defense.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "./init-doctor.js";

const WATERMARK_REF = "refs/tags/owlgate/audit-watermark";
const ZERO_SHA = "0".repeat(40);

function collectValidAttestations(
  gitDirOrRepo: string,
  keys: readonly string[],
  signer: NodeHmacSigner,
): { readonly shas: Set<string>; readonly patchIds: Set<string>; readonly baseBySha: Map<string, string> } {
  const shas = new Set<string>();
  const patchIds = new Set<string>();
  const baseBySha = new Map<string, string>();
  for (const sha of listLocalAttestationShas(gitDirOrRepo)) {
    const tag = readAttestationTag(gitDirOrRepo, sha);
    if (!tag) continue;
    const ok = verifyAttestation(
      {
        tagName: tag.tagName,
        tagTargetSha: tag.tagTargetSha,
        expectedSha: sha,
        attestation: tag.attestation,
        keys,
      },
      signer,
    );
    if (ok.ok) {
      shas.add(sha);
      patchIds.add(tag.attestation.patch_id);
      baseBySha.set(sha, tag.attestation.base_sha);
    }
  }
  return { shas, patchIds, baseBySha };
}

type ValidAttestations = ReturnType<typeof collectValidAttestations>;

function buildProofInput(gitDir: string, sha: string, valid: ValidAttestations) {
  const parents = runGit(gitDir, ["rev-list", "--parents", "-n", "1", sha]).split(/\s+/).slice(1);
  return {
    commitSha: sha,
    parentShas: parents,
    firstParentPatchId: parents.length === 1 ? computeCommitFirstParentPatchId(gitDir, sha) : null,
    validAttestedShas: valid.shas,
    validAttestedPatchIds: valid.patchIds,
    mergeTreeClean: parents.length === 2 && isCleanMergeCommit(gitDir, sha, parents),
    secondParentRangeCovered: parents.length === 2 && reviewCoversRange(gitDir, valid, parents[1]!, parents[0]!),
  };
}

function isAncestor(gitDir: string, ancestor: string, descendant: string): boolean {
  try {
    runGit(gitDir, ["merge-base", "--is-ancestor", ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

function reviewCoversRange(gitDir: string, valid: ValidAttestations, tip: string, from: string): boolean {
  const base = valid.baseBySha.get(tip);
  return base !== undefined && isAncestor(gitDir, base, from);
}

function commitsToProve(gitDir: string, oldSha: string, newSha: string, valid: ValidAttestations): string[] {
  if (oldSha !== ZERO_SHA && reviewCoversRange(gitDir, valid, newSha, oldSha)) return [newSha];
  const range = oldSha === ZERO_SHA ? [newSha] : [newSha, `^${oldSha}`];
  const added = runGit(gitDir, ["rev-list", "--first-parent", ...range]).split("\n").filter(Boolean);
  return added.length > 0 ? added : [newSha];
}

export function handleVerifyPush(args: ParsedArgs, ctx: CliRuntimeContext) {
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const config = loadRepoConfig(repoRoot);
  const defaultBranch = config?.defaultBranch ?? resolveDefaultBranch(repoRoot);
  const protectedRef = `refs/heads/${defaultBranch}`;
  const remote = args.positionals[1] ?? "origin";
  const repoSlug = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
  const keys = readRepoKeys(repoSlug);
  const signer = new NodeHmacSigner();

  const lines = (ctx.stdinText ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const pushedTags: string[] = [];
  const warnings: string[] = [];

  for (const line of lines) {
    const [, localSha, remoteRef] = line.split(/\s+/);
    if (!localSha || !remoteRef || localSha === ZERO_SHA) continue;

    const tag = readAttestationTag(repoRoot, localSha);
    const verified =
      tag && keys.length > 0
        ? verifyAttestation(
            {
              tagName: tag.tagName,
              tagTargetSha: tag.tagTargetSha,
              expectedSha: localSha,
              attestation: tag.attestation,
              keys,
            },
            signer,
          ).ok
        : false;

    if (remoteRef === protectedRef) {
      if (!verified) {
        return errorOutput(
          "verify-push",
          "ATTESTATION_MISSING",
          `Push to protected branch "${defaultBranch}" blocked: commit ${localSha.slice(0, 12)} has no valid signed attestation.`,
          1,
          "owlgate submit",
          { headSha: localSha, protectedBranch: defaultBranch },
        );
      }
      if (tag && !boolFlag(args.flags, "no-push-tag")) {
        try {
          pushAttestationTag(repoRoot, remote, localSha);
          pushedTags.push(tag.tagName);
        } catch {
          warnings.push(`Could not auto-push attestation tag ${tag.tagName} to ${remote}.`);
        }
      }
    } else if (!verified) {
      warnings.push(
        `Feature branch ${remoteRef} has no attestation yet; run \`owlgate submit\` before merging.`,
      );
    }
  }

  return okOutput(
    "verify-push",
    { allowed: true, protectedBranch: defaultBranch, pushedTags },
    warnings,
  );
}

export function handleAttest(args: ParsedArgs, ctx: CliRuntimeContext) {
  const signer = new NodeHmacSigner();
  const isManual = boolFlag(args.flags, "manual");
  const sub = isManual ? "manual" : args.positionals[1];

  if (sub === "verify") {
    const gitDir = stringFlag(args.flags, "git-dir") ?? resolveRepoRoot(ctx.cwd);
    const sha = stringFlag(args.flags, "sha") ?? runGit(gitDir, ["rev-parse", "HEAD"]);
    const repoSlug =
      stringFlag(args.flags, "repo") ??
      parseRepoSlugFromUrl(resolveOriginUrl(gitDir), resolvePrimaryRepoName(gitDir));
    const keys = readRepoKeys(repoSlug);
    const tag = readAttestationTag(gitDir, sha);
    if (!tag) {
      return errorOutput(
        "attest",
        "ATTESTATION_NOT_FOUND",
        `Missing attestation tag for ${sha}.`,
        1,
        "owlgate submit",
      );
    }
    const res = verifyAttestation(
      {
        tagName: tag.tagName,
        tagTargetSha: tag.tagTargetSha,
        expectedSha: sha,
        attestation: tag.attestation,
        keys,
      },
      signer,
    );
    if (!res.ok) {
      return errorOutput("attest", "ATTESTATION_INVALID", res.reason, 1);
    }
    return okOutput("attest", { valid: true, sha, tagName: tag.tagName, attestation: tag.attestation });
  }

  if (sub === "verify-receive") {
    const gitDir = stringFlag(args.flags, "git-dir") ?? ctx.cwd;
    const defaultBranch = stringFlag(args.flags, "branch") ?? "main";
    const protectedRefs = new Set([`refs/heads/${defaultBranch}`]);
    const repoSlug = stringFlag(args.flags, "repo") ?? basename(gitDir);
    const keys = readRepoKeys(repoSlug);

    if (keys.length === 0) {
      const res = evaluatePreReceiveHook({
        protectedRefs,
        updates: [],
        internalError: "OWLGATE_ATTEST_KEY not configured on server",
      });
      return errorOutput("attest", "PRE_RECEIVE_ERROR", res.reason, 1, "owlgate doctor --server");
    }

    const valid = collectValidAttestations(gitDir, keys, signer);
    const lines = (ctx.stdinText ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const updates = lines.flatMap((line): PreReceiveRefUpdate[] => {
      const [oldSha = ZERO_SHA, newSha = ZERO_SHA, refName = ""] = line.split(/\s+/);
      if (newSha === ZERO_SHA) {
        return [{ refName, oldSha, newSha, proofInput: { commitSha: newSha, parentShas: [], firstParentPatchId: null, validAttestedShas: new Set<string>(), validAttestedPatchIds: new Set<string>() } }];
      }
      if (!protectedRefs.has(refName)) {
        return [{ refName, oldSha, newSha, proofInput: buildProofInput(gitDir, newSha, valid) }];
      }
      return commitsToProve(gitDir, oldSha, newSha, valid).map((sha) => ({
        refName,
        oldSha,
        newSha,
        proofInput: buildProofInput(gitDir, sha, valid),
      }));
    });

    const evalRes = evaluatePreReceiveHook({ protectedRefs, updates });
    if (!evalRes.allow) {
      return errorOutput("attest", "PRE_RECEIVE_REJECTED", evalRes.reason, 1);
    }
    return okOutput("attest", { allow: true, checkedUpdates: updates.length });
  }

  if (sub === "push") {
    const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
    const sha = stringFlag(args.flags, "sha") ?? runGit(repoRoot, ["rev-parse", "HEAD"]);
    const remote = stringFlag(args.flags, "remote") ?? "origin";
    pushAttestationTag(repoRoot, remote, sha);
    return okOutput("attest", { pushed: true, remote, sha });
  }

  if (sub === "manual") {
    const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
    const repoSlug = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
    const keys = readRepoKeys(repoSlug);
    const reason = stringFlag(args.flags, "reason") ?? "";
    if (args.flags.has("sha") && !stringFlag(args.flags, "sha")?.trim()) {
      return errorOutput("attest", "INVALID_SHA", "--sha needs a commit; omit the option to sign HEAD.", 1);
    }
    let headSha: string;
    try {
      headSha = runGit(repoRoot, ["rev-parse", "--verify", `${stringFlag(args.flags, "sha") ?? "HEAD"}^{commit}`]);
    } catch {
      return errorOutput("attest", "SHA_NOT_FOUND", `Commit ${stringFlag(args.flags, "sha")} not found; fetch it first.`, 1);
    }
    const treeSha = runGit(repoRoot, ["rev-parse", `${headSha}^{tree}`]);
    const owlgateActive = process.env["OWLGATE_ACTIVE"] === "1";
    const defaultBranch = resolveDefaultBranch(repoRoot);
    const baseSha = getMergeBase(repoRoot, defaultBranch, headSha);
    const patchId = computePatchId(repoRoot, baseSha, headSha);

    const issued = issueAttestation(
      {
        source: "manual",
        repo: repoSlug,
        head_sha: headSha,
        tree_sha: treeSha,
        patch_id: patchId,
        base_sha: baseSha,
        run_id: `manual-${randomUUID().slice(0, 8)}`,
        ledger_seq: 0,
        issued_at: new Date().toISOString(),
        manual_reason: reason,
        owlgateActive,
      },
      keys[0] ?? "",
      signer,
    );
    if (!issued.ok) {
      return errorOutput("attest", issued.code, issued.reason, 1);
    }
    writeAttestationTag(repoRoot, headSha, issued.attestation);
    const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
    ledger.appendEvent({
      run_id: issued.attestation.run_id,
      at: issued.attestation.issued_at,
      phase: "completed",
      kind: "attestation_issued",
      decision: "APPROVED",
      reason: `MANUAL: ${reason}`,
      evidence_ref: issued.tagName,
      result: "manual_attested",
      rollback_plan: `git revert ${headSha}`,
      payload: { repo: repoSlug, head_sha: headSha, patch_id: patchId, verdict: "APPROVED", manual: true },
    });
    ledger.close();
    return okOutput("attest", {
      manual: true,
      tagName: issued.tagName,
      attestation: issued.attestation,
    });
  }

  if (sub === "gc") {
    const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
    const days = Number.parseInt(stringFlag(args.flags, "older-than-days") ?? "90", 10);
    const cutoffMs = Date.now() - days * 86_400_000;
    const deleted: string[] = [];

    let watermarkSha: string | null = null;
    try {
      watermarkSha = runGit(repoRoot, ["rev-parse", "--verify", `${WATERMARK_REF}^{commit}`]);
    } catch {
      watermarkSha = null;
    }
    if (watermarkSha) {
      for (const sha of listLocalAttestationShas(repoRoot)) {
        const tag = readAttestationTag(repoRoot, sha);
        if (!tag) continue;
        const issuedMs = Date.parse(tag.attestation.issued_at);
        if (Number.isNaN(issuedMs) || issuedMs > cutoffMs) continue;
        try {
          runGit(repoRoot, ["merge-base", "--is-ancestor", sha, watermarkSha]);
          const shortTag = tag.tagName.replace(/^refs\/tags\//, "");
          runGit(repoRoot, ["tag", "-d", shortTag]);
          deleted.push(tag.tagName);
        } catch {
        }
      }
    }
    return okOutput("attest", { action: "gc", deletedCount: deleted.length, deleted });
  }

  return errorOutput(
    "attest",
    "INVALID_SUBCOMMAND",
    "Expected: owlgate attest <push|verify|verify-receive|gc> or --manual --reason <text>",
    1,
  );
}

export function handleAudit(args: ParsedArgs, ctx: CliRuntimeContext) {
  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const config = loadRepoConfig(repoRoot);
  const branch = stringFlag(args.flags, "branch") ?? config?.defaultBranch ?? resolveDefaultBranch(repoRoot);
  const repoSlug = parseRepoSlugFromUrl(resolveOriginUrl(repoRoot), resolvePrimaryRepoName(repoRoot));
  const keys = readRepoKeys(repoSlug);
  const signer = new NodeHmacSigner();
  const valid = collectValidAttestations(repoRoot, keys, signer);

  let range = branch;
  try {
    const wm = runGit(repoRoot, ["rev-parse", "--verify", `${WATERMARK_REF}^{commit}`]);
    range = `${wm}..${branch}`;
  } catch {
    range = branch;
  }

  const commits = runGit(repoRoot, ["rev-list", "--first-parent", range])
    .split("\n")
    .filter(Boolean);

  const unaudited: string[] = [];
  const attested: Array<{ sha: string; rule: string }> = [];

  for (const sha of commits) {
    const check = isMainBranchCommitAttested(buildProofInput(repoRoot, sha, valid));
    if (check.attested) {
      attested.push({ sha, rule: check.rule });
    } else {
      unaudited.push(sha);
    }
  }

  const headSha = commits[0];
  if (unaudited.length === 0 && headSha && boolFlag(args.flags, "advance-watermark")) {
    runGit(repoRoot, ["tag", "-f", "owlgate/audit-watermark", headSha]);
  }

  return okOutput("audit", {
    branch,
    checkedCount: commits.length,
    attestedCount: attested.length,
    unauditedCount: unaudited.length,
    unauditedCommits: unaudited,
    attested,
  });
}
