import { loadPolicy } from "../../adapters/fs/policy.js";
import type { OwlGatePolicy } from "../../contracts/index.js";
import { formatPickNotes, formatUnavailableCandidatesNote } from "../../kernel/model-catalog.js";
import { pickOracleModel, resolveCrossFamilyConfig, type ModelPick } from "../../kernel/policy.js";
import { resolveAuthor } from "../author.js";
import { envOption, ORCA_TERMINAL_REQUIRED_MSG, refuse, type Desk, type Refusal } from "../desk.js";
import { discoverAvailableModels, resolveModelCatalogStateDir } from "../models.js";
import { PAUSED } from "../worker/run.js";

export interface OracleChoice { readonly kind: "chosen"; readonly policy: OwlGatePolicy; readonly pick: ModelPick }

/** The model that answers for Oracle. `authorFamily` is looked up when it is not given. */
export async function chooseOracle(desk: Desk, who: { readonly authorFamily?: string | null; readonly avoidFamily?: string | null; readonly wanted?: string } = {}): Promise<OracleChoice | Refusal> {
  const { ctx, orca, repoRoot, progress } = desk;
  if (desk.ledger.isPaused()) return refuse("PAUSED", PAUSED);
  const loaded = loadPolicy(repoRoot, envOption(desk));
  if (!loaded.ok) return refuse("POLICY_CONFIG_ERROR", loaded.error);
  if (!desk.canDispatch) return refuse("NO_ORCA_TERMINAL", ORCA_TERMINAL_REQUIRED_MSG);
  progress("Selecting Oracle model");
  const { policy } = loaded, [{ available, unavailableAgents }, { authorFamily }] = await Promise.all([
    discoverAvailableModels(orca, { stateDir: resolveModelCatalogStateDir(ctx), supportedOnly: !desk.isFakeOrca }),
    who.authorFamily === undefined ? resolveAuthor({ ...ctx, orca }, desk.namedAuthor) : { authorFamily: who.authorFamily },
  ]);
  const pick = pickOracleModel(policy, available, { authorFamily, avoidFamily: who.avoidFamily ?? null, unavailableAgents });
  if (!pick) {
    const note = formatUnavailableCandidatesNote(policy.roles.oracle, unavailableAgents, resolveCrossFamilyConfig(policy).oracle === "require_cross" ? authorFamily : null);
    return refuse("NO_AVAILABLE_MODEL", `No available model matches ${who.wanted ?? "`roles.oracle`"}.${note ? ` (${note})` : ""}`, 4);
  }
  if (pick.catalogNote) progress(pick.catalogNote);
  return { kind: "chosen", policy, pick };
}

/** Says that Oracle comes from the author's own model family although another was preferred. Empty when it does not. */
function familyNote({ policy, pick }: OracleChoice, describe: (family: "same" | "unknown") => string): string {
  if (resolveCrossFamilyConfig(policy).oracle !== "prefer_cross" || pick.crossFamily !== false) return "";
  return describe(pick.family === "unknown" ? "unknown" : "same");
}
const familyWord = (family: "same" | "unknown"): string => (family === "same" ? "same-family" : "unknown family");
export const familyTag = (choice: OracleChoice): string => familyNote(choice, (family) => ` [${familyWord(family)} ${choice.pick.model}]`);
export const familySentence = (choice: OracleChoice): string => familyNote(choice, (family) => ` (no cross-family model available; using ${familyWord(family)} ${choice.pick.model})`);
export const arbiterSentence = (choice: OracleChoice): string =>
  familyNote(choice, (family) => ` (${family === "same" ? "no cross-family model available" : "could not verify cross-family"}; using ${familyWord(family)} ${choice.pick.model})`);
export function pickNotes({ pick }: OracleChoice): string {
  const notes = formatPickNotes(pick);
  return notes ? ` (${notes})` : "";
}
