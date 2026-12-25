import { read, set } from "orca";
import { m, type SupportedLocale } from "../../i18n/index.js";
import { KNOWN_AGENTS } from "../../views/guidance.js";
import type { ModelOptionView } from "../../hosts/types.js";
import { patchDraft } from "../flow/draft.js";
import { agentLabel } from "../format/agents.js";
import { type CandidateDraft, DEFAULT_EFFORT, type Effort, type RoleKey } from "../policy/draft.js";
import { type AgentCatalogIssue, classifyAgentCatalogIssue, evaluateCandidateQuotaHint } from "../policy/quota.js";
import { CLOSED_PICKER, draftAtom, modelsAtom, type PickerState, pickerAtom } from "../state/atoms.js";
import type { SettingsView } from "../view/settings-view.js";

/** The models that a role may use, in the order in which they are tried. */
const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh"];
type ModelKind = "model" | "alias" | "group";
const KINDS: readonly ModelKind[] = ["model", "alias", "group"];
export const isSameModel = (a: Pick<CandidateDraft, "agent" | "model">, b: Pick<CandidateDraft, "agent" | "model">): boolean => a.agent === b.agent && a.model === b.model;

function kindOf({ model }: ModelOptionView): ModelKind {
  if (model.startsWith("group/") || model.includes("/group/")) return "group";
  return /[\d/-]/.test(model) ? "model" : "alias";
}
const sorted = (models: readonly ModelOptionView[]): readonly ModelOptionView[] => models.toSorted((a, b) => KINDS.indexOf(kindOf(a)) - KINDS.indexOf(kindOf(b)));
export const modelName = ({ label, model }: ModelOptionView): string => (label ?? model).replace(/\s*·\s*routing group$/i, "").replace(/^Group\s+/i, "").trim() || model;
export function kindBadge(option: ModelOptionView, locale: SupportedLocale): string | undefined {
  const kind = kindOf(option);
  return kind === "model" ? undefined : (kind === "alias" ? m.policy_kind_alias : m.policy_kind_group)({}, { locale });
}
/** A search looks in the models of all agents. */
export function findModels(models: readonly ModelOptionView[], agent: string, query: string): readonly ModelOptionView[] {
  const wanted = query.trim().toLowerCase(), textsOf = (option: ModelOptionView) => [option.agent, agentLabel(option.agent), option.model, option.family, modelName(option)];
  return sorted(models.filter((option) => (wanted ? textsOf(option).some((text) => text.toLowerCase().includes(wanted)) : option.agent === agent)));
}
const agentRank = (agent: string): number => (KNOWN_AGENTS as readonly string[]).indexOf(agent) >>> 0;
export const byAgent = (a: string, b: string): number => agentRank(a) - agentRank(b);
const agentsOf = (models: readonly ModelOptionView[]): readonly string[] => [...new Set(models.map(({ agent }) => agent))];
export function pickerAgents(models: readonly ModelOptionView[], list: readonly CandidateDraft[]): readonly string[] {
  const found = agentsOf(models);
  return [...new Set([...(found.length > 0 ? found : KNOWN_AGENTS), ...list.map(({ agent }) => agent)])].sort(byAgent);
}

export interface CandidateInfo {
  readonly option: ModelOptionView | undefined; readonly name: string; readonly efforts: readonly Effort[];
  /** The line below the name, and the part of it that needs attention. */ readonly meta: string; readonly warning: string | null;
}
const signInIssue = (issue: AgentCatalogIssue, locale: SupportedLocale): string | null =>
  issue === "stale_token" ? m.settings_cand_unavail_renewal({}, { locale }) : issue === "not_signed_in" ? m.settings_cand_unavail_signed_out({}, { locale }) : null;
