import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodeFrame, encodeFrame } from "../../src/adapters/frame/codec.js";
import { inferModelFamily } from "../../src/extensions/model-providers/index.js";
import { assertNever } from "../../src/kernel/assert-never.js";
import { isProvenCrossFamily, isSupportedGateAgent } from "../../src/kernel/model-family.js";
import { selectReviewIntensity } from "../../src/kernel/review-intensity.js";
import { assertSupportedApiVersion } from "../../src/kernel/seams.js";

describe("Kernel unit & property tests", () => {
  it("selectReviewIntensity obeys P4/P5 priority and never skips or diff-reviews L2", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 40, maxLength: 40 }),
        fc.option(fc.string({ minLength: 40, maxLength: 40 }), { nil: null }),
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 0, max: 500 }),
        fc.boolean(),
        (curPatch, prevPatch, docsOnly, hitsL2, changedLines, hasNewNonTestFiles) => {
          const intensity = selectReviewIntensity({
            currentPatchId: curPatch,
            previousApprovedPatchId: prevPatch,
            docsOrCommentsOnly: docsOnly,
            hitsL2Rule: hitsL2,
            changedLines,
            hasNewNonTestFiles,
            diffReviewMaxLines: 50,
          });
          if (prevPatch !== null && curPatch === prevPatch) {
            expect(intensity).toBe("reuse");
          } else if (hitsL2) {
            expect(intensity).toBe("full_review");
          }
        },
      ),
    );
  });

  it("assertSupportedApiVersion rejects out-of-range seam versions", () => {
    expect(() => assertSupportedApiVersion("GateHandler", "test", 1)).not.toThrow();
    expect(() => assertSupportedApiVersion("GateHandler", "test", 2)).toThrow(/Unsupported GateHandler/);
    expect(() => assertSupportedApiVersion("ForgeAdapter", "test", 0)).toThrow(/Unsupported ForgeAdapter/);
  });

  it("inferModelFamily uses longest prefix match including Claude aliases", () => {
    expect(inferModelFamily("claude-fable-4")).toBe("claude");
    expect(inferModelFamily("claude-sonnet-4")).toBe("claude");
    expect(inferModelFamily("opus")).toBe("claude");
    expect(inferModelFamily("sonnet")).toBe("claude");
    expect(inferModelFamily("haiku")).toBe("claude");
    expect(inferModelFamily("gpt-6-luna")).toBe("openai");
    expect(inferModelFamily("gemini-2.5-pro")).toBe("gemini");
    expect(inferModelFamily("gemini-pro-orchestrator-neon")).toBe("gemini");
    expect(inferModelFamily("magpie/codex/gpt-6-astra")).toBe("openai");
    expect(inferModelFamily("magpie/codex/gpt-6-astra#high")).toBe("openai");
    expect(inferModelFamily("magpie/claude/claude-opus-5-5")).toBe("claude");
    expect(inferModelFamily("google/gemini-4-neon")).toBe("gemini");
    expect(inferModelFamily("magpie/group/oracle")).toBe("unknown");
    const bedrockId = "anthropic.claude-3-5-sonnet-20241022-v2:0";
    expect(inferModelFamily(`amazon-bedrock/${bedrockId}`)).toBe("claude");
    expect(inferModelFamily(`amazon-bedrock/us.${bedrockId}`)).toBe("claude");
    expect(isProvenCrossFamily(inferModelFamily(`amazon-bedrock/${bedrockId}`), inferModelFamily(`amazon-bedrock/us.${bedrockId}`))).toBe(false);
    // F8: opaque router aliases and transport prefixes must never count as proven cross-family reviewers.
    expect(inferModelFamily("openrouter/openrouter/auto")).toBe("unknown");
    expect(isProvenCrossFamily(inferModelFamily("openrouter/openai/gpt-4o"), inferModelFamily("openrouter/openrouter/auto"))).toBe(false);
    expect(inferModelFamily("openai-compatible/production")).toBe("unknown");
    expect(isProvenCrossFamily("claude", inferModelFamily("openai-compatible/production"))).toBe(false);
    expect(isSupportedGateAgent("claude")).toBe(true);
    expect(isSupportedGateAgent("codex")).toBe(true);
    expect(isSupportedGateAgent("antigravity")).toBe(true);
    expect(isSupportedGateAgent("opencode")).toBe(true);
    expect(isSupportedGateAgent("unknown-agent")).toBe(false);
  });

  it("assertNever throws when invoked with unexpected value", () => {
    expect(() => assertNever("unexpected" as never, "ctx")).toThrow(/ctx/);
  });

  it("frame codec round-trips arbitrary UTF-8 payloads through ANSI noise", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 1000 }), (payload) => {
        const framed = `\u001b[32mprompt>\u001b[0m\n${encodeFrame(payload)}\u001b[0mdone\n`;
        const decoded = decodeFrame(framed);
        expect(decoded.payload).toBe(payload);
      }),
    );
  });
});
