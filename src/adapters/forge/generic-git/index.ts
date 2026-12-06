import type { ForgeCapabilities } from "../../../kernel/ports.js";
import {
  assertSupportedApiVersion,
  type ForgeAdapter,
  type PrStatusSnapshot,
} from "../../../kernel/seams.js";

export class GenericGitForgeAdapter implements ForgeAdapter {
  readonly apiVersion = 1;
  readonly kind = "generic-git" as const;

  constructor(private readonly serverHooksAvailable = false) {
    assertSupportedApiVersion("ForgeAdapter", this.kind, this.apiVersion);
  }

  capabilities(): ForgeCapabilities {
    return {
      requiredChecks: false,
      ciRunner: false,
      serverHooks: this.serverHooksAvailable,
      pullRequests: false,
      conditionalMerge: false,
      issues: false,
      mergeQueue: false,
      tagPush: true,
      rerunCheck: false,
    };
  }

  async getPullRequest(_prRef: string): Promise<PrStatusSnapshot | null> {
    return null;
  }

  async mergePullRequest(): Promise<{ readonly submitted: boolean; readonly queued: boolean }> {
    return { submitted: false, queued: false };
  }

  async createFollowUpIssue(): Promise<{ readonly created: boolean; readonly url: string | null }> {
    return { created: false, url: null };
  }

  async rerunCheck(): Promise<{ readonly triggered: boolean }> {
    return { triggered: false };
  }
}
