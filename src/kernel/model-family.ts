const FAMILY_PREFIXES: readonly { readonly prefix: string; readonly family: string }[] = [
  { prefix: "claude-fable-", family: "claude" },
  { prefix: "claude-", family: "claude" },
  { prefix: "opus", family: "claude" },
  { prefix: "sonnet", family: "claude" },
  { prefix: "haiku", family: "claude" },
  { prefix: "fable", family: "claude" },
  { prefix: "gpt-", family: "openai" },
  { prefix: "o1-", family: "openai" },
  { prefix: "o3-", family: "openai" },
  { prefix: "o4-", family: "openai" },
  { prefix: "codex", family: "openai" },
  { prefix: "gemini-", family: "gemini" },
  { prefix: "deepseek-", family: "deepseek" },
].sort((a, b) => b.prefix.length - a.prefix.length);

const OPAQUE_ALIAS_PREFIXES: readonly string[] = ["group/"];

export function inferModelFamily(modelId: string): string {
  const lower = modelId.trim().toLowerCase();
  if (!lower || OPAQUE_ALIAS_PREFIXES.some((p) => lower.startsWith(p))) {
    return "unknown";
  }
  for (const entry of FAMILY_PREFIXES) {
    if (lower.startsWith(entry.prefix)) {
      return entry.family;
    }
  }
  const firstToken = lower.split(/[-/:_]/)[0];
  return firstToken && firstToken.length > 0 ? firstToken : "unknown";
}

export function isProvenCrossFamily(authorFamily: string | null, reviewerFamily: string): boolean {
  if (!authorFamily || authorFamily === "unknown") return false;
  if (!reviewerFamily || reviewerFamily === "unknown") return false;
  return reviewerFamily !== authorFamily;
}
