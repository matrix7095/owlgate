import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { canonicalizeRepoRelativePath } from "../../kernel/delegation.js";
import type { DecisionOptionInput } from "../../kernel/oracle-roles.js";
import type { RiskChangeType } from "../../kernel/risk.js";
import { refuse, type Refusal } from "../desk.js";

/** The question for `oracle decide`, as the author wrote it. The paths, commands and change types decide whether Oracle may answer, so a wrong entry is an error. */
export interface Question {
  readonly kind: "question"; readonly question: string; readonly context?: string; readonly options: readonly DecisionOptionInput[];
  readonly affectedPaths: readonly string[]; readonly commands: readonly string[]; readonly changeTypes: readonly RiskChangeType[];
}
const CHANGE_TYPES: readonly RiskChangeType[] = ["schema_change", "data_deletion", "external_send", "secret_file", "gate_relaxation", "regular"];
const TOO_FEW = refuse("INSUFFICIENT_OPTIONS", "Oracle L1 decide requires at least 2 distinct options with non-empty `id`.");
type Fields = Readonly<Record<string, unknown>>;
const isFields = (value: unknown): value is Fields => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function readQuestion(path: string): Question | Refusal {
  let parsed: unknown;
  try { parsed = parseYaml(readFileSync(path, "utf8")); }
  catch (err) { return refuse("INVALID_OPTIONS_FILE", `Failed to parse YAML options file: ${err instanceof Error ? err.message : String(err)}`); }
  if (!isFields(parsed)) return refuse("INVALID_OPTIONS_FILE", "Options file must be a YAML mapping.");
  const options = readOptions(parsed["options"]);
  if (options.length < 2) return TOO_FEW;
  try {
    const context = textOf(parsed["context"]);
    return {
      kind: "question", question: textOf(parsed["question"]) || "Select the best reversible option", ...(context ? { context } : {}), options,
      affectedPaths: readList(parsed, "affected_paths").map(toRepoPath), commands: readList(parsed, "commands"), changeTypes: readList(parsed, "change_types").map(toChangeType),
    };
  } catch (err) {
    if (err instanceof WrongEntry) return refuse("INVALID_OPTIONS_METADATA", err.message);
    throw err;
  }
}

/** Entries without an id, and later ones with the same id, are no options. */
function readOptions(raw: unknown): readonly DecisionOptionInput[] {
  const options = new Map<string, DecisionOptionInput>();
  for (const item of Array.isArray(raw) ? raw.filter(isFields) : []) {
    const id = textOf(item["id"]), { label, description } = item;
    if (id && !options.has(id)) options.set(id, { id, ...(typeof label === "string" ? { label } : {}), ...(typeof description === "string" ? { description } : {}) });
  }
  return [...options.values()];
}

class WrongEntry extends Error {}

function readList(fields: Fields, name: string): readonly string[] {
  const raw = fields[name];
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new WrongEntry(`Field \`${name}\` must be a YAML list of non-empty strings (got ${typeof raw}).`);
  return Array.from(raw as readonly unknown[], (item, i) => {
    if (!textOf(item)) throw new WrongEntry(`Field \`${name}[${i}]\` must be a non-empty string.`);
    return textOf(item);
  });
}

function toRepoPath(raw: string): string {
  const canonical = canonicalizeRepoRelativePath(raw);
  if (!canonical.ok) throw new WrongEntry(`Invalid \`affected_paths\` entry: ${canonical.reason}`);
  return canonical.path;
}

function toChangeType(raw: string): RiskChangeType {
  const known = CHANGE_TYPES.find((type) => type === raw);
  if (!known) throw new WrongEntry(`Invalid \`change_types\` entry "${raw}". Expected one of: ${CHANGE_TYPES.join(", ")}.`);
  return known;
}
