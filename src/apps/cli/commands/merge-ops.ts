import { createHash } from "node:crypto";
import { basename } from "node:path";
import { NodeHmacSigner } from "../../../adapters/crypto/hmac.js";
import { readRepoKeys } from "../../../adapters/crypto/keys.js";
import { createForgeAdapter, detectForge, resolveForgeToken } from "../../../adapters/forge/index.js";
import { defaultLedgerPath, loadRepoConfig } from "../../../adapters/fs/config.js";
import {
  parseRepoSlugFromUrl,
  readAttestationTag,
  resolveCurrentBranch,
  resolveDefaultBranch,
  resolveOriginUrl,
  resolveRepoRoot,
} from "../../../adapters/git/index.js";
import {
  inspectMainBranchDivergence,
  rebasePrWithForceLease,
  runCommandsOnMergedTree,
} from "../../../adapters/git/merge-exec.js";
import { SqliteLedger } from "../../../adapters/sqlite/ledger.js";
import { verifyAttestation } from "../../../kernel/attestation.js";
import { evaluateAutoMergeAllowed, isMergeConfirmedComplete } from "../../../kernel/defense.js";
import { planMergePreparation, selectStackMergePrefix } from "../../../kernel/merge.js";
import { boolFlag, errorOutput, okOutput, stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "./init-doctor.js";

export {
  handleInsights,
  handleKetchup,
  handlePauseResume,
  handlePresence,
  handleTrail,
} from "./ketchup.js";

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function handleMerge(args: ParsedArgs, ctx: CliRuntimeContext) {
  const prRef = stringFlag(args.flags, "pr");
  const stackRaw = stringFlag(args.flags, "stack");
  if (!prRef && !stackRaw) {
    return errorOutput("merge", "INVALID_ARGS", "Usage: owlgate merge --pr <ref> | --stack <pr1,pr2>", 1);
  }

  const repoRoot = resolveRepoRoot(stringFlag(args.flags, "repo-root") ?? ctx.cwd);
  const config = loadRepoConfig(repoRoot);
  const defaultBranch = config?.defaultBranch ?? resolveDefaultBranch(repoRoot);
  const originUrl = resolveOriginUrl(repoRoot);
  const repoSlug = parseRepoSlugFromUrl(originUrl, basename(repoRoot));
  const forgeInfo = await detectForge({
    ...(config ? { configuredType: config.forge.type } : {}),
    remoteUrl: originUrl,
  });
  const adapter = createForgeAdapter({
    type: forgeInfo.type,
    repoSlug,
    baseUrl: forgeInfo.baseUrl,
    apiBaseUrl: forgeInfo.apiBaseUrl,
    token: resolveForgeToken(originUrl),
  });

  const autoCheck = evaluateAutoMergeAllowed(
    config?.preset ?? "balanced-overnight",
    adapter.capabilities(),
  );
  if (!autoCheck.allowed) {
    return errorOutput("merge", "AUTO_MERGE_FORBIDDEN", autoCheck.reason, 1);
  }

  const signer = new NodeHmacSigner();
  const keys = readRepoKeys(repoSlug);

  if (stackRaw) {
    const refs = stackRaw.split(",").map((s) => s.trim()).filter(Boolean);
    const items = [];
    for (const ref of refs) {
      const pr = await adapter.getPullRequest(ref);
      const tag = pr ? readAttestationTag(repoRoot, pr.headSha) : null;
      const attested = Boolean(
        pr &&
          tag &&
          verifyAttestation(
            {
              tagName: tag.tagName,
              tagTargetSha: tag.tagTargetSha,
              expectedSha: pr.headSha,
              attestation: tag.attestation,
              keys,
            },
            signer,
          ).ok,
      );
      items.push({
        prRef: ref,
        headSha: pr?.headSha ?? "",
        hasValidAttestation: attested,
        ...(attested ? {} : { missingReason: pr ? "missing or invalid attestation tag" : "PR not found" }),
      });
    }
    const plan = selectStackMergePrefix(items);
    const mergedRefs: string[] = [];
    if (!boolFlag(args.flags, "dry-run")) {
      for (const item of plan.mergeable) {
        const sub = await adapter.mergePullRequest({
          prRef: item.prRef,
          expectedHeadSha: item.headSha,
          strategy: "squash",
        });
        if (!sub.submitted) break;
        const rb = await adapter.getPullRequest(item.prRef);
        if (rb && isMergeConfirmedComplete({ merged: rb.merged, targetBranch: rb.baseBranch, defaultBranch, queuedOnly: sub.queued })) {
          mergedRefs.push(item.prRef);
        } else {
          break;
        }
      }
    }
    return okOutput("merge", {
      mode: "stack",
      mergeablePrefix: plan.mergeable,
      mergedRefs,
      stoppedAt: plan.stoppedAt,
    });
  }

  const pr = await adapter.getPullRequest(prRef!);
  if (!pr) {
    return errorOutput("merge", "PR_NOT_FOUND", `Pull request "${prRef}" not found via ${adapter.kind}.`, 1);
  }
  const tag = readAttestationTag(repoRoot, pr.headSha);
  const hasValidAttestation = Boolean(
    tag &&
      verifyAttestation(
        {
          tagName: tag.tagName,
          tagTargetSha: tag.tagTargetSha,
          expectedSha: pr.headSha,
          attestation: tag.attestation,
          keys,
        },
        signer,
      ).ok,
  );

  const ledger = new SqliteLedger(ctx.ledgerPath ?? defaultLedgerPath());
  try {
    const rebaseKey = `merge:rebases:${prRef}`;
    const rebaseCount = Number.parseInt(ledger.getKv(rebaseKey) ?? "0", 10);
    const div = inspectMainBranchDivergence(repoRoot, defaultBranch, pr.headSha);

    const prep = planMergePreparation({
      hasValidAttestation,
      rebaseCount,
      hasMergeConflict: div.hasMergeConflict,
      prTouchedFiles: div.prTouchedFiles,
      mainTouchedFiles: div.mainTouchedFiles,
      lockfilesBothChanged: div.lockfilesBothChanged,
      mainChangedCallersOrDeps: div.mainChangedCallersOrDeps,
    });

    if (prep.action === "stop_unattested" || prep.action === "escalate_human") {
      if (prep.action === "escalate_human") {
        const mergeBranch =
          (tag ? ledger.getRun(tag.attestation.run_id)?.branch : undefined) ??
          (() => {
            try {
              return resolveCurrentBranch(repoRoot);
            } catch {
              return "";
            }
          })();
        ledger.appendEvent({
          run_id: `merge-${prRef}`,
          at: new Date().toISOString(),
          phase: "escalated",
          kind: "escalated",
          decision: "ESCALATE_HUMAN",
          reason: prep.reason,
          evidence_ref: `pr:${prRef}`,
          result: "rebase_limit_reached",
          rollback_plan: "",
          payload: {
            gate: "merge",
            repo: repoSlug,
            ...(mergeBranch ? { branch: mergeBranch } : {}),
            head_sha: pr.headSha,
            prRef,
            rebaseCount: rebaseCount + 1,
          },
        });
      }
      return errorOutput("merge", prep.action.toUpperCase(), prep.reason, 1);
    }

    if (prep.action === "rebase_and_rereview") {
      ledger.setKv(rebaseKey, String(rebaseCount + 1));
      const rb = rebasePrWithForceLease({
        repoRoot,
        branch: resolveCurrentBranch(repoRoot),
        targetRef: div.targetRef,
        expectedRemoteSha: pr.headSha,
      });
      if (!rb.ok) return errorOutput("merge", "REBASE_CONFLICT", rb.reason, 1);
      return errorOutput(
        "merge",
        "REBASED_REREVIEW_REQUIRED",
        `Rebased PR #${prRef} to ${rb.newHeadSha?.slice(0, 12)}; run \`owlgate submit\` to re-verify.`,
        2,
        "owlgate submit",
      );
    }

    if (prep.action === "frozen_install_on_merged" && config?.setup?.command) {
      const check = runCommandsOnMergedTree({
        repoRoot,
        targetRef: div.targetRef,
        headSha: pr.headSha,
        commands: [config.setup.command],
        ...(config.setup.keep ? { keepDirs: config.setup.keep } : {}),
      });
      if (!check.ok) return errorOutput("merge", "MERGED_FROZEN_INSTALL_FAILED", check.reason, 1);
    }

    if (prep.action === "preflight_on_merged" && config && config.preflight.commands.length > 0) {
      const check = runCommandsOnMergedTree({
        repoRoot,
        targetRef: div.targetRef,
        headSha: pr.headSha,
        commands: config.preflight.commands,
        ...(config.setup?.keep ? { keepDirs: config.setup.keep } : {}),
      });
      if (!check.ok) return errorOutput("merge", "MERGED_PREFLIGHT_FAILED", check.reason, 1);
    }

    const submit = await adapter.mergePullRequest({
      prRef: prRef!,
      expectedHeadSha: pr.headSha,
      strategy: "squash",
    });
    if (!submit.submitted) {
      return errorOutput("merge", "MERGE_REJECTED", "Conditional merge request was rejected by forge.", 1);
    }

    const pollTimeoutSec = Number.parseInt(stringFlag(args.flags, "poll-timeout-sec") ?? "7200", 10);
    const pollIntervalMs = Number.parseInt(stringFlag(args.flags, "poll-interval-ms") ?? "5000", 10);
    const deadline = Date.now() + pollTimeoutSec * 1000;
    let confirmed = false;

    while (true) {
      const readBack = await adapter.getPullRequest(prRef!);
      if (
        readBack &&
        isMergeConfirmedComplete({
          merged: readBack.merged,
          targetBranch: readBack.baseBranch,
          defaultBranch,
          queuedOnly: submit.queued && !readBack.merged,
        })
      ) {
        confirmed = true;
        break;
      }
      if (Date.now() >= deadline) break;
      await sleepMs(Math.min(pollIntervalMs, Math.max(0, deadline - Date.now())));
    }

    if (!confirmed) {
      return errorOutput(
        "merge",
        "MERGE_NOT_CONFIRMED",
        "Merge submitted, but read-back did not confirm merged into default branch before timeout.",
        1,
      );
    }

    const mergedAt = new Date().toISOString();
    const mergedBranch = tag ? ledger.getRun(tag.attestation.run_id)?.branch : undefined;
    ledger.setKv(`merge:${prRef}`, JSON.stringify({ headSha: pr.headSha, mergedAt }));
    ledger.appendEvent({
      run_id: `merge-${prRef}`,
      at: mergedAt,
      phase: "completed",
      kind: "settled",
      decision: "MERGED",
      reason: `PR #${prRef} confirmed merged into ${defaultBranch}`,
      evidence_ref: `pr:${prRef}`,
      result: "merged_confirmed",
      rollback_plan: `git revert -m 1 ${pr.headSha}`,
      payload: {
        prRef,
        repo: repoSlug,
        ...(mergedBranch ? { branch: mergedBranch } : {}),
        head_sha: pr.headSha,
        targetBranch: defaultBranch,
      },
    });

    const createdFollowUps: string[] = [];
    if (adapter.capabilities().issues && tag) {
      const runEvents = ledger.listEvents(tag.attestation.run_id);
      const downgraded = runEvents.flatMap((e) =>
        Array.isArray(e.payload["downgradedFollowUpIds"])
          ? (e.payload["downgradedFollowUpIds"] as string[])
          : [],
      );
      for (const fid of downgraded) {
        const dedupeKey = createHash("sha256").update(`${repoSlug}:${prRef}:${fid}`).digest("hex").slice(0, 16);
        if (ledger.getKv(`followup:${dedupeKey}`)) continue;
        const created = await adapter.createFollowUpIssue({
          title: `[owlgate] Follow-up ${fid} from PR #${prRef}`,
          body: `Pre-existing or waived finding ${fid} recorded during run ${tag.attestation.run_id}.`,
          dedupeKey,
        });
        if (created.created) {
          ledger.setKv(`followup:${dedupeKey}`, created.url ?? "created");
          if (created.url) createdFollowUps.push(created.url);
        }
      }
    }

    return okOutput("merge", {
      prRef,
      headSha: pr.headSha,
      mergedConfirmed: true,
      targetBranch: defaultBranch,
      createdFollowUps,
    });
  } finally {
    ledger.close();
  }
}
