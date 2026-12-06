export interface MergePrepInput {
  readonly hasValidAttestation: boolean;
  readonly rebaseCount: number;
  readonly hasMergeConflict: boolean;
  readonly prTouchedFiles: readonly string[];
  readonly mainTouchedFiles: readonly string[];
  readonly lockfilesBothChanged: boolean;
  readonly mainChangedCallersOrDeps: boolean;
}

export type MergePrepAction =
  | { readonly action: "stop_unattested"; readonly reason: string }
  | { readonly action: "escalate_human"; readonly reason: string }
  | { readonly action: "rebase_and_rereview"; readonly reason: string }
  | { readonly action: "frozen_install_on_merged"; readonly reason: string }
  | { readonly action: "preflight_on_merged"; readonly reason: string }
  | { readonly action: "merge_direct"; readonly reason: string };

export const MAX_MERGE_REBASES = 3;

export function planMergePreparation(input: MergePrepInput): MergePrepAction {
  if (!input.hasValidAttestation) {
    return {
      action: "stop_unattested",
      reason: "PR head lacks a valid signed attestation; run `owlgate submit` first.",
    };
  }

  const mainSet = new Set(input.mainTouchedFiles);
  const overlappingFiles = input.prTouchedFiles.filter((f) => mainSet.has(f));
  const needsRebase = input.hasMergeConflict || overlappingFiles.length > 0;

  if (needsRebase) {
    if (input.rebaseCount + 1 >= MAX_MERGE_REBASES) {
      return {
        action: "escalate_human",
        reason: `PR reached rebase #${input.rebaseCount + 1} (limit ${MAX_MERGE_REBASES}); concurrent changes contend for the same files.`,
      };
    }
    return {
      action: "rebase_and_rereview",
      reason: input.hasMergeConflict
        ? "Merge conflict with default branch; rebase with --force-with-lease and re-review."
        : `Overlapping files modified on default branch: ${overlappingFiles.join(", ")}`,
    };
  }

  if (input.lockfilesBothChanged) {
    return {
      action: "frozen_install_on_merged",
      reason: "Lockfiles changed on both default branch and PR; verify frozen install on merged tree.",
    };
  }

  if (input.mainChangedCallersOrDeps) {
    return {
      action: "preflight_on_merged",
      reason: "Default branch modified callers or dependency versions; run preflight on merged tree.",
    };
  }

  return {
    action: "merge_direct",
    reason: "Default branch changes are disjoint from PR; proceed directly to conditional merge.",
  };
}

export interface StackPrItem {
  readonly prRef: string;
  readonly headSha: string;
  readonly hasValidAttestation: boolean;
  readonly missingReason?: string;
}

export function selectStackMergePrefix(stackBottomToTop: readonly StackPrItem[]): {
  readonly mergeable: readonly StackPrItem[];
  readonly stoppedAt: StackPrItem | null;
} {
  const mergeable: StackPrItem[] = [];
  for (const item of stackBottomToTop) {
    if (!item.hasValidAttestation) {
      return { mergeable, stoppedAt: item };
    }
    mergeable.push(item);
  }
  return { mergeable, stoppedAt: null };
}
