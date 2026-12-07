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

export function inferModelFamily(modelId: string): string {
  const withoutVariant = (modelId.trim().toLowerCase().split("#")[0] ?? "").trim();
  if (!withoutVariant) return "unknown";
  const segments = withoutVariant.split("/").filter(Boolean);
  if (segments.length === 0 || segments.includes("group")) {
    return "unknown";
  }
  // Check leaf model segment first so proxy prefixes like "magpie/codex/gpt-6-astra" resolve to the underlying family.
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i]!;
    for (const entry of FAMILY_PREFIXES) {
      if (seg.startsWith(entry.prefix)) {
        return entry.family;
      }
    }
  }
  const leaf = segments[segments.length - 1]!;
  const firstToken = leaf.split(/[-:_]/)[0];
  return firstToken && firstToken.length > 0 ? firstToken : "unknown";
}

export function isProvenCrossFamily(authorFamily: string | null, reviewerFamily: string): boolean {
  if (!authorFamily || authorFamily === "unknown") return false;
  if (!reviewerFamily || reviewerFamily === "unknown") return false;
  return reviewerFamily !== authorFamily;
}
