export const SUPPORTED_GATE_AGENTS = ["claude", "codex", "antigravity", "opencode"] as const;
export type SupportedGateAgent = (typeof SUPPORTED_GATE_AGENTS)[number];

const SUPPORTED_GATE_AGENT_SET: ReadonlySet<string> = new Set(SUPPORTED_GATE_AGENTS);

export function isSupportedGateAgent(agent: string): agent is SupportedGateAgent {
  return SUPPORTED_GATE_AGENT_SET.has(agent);
}

const FAMILY_PREFIXES: readonly { readonly prefix: string; readonly family: string }[] = [
  { prefix: "claude-fable-", family: "claude" },
  { prefix: "claude-", family: "claude" },
  { prefix: "anthropic", family: "claude" },
  { prefix: "opus", family: "claude" },
  { prefix: "sonnet", family: "claude" },
  { prefix: "haiku", family: "claude" },
  { prefix: "fable", family: "claude" },
  { prefix: "gpt-", family: "openai" },
  { prefix: "o1-", family: "openai" },
  { prefix: "o3-", family: "openai" },
  { prefix: "o4-", family: "openai" },
  { prefix: "codex", family: "openai" },
  { prefix: "openai", family: "openai" },
  { prefix: "gemini-", family: "gemini" },
  { prefix: "google", family: "gemini" },
  { prefix: "deepseek-", family: "deepseek" },
].sort((a, b) => b.prefix.length - a.prefix.length);

const OPAQUE_ROUTER_SEGMENTS: ReadonlySet<string> = new Set([
  "group",
  "auto",
  "default",
  "best",
  "router",
  "fallback",
  "free",
  "nitro",
  "floor",
]);

export function inferModelFamily(modelId: string): string {
  const withoutVariant = (modelId.trim().toLowerCase().split("#")[0] ?? "").trim();
  if (!withoutVariant) return "unknown";
  const segments = withoutVariant.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((s) => OPAQUE_ROUTER_SEGMENTS.has(s))) {
    return "unknown";
  }
  // Match ONLY the leaf model segment (and its dot-separated sub-tokens such as "us.anthropic.claude-...") so transport/provider prefixes like "openai-compatible/production" cannot fabricate a family for an opaque deployment.
  const leaf = segments[segments.length - 1]!;
  const subTokens = leaf.split(".").filter(Boolean);
  for (let j = subTokens.length - 1; j >= 0; j -= 1) {
    const tok = subTokens[j]!;
    for (const entry of FAMILY_PREFIXES) {
      if (tok.startsWith(entry.prefix)) {
        return entry.family;
      }
    }
  }
  for (const entry of FAMILY_PREFIXES) {
    if (leaf.startsWith(entry.prefix)) {
      return entry.family;
    }
  }
  // Multi-segment provider/router IDs whose leaf model did not match a known family cannot prove vendor independence.
  if (segments.length > 1) return "unknown";
  const firstToken = leaf.split(/[-:_]/)[0];
  return firstToken && firstToken.length > 0 && !OPAQUE_ROUTER_SEGMENTS.has(firstToken) ? firstToken : "unknown";
}

export function isProvenCrossFamily(authorFamily: string | null, reviewerFamily: string): boolean {
  if (!authorFamily || authorFamily === "unknown") return false;
  if (!reviewerFamily || reviewerFamily === "unknown") return false;
  return reviewerFamily !== authorFamily;
}