/** Why the host cannot run the model. Null when it can, or when that is not known yet. */
function unavailable({ models: { models, hostId, fetchedAt, warnings, error }, host }: SettingsView, issue: AgentCatalogIssue): string | null {
  const lo = { locale: host.locale }, isLoaded = (hostId === host.hostId && fetchedAt !== null) || models.length > 0, isIncomplete = models.length === 0 && (error || warnings.length > 0);
  if (!isLoaded) return null;
  return signInIssue(issue, host.locale) ?? (issue !== "cli_missing" && (isIncomplete || issue === "catalog_unavailable") ? m.settings_cand_unavail_catalog({}, lo) : m.settings_cand_unavail_host({}, lo));
}
export const issueOf = ({ models, quotas }: SettingsView, agent: string): AgentCatalogIssue => classifyAgentCatalogIssue(agent, models.warnings, quotas.agents);
export function describeCandidate(view: SettingsView, candidate: CandidateDraft): CandidateInfo {
  const { host: { locale }, models: { models }, quotas, draft } = view, lo = { locale }, { agent, model, effort } = candidate, option = models.find((entry) => isSameModel(entry, candidate)), issue = issueOf(view, agent), missing = option ? null : unavailable(view, issue);
  const hint = missing ? undefined : evaluateCandidateQuotaHint(agent, model, option?.family, quotas.agents, draft.quota, Date.now(), locale).hint, isCached = option && issue === "catalog_unavailable";
  return {
    option, name: option ? modelName(option) : model || m.settings_cand_pick_model({}, lo), efforts: option?.efforts?.length ? EFFORTS.filter((value) => option.efforts!.includes(value) || value === effort) : EFFORTS,
    meta: [agentLabel(agent), effort, missing, isCached ? m.settings_cand_cached_catalog({}, lo) : null].filter(Boolean).join(" · "), warning: hint ?? (option ? signInIssue(issue, locale) : null),
  };
}

// Changes. They read the draft again, because the owner can press twice before the panel is drawn.
const listOf = (role: RoleKey): readonly CandidateDraft[] => read(draftAtom)[role];
const setList = (role: RoleKey, list: readonly CandidateDraft[]): void => patchDraft({ [role]: list });
export const patchCandidate = (role: RoleKey, index: number, patch: (candidate: CandidateDraft) => Partial<CandidateDraft>): void => setList(role, listOf(role).map((candidate, at) => (at === index ? { ...candidate, ...patch(candidate) } : candidate)));
export function chooseModel(role: RoleKey, index: number, { agent, model, efforts }: ModelOptionView): void {
  patchCandidate(role, index, ({ effort }) => ({ agent, model, effort: efforts?.length && !efforts.includes(effort) ? efforts.at(-1)! : effort }));
}

const openIndex = (role: RoleKey): number | null => {
  const { open } = read(pickerAtom);
  return open?.role === role ? open.index : null;
};
export const patchPicker = (patch: Partial<PickerState>): void => set(pickerAtom, { ...read(pickerAtom), ...patch });
export const closePicker = (): void => set(pickerAtom, CLOSED_PICKER);
export function togglePicker(role: RoleKey, index: number, agent: string): void {
  if (openIndex(role) === index) closePicker();
  else set(pickerAtom, { open: { role, index }, agent, query: "" });
}
/** The open picker goes with its candidate. */
export function moveCandidate(role: RoleKey, index: number, step: -1 | 1): void {
  const list = [...listOf(role)], next = index + step, open = openIndex(role), moved = list[index], other = list[next];
  if (!moved || !other) return;
  if (open === index || open === next) patchPicker({ open: { role, index: open === index ? next : index } });
  list[index] = other;
  list[next] = moved;
  setList(role, list);
}
export function removeCandidate(role: RoleKey, index: number): void {
  const open = openIndex(role);
  if (open === index) patchPicker({ open: null });
  else if (open !== null && open > index) patchPicker({ open: { role, index: open - 1 } });
  setList(role, listOf(role).filter((_, at) => at !== index));
}
/** A model that is not in the list yet, from another agent than the last one, so the list does not depend on one provider. */
export function addCandidate(role: RoleKey): void {
  const { models } = read(modelsAtom), found = agentsOf(models), pool = found.length > 0 ? found : ["claude", "codex"], list = listOf(role), first = pool.indexOf(list.at(-1)?.agent ?? "") + 1, agents = [...pool.slice(first), ...pool.slice(0, first)];
  const unused = agents.flatMap((agent) => findModels(models, agent, "").find((option) => !list.some((candidate) => isSameModel(option, candidate))) ?? [])[0], agent = unused?.agent ?? agents[0]!;
  setList(role, [...list, { agent, model: unused?.model ?? "", effort: DEFAULT_EFFORT[role] }]);
  set(pickerAtom, { open: { role, index: list.length }, agent, query: "" });
}
