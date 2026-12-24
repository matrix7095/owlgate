import { existsSync } from "node:fs";
import { resolveV1StateDir } from "../adapters/sqlite/paths.js";
import { defaultV1DbPath, SqliteV1Store, type RecoveredInterruptedRound } from "../adapters/sqlite/store.js";
import { resolveOrcaCallerHandle } from "../kernel/orca-handle.js";
import type { OrcaPort } from "../ports/orca.js";
import type { PlanIdentity } from "./evidence/plan-approval.js";
import type { RepoContext } from "./repo.js";
import { resolveOrcaPort, type RuntimeContext } from "./runtime.js";
import { stopRecoveredInterruptedWorkers } from "./worker/release.js";

/** Where one command works: the checkout, its ledger and the Orca that starts workers. */
export interface Desk extends RepoContext, PlanIdentity {
  readonly ctx: RuntimeContext; readonly orca: OrcaPort; readonly ledger: Ledger;
  /** The Orca terminal that called. `namedAuthor` is the one the user gave with `--from`. */
  readonly from: string | undefined; readonly namedAuthor: string | undefined;
  /** False outside Orca, where no worker can be started. */
  readonly canDispatch: boolean; readonly isFakeOrca: boolean; readonly pollIntervalMs: number;
  readonly progress: (line: string) => void;
}

/** A use case that did not do what it was asked for. The command adds how to go on. */
export interface Refusal { readonly kind: "refused"; readonly code: string; readonly message: string; readonly exitCode: number; readonly caseId?: string }
export const refuse = (code: string, message: string, exitCode = 2, caseId?: string): Refusal => ({ kind: "refused", code, message, exitCode, ...(caseId ? { caseId } : {}) });

export const ORCA_TERMINAL_REQUIRED_MSG =
  "Must run inside an Orca terminal or chat session (ORCA_TERMINAL_HANDLE or ORCA_AGENT_SESSION_ID) or pass `--from <handle>`.";

/** Opens the ledger on first use, and stops the workers of rounds that an earlier process left behind. */
export class Ledger {
  #store: SqliteV1Store | null = null;
  #hasRecovered = false;
  readonly #orphans: RecoveredInterruptedRound[] = [];
  constructor(readonly path: string, readonly orca: OrcaPort, readonly isReadOnly = false) {}

  exists(): boolean { return this.path !== ":memory:" && existsSync(this.path); }
  open(): SqliteV1Store { return (this.#store ??= new SqliteV1Store(this.path, { readOnly: this.isReadOnly })); }
  /** Opens it for work. The first call ends the rounds whose process is gone. */
  openForWork(): SqliteV1Store {
    if (!this.#hasRecovered) this.recoverOrphans();
    this.#hasRecovered = true;
    return this.open();
  }
  recoverOrphans(): void { this.#orphans.push(...this.open().recoverInterruptedCases()); }
  isPaused(): boolean { return this.exists() && this.open().getSetting("paused") === "1"; }
  async stopOrphans(): Promise<void> {
    if (this.#orphans.length > 0) await stopRecoveredInterruptedWorkers(this.orca, this.#orphans.splice(0));
  }
  async close(): Promise<void> {
    await this.stopOrphans().catch(() => {});
    this.#store?.close();
  }
}

export interface DeskOptions { readonly namedAuthor?: string | undefined; readonly isReadOnly?: boolean; readonly progress: (line: string) => void }

export function openDesk(ctx: RuntimeContext, place: RepoContext, { namedAuthor, isReadOnly = false, progress }: DeskOptions): Desk {
  const { repoRoot, worktreePath, repo, branch } = place, { orca, isFake } = resolveOrcaPort(ctx, repoRoot), from = resolveOrcaCallerHandle(ctx.env ?? process.env, namedAuthor);
  return {
    repoRoot, worktreePath, repo, branch, ctx, orca, from, namedAuthor, progress, isFakeOrca: isFake, canDispatch: isFake || Boolean(from), pollIntervalMs: ctx.pollIntervalMs ?? 2_000,
    stateDir: resolveV1StateDir(ctx), ledger: new Ledger(ctx.v1DbPath ?? defaultV1DbPath(), orca, isReadOnly), ...(ctx.env ? { env: ctx.env } : {}),
  };
}
/** The environment as an option, for functions that fall back to the process environment without it. */
export const envOption = ({ env }: Pick<Desk, "env">): { readonly env?: NodeJS.ProcessEnv } => (env ? { env } : {});

/** The command that explains a case. Undefined for an id that is not safe to paste into a shell. */
export const whyCommand = (caseId: unknown): string | undefined => (typeof caseId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(caseId) ? `owlgate why ${caseId}` : undefined);
export function trackingLine(caseId: string): string {
  const command = whyCommand(caseId);
  return command ? `Inspect this case with ${command}` : "Inspect active cases with owlgate status --short";
}
