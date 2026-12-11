import { buildGuidanceRemindRuntimeSource } from "./guidance-remind-runtime.js";

export const OWLGATE_PI_EXTENSION_FILENAME = "owlgate-guidance.js";
export const OWLGATE_PI_EXTENSION_MARKER = "// owlgate-guidance-pi-extension";

const BUILT_EXTENSION_SOURCE = `// owlgate-guidance-pi-extension:v1
// Managed by OwlGate (\`owlgate guidance\`). Do not edit by hand.
${buildGuidanceRemindRuntimeSource({ client: "pi", withServeMode: false, withSuppressed: true })}

const PRIMER_SECTION_KEY = "owlgate_guidance_primer", TURN_SECTION_KEY = "owlgate_guidance_turn";

function resolveSessionCwd(ctx) {
  const fromCtx = typeof ctx?.cwd === "string" && ctx.cwd.trim() ? ctx.cwd.trim() : "";
  if (fromCtx) return fromCtx;
  try {
    const fromSm = typeof ctx?.sessionManager?.getCwd === "function" ? ctx.sessionManager.getCwd() : "";
    if (typeof fromSm === "string" && fromSm.trim()) return fromSm.trim();
  } catch {}
  return "";
}

function resolveSessionId(ctx, cwd) {
  try {
    const sid = typeof ctx?.sessionManager?.getSessionId === "function" ? ctx.sessionManager.getSessionId() : "";
    if (typeof sid === "string" && sid.trim()) return sid.trim();
  } catch {}
  return cwd || "default";
}

function clearSections(event) {
  const sections = event?.systemPromptOptions?.sections;
  if (sections && typeof sections === "object" && !Array.isArray(sections)) {
    delete sections[PRIMER_SECTION_KEY];
    delete sections[TURN_SECTION_KEY];
  }
}

export default function owlgateGuidanceExtension(pi) {
  if (!pi || typeof pi.on !== "function") return;
  const primed = new Set(), compacted = new Set(), activePrimer = new Map();
  const forget = (sid) => { primed.delete(sid); compacted.delete(sid); activePrimer.delete(sid); };

  pi.on("session_compact", (_event, ctx) => {
    const sid = resolveSessionId(ctx, resolveSessionCwd(ctx));
    boundedAdd(compacted, sid);
  });

  pi.on("session_shutdown", (_event, ctx) => {
    forget(resolveSessionId(ctx, resolveSessionCwd(ctx)));
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (process.env.OWLGATE_ACTIVE === "1") { clearSections(event); return; }
    if (typeof event?.messageType === "string" && event.messageType !== "user") return;
    const cwd = resolveSessionCwd(ctx);
    if (!cwd) return;
    const sessionId = resolveSessionId(ctx, cwd);
    const promptText = typeof event?.prompt === "string" ? event.prompt : "";
    const wasCompacted = compacted.has(sessionId);

    let primerRes = { ok: true, text: null, disabled: false, suppressed: false };
    if (!primed.has(sessionId) || wasCompacted) {
      primerRes = await runRemind("session_start", { cwd, session_id: sessionId, source: wasCompacted ? "compact" : "startup", prompt: promptText });
      if (primerRes.disabled) { forget(sessionId); clearSections(event); return; }
      if (primerRes.suppressed) { clearSections(event); return; }
      if (primerRes.ok) {
        boundedAdd(primed, sessionId);
        compacted.delete(sessionId);
        if (primerRes.text) boundedSet(activePrimer, sessionId, primerRes.text);
        else activePrimer.delete(sessionId);
      }
    }

    const turnRes = await runRemind("turn_start", { cwd, session_id: sessionId, prompt: promptText });
    if (turnRes.disabled) { forget(sessionId); clearSections(event); return; }
    if (turnRes.suppressed) { clearSections(event); return; }

    const sections = event?.systemPromptOptions?.sections;
    if (sections && typeof sections === "object" && !Array.isArray(sections)) {
      const primerText = activePrimer.get(sessionId);
      if (primerText) sections[PRIMER_SECTION_KEY] = primerText;
      else delete sections[PRIMER_SECTION_KEY];
      if (turnRes.text) sections[TURN_SECTION_KEY] = turnRes.text;
      else delete sections[TURN_SECTION_KEY];
      return;
    }

    const combined = [primerRes.text, turnRes.text].filter(Boolean).join("\\n\\n");
    if (!combined) return;
    const basePrompt = typeof event?.systemPrompt === "string" ? event.systemPrompt : "";
    return { systemPrompt: basePrompt ? basePrompt + "\\n\\n" + combined : combined };
  });
}
`;

export const buildPiGuidanceExtensionSource = (): string => BUILT_EXTENSION_SOURCE;
export function inspectPiExtensionSource(raw: string): { readonly installed: boolean; readonly owned: boolean } {
  const normalized = raw.replace(/\r\n/g, "\n"), owned = normalized.includes(OWLGATE_PI_EXTENSION_MARKER);
  return { owned, installed: owned && normalized === BUILT_EXTENSION_SOURCE };
}
