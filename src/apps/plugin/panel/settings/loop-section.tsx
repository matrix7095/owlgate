import { Box, Collapsible, Field, Input, Row, Stack } from "orca";
import { m } from "../../i18n/index.js";
import { patchDraft } from "../flow/draft.js";
import { formatTokensCompact } from "../format/values.js";
import { parsePositiveInt } from "../policy/validate.js";
import { Grow, Muted, SplitRow } from "../ui/layout.js";
import type { SettingsView } from "../view/settings-view.js";
import { SourceReset } from "./source-reset.js";

/** How long a review may go on before another model decides or the session starts again. */
interface Limit { readonly key: string; readonly field: "arbitrateAfter" | "maxRounds" | "rotateRounds" | "rotateTokens"; readonly label: typeof m.settings_loop_arb_label; readonly usual: string }
const ARBITRATE: Limit = { key: "review.arbitrate_after", field: "arbitrateAfter", label: m.settings_loop_arb_label, usual: "3" }, MAX: Limit = { key: "review.max_rounds", field: "maxRounds", label: m.settings_loop_max_label, usual: "6" };
const ROTATE_ROUNDS: Limit = { key: "review.rotate_after_rounds", field: "rotateRounds", label: m.settings_loop_rot_rounds_label, usual: "3" }, ROTATE_TOKENS: Limit = { key: "review.rotate_after_tokens", field: "rotateTokens", label: m.settings_loop_rot_tokens_label, usual: "400000" };
const ROWS = [[ARBITRATE, MAX], [ROTATE_ROUNDS, ROTATE_TOKENS]] as const, KEYS = ROWS.flat().map(({ key }) => key);
const SOURCES = new Map([["repo", m.settings_override_repo], ["global", m.settings_inherit_global], ["default", m.settings_inherit_default]]);

function LimitField({ view, limit: { key, field, label: labelOf, usual } }: { readonly view: SettingsView; readonly limit: Limit }) {
  const { host: { locale, isLocked }, edited: { isGlobal, policy }, draft, check: { fieldErrors } } = view, label = labelOf({}, { locale }), error = fieldErrors[key], source = isGlobal || !policy?.fieldSources ? undefined : SOURCES.get(policy.fieldSources[key] ?? "") ?? m.settings_inherit_global;
  return (
    <Box grow minWidth={0}>
      <Field label={label} {...(source ? { description: source({}, { locale }) } : {})} {...(error ? { error } : {})}>
        <Input label={label} labelHidden value={draft[field]} placeholder={usual} {...(error ? { invalid: true } : {})} disabled={isLocked} onChange={(value: string) => patchDraft({ [field]: value })} />
      </Field>
    </Box>
  );
}
export function LoopSection({ view }: { readonly view: SettingsView }) {
  const { host: { locale }, draft, check: { fieldErrors } } = view, lo = { locale }, valueOf = ({ field, usual }: Limit) => draft[field] || usual, arb = valueOf(ARBITRATE), max = valueOf(MAX), tokens = parsePositiveInt(draft.rotateTokens);
  return (
    <Collapsible title={m.settings_loop_title({}, lo)} description={m.settings_loop_summary({ arb, max }, lo)} defaultOpen={KEYS.some((key) => fieldErrors[key])}>
      <Stack gap="xs">
        <SplitRow>
          <Grow><Muted>{m.settings_loop_desc({ arb, max, rotRounds: valueOf(ROTATE_ROUNDS), rotTokens: tokens ? formatTokensCompact(tokens) : draft.rotateTokens }, lo)}</Muted></Grow>
          <SourceReset view={view} keys={KEYS} />
        </SplitRow>
        {ROWS.map((limits, index) => <Row key={index} gap="xs" align="start">{limits.map((limit) => <LimitField key={limit.key} view={view} limit={limit} />)}</Row>)}
      </Stack>
    </Collapsible>
  );
}
