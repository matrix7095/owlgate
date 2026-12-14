export const SUPPORTED_GATE_AGENTS = ["claude", "codex", "antigravity", "opencode", "pi"] as const;
export type SupportedGateAgent = (typeof SUPPORTED_GATE_AGENTS)[number];
const SUPPORTED_GATE_AGENT_SET: ReadonlySet<string> = new Set(SUPPORTED_GATE_AGENTS);
export const isSupportedGateAgent = (agent: string): agent is SupportedGateAgent => SUPPORTED_GATE_AGENT_SET.has(agent);

const FAMILY_PREFIXES = [
  ["claude-fable-", "claude"], ["claude-", "claude"], ["anthropic", "claude"], ["opus", "claude"],
  ["sonnet", "claude"], ["haiku", "claude"], ["fable", "claude"], ["gpt-", "openai"], ["o1-", "openai"],
  ["o3-", "openai"], ["o4-", "openai"], ["codex", "openai"], ["openai", "openai"], ["gemini-", "gemini"],
  ["google", "gemini"], ["deepseek-", "deepseek"],
].sort((a, b) => b[0]!.length - a[0]!.length);

const OPAQUE_ROUTER_SEGMENTS: ReadonlySet<string> = new Set(["group", "auto", "default", "best", "router", "fallback", "free", "nitro", "floor"]);

export function inferModelFamily(modelId: string): string {
  const withoutVariant = (modelId.trim().toLowerCase().split("#")[0] ?? "").trim();
  if (!withoutVariant) return "unknown";
  const segments = withoutVariant.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((s) => OPAQUE_ROUTER_SEGMENTS.has(s))) return "unknown";
  const rawLeaf = segments[segments.length - 1]!;
  const leaf = rawLeaf.replace(/(?:\s*\([^)]*\))+\s*$/, "").trim().replace(/\s+/g, "-");
  if (!leaf || OPAQUE_ROUTER_SEGMENTS.has(leaf)) return "unknown";
  const subTokens = leaf.split(".").filter(Boolean);
  for (let j = subTokens.length - 1; j >= 0; j -= 1) {
    for (const [prefix, family] of FAMILY_PREFIXES) if (subTokens[j]!.startsWith(prefix!)) return family!;
  }
  for (const [prefix, family] of FAMILY_PREFIXES) if (leaf.startsWith(prefix!)) return family!;
  if (segments.length > 1) return "unknown";
  const firstToken = leaf.split(/[-:_]/)[0];
  return firstToken && !OPAQUE_ROUTER_SEGMENTS.has(firstToken) ? firstToken : "unknown";
}

export const isProvenCrossFamily = (authorFamily: string | null, reviewerFamily: string): boolean =>
  Boolean(authorFamily && authorFamily !== "unknown" && reviewerFamily && reviewerFamily !== "unknown" && reviewerFamily !== authorFamily);
