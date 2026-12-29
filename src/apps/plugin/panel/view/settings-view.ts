import { read } from "orca";
import { m } from "../../i18n/index.js";
import { normalizeWorktreePath } from "../../worktree-path.js";
import { type EditedPolicy, readEditedPolicy } from "../flow/draft.js";
import { worktreeName } from "../flow/worktree.js";
import type { DraftState } from "../policy/draft.js";
import { type PolicyDraftValidationResult, validateConfigDraft } from "../policy/validate.js";
import { activeWorktreeAtom, draftAtom, modelsAtom, type ModelsState, NO_QUOTAS, quotasAtom, type QuotasState } from "../state/atoms.js";
import { quotasCache } from "../state/caches.js";
import { curSettingsTab } from "../state/reads.js";
import { isGlobalSaving, isSaving } from "../state/pending-writes.js";
import type { HostView } from "./host-view.js";

/** What the policy settings show. */
export interface RepoEntry { readonly path: string; readonly name: string; readonly hasOverride?: boolean }
export interface SettingsView {
  readonly host: HostView; readonly edited: EditedPolicy; readonly draft: DraftState; readonly check: PolicyDraftValidationResult; readonly isSaving: boolean;
  readonly models: ModelsState; readonly quotas: QuotasState;
  /** The project in front in Orca. */ readonly workspaceRepo: RepoEntry | null; /** The project whose settings are open, or would open. */ readonly repo: RepoEntry | null;
}

function findRepos({ snap, hostId }: HostView, { scopeKey, isGlobal }: EditedPolicy): Pick<SettingsView, "workspaceRepo" | "repo"> {
  const repos = snap?.repos ?? [], active = read(activeWorktreeAtom), entryOf = ({ path, name, hasOverride }: RepoEntry): RepoEntry => ({ path, name, hasOverride: hasOverride === true });
  const find = (path: string | null | undefined): RepoEntry | null => {
    const key = normalizeWorktreePath(path), found = key ? repos.find((repo) => [repo.path, ...(repo.aliasPaths ?? [])].some((own) => normalizeWorktreePath(own) === key)) : undefined;
    return found ? entryOf(found) : null;
  };
  const workspaceRepo = (active?.hostId === hostId ? (find(active.path) ?? find(active.repoRoot)) : null) ?? find(snap?.repoRoot) ?? (repos[0] ? entryOf(repos[0]) : null);
  return { workspaceRepo, repo: isGlobal ? workspaceRepo : (find(scopeKey) ?? { path: scopeKey, name: worktreeName(scopeKey, null, snap) }) };
}
export function readSettingsView(host: HostView): SettingsView {
  const { hostId, locale } = host, edited = readEditedPolicy(), draft = read(draftAtom), quotas = read(quotasAtom), { agents = [], installedAgents = [], fetchedAt = null } = quotasCache.get(hostId) ?? {};
  return {
    host: edited.policy || curSettingsTab() !== "review" ? host : { ...host, isLocked: true }, edited, draft, check: validateConfigDraft(draft, edited.policy, locale), isSaving: isSaving(hostId, edited.scopeKey) || isGlobalSaving(hostId),
    models: read(modelsAtom), quotas: quotas.hostId === hostId ? quotas : { ...NO_QUOTAS, agents, installedAgents, fetchedAt }, ...findRepos(host, edited),
  };
}
/** The draft differs from the policy and is good, so it can be saved. */
/** Why the draft cannot be saved, for the save bar. A field that shows its own error is only pointed to, so the same words do not stand twice. */
export function whyNotSaved({ host: { locale }, check }: SettingsView): string | null {
  if (check.ok) return null;
  return Object.values(check.fieldErrors).includes(check.reason) ? m.settings_save_blocked_fields({}, { locale }) : check.reason;
}
export const canSaveDraft = ({ host, edited: { isDirty, policy }, check }: SettingsView): boolean => Boolean(isDirty && policy && check.ok && check.hasChanges && !host.isLocked);
/** Says where the values of a project come from. */
export const isOverridden = ({ edited: { isGlobal, policy } }: SettingsView, key: string): boolean => !isGlobal && policy?.fieldSources?.[key] === "repo";
