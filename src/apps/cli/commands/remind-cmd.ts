import type { CliOutput } from "../../../contracts/index.js";
import { formatHookRemindOutput } from "../../../kernel/guidance-text.js";
import { type GuidanceClient, type GuidanceEvent } from "../../../kernel/guidance-types.js";
import { parseHookInput } from "../../../kernel/hook-input.js";
import { remind } from "../../../usecases/remind.js";
import { stringFlag, type ParsedArgs } from "../args.js";
import type { CliRuntimeContext } from "../context.js";
import { okOutput } from "../output.js";

const CLIENTS: Readonly<Record<string, GuidanceClient>> = { claude: "claude", codex: "codex", agy: "agy", antigravity: "agy", opencode: "opencode", pi: "pi" };
/** Only these two run a plugin of OwlGate that can stop asking. The other agents take a hook's output as it is, so they get an empty one. */
const CAN_MUTE: Readonly<Record<"suppressed" | "disabled", readonly GuidanceClient[]>> = { suppressed: ["pi"], disabled: ["opencode", "pi"] };

/** `owlgate remind`, which the hooks of the agents call. */
export function handleRemind({ flags }: ParsedArgs, ctx: CliRuntimeContext, nowMs = Date.now()): { readonly exitCode: number; readonly output: CliOutput; readonly plainText: string } {
  const named = stringFlag(flags, "client")?.trim().toLowerCase() ?? "", client = Object.hasOwn(CLIENTS, named) ? CLIENTS[named]! : "claude";
  const event: GuidanceEvent = stringFlag(flags, "event")?.trim().toLowerCase() === "turn_start" ? "turn_start" : "session_start";
  const reminder = remind({ client, event, input: parseHookInput(ctx.stdinText) }, ctx, nowMs);
  if (reminder.text !== null) return { ...okOutput("remind", { client, event, emitted: true, ...reminder.about }), plainText: formatHookRemindOutput(client, event, reminder.text) };
  const { reason, mute } = reminder;
  return { ...okOutput("remind", { client, event, emitted: false, reason }), plainText: `${JSON.stringify(mute && CAN_MUTE[mute].includes(client) ? { [mute]: true } : {})}\n` };
}
