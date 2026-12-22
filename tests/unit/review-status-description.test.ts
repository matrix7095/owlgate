import { describe, expect, it } from "vitest";
import { formatReviewStatusDescription } from "../../src/adapters/forge/status-port.js";

describe("commit status description", () => {
  it("shortens a long summary but keeps the same-family marker and the case ID", () => {
    const text = formatReviewStatusDescription("x".repeat(300), "rev-12345678", false);
    expect(text).toHaveLength(140);
    expect(text.endsWith("... [same-family] (rev-12345678)")).toBe(true);
    expect(formatReviewStatusDescription("x".repeat(300), "rev-12345678", true).endsWith("... (rev-12345678)")).toBe(true);
  });

  it("leaves a summary that fits unchanged", () => {
    expect(formatReviewStatusDescription("Looks good", "rev-12345678")).toBe("Looks good (rev-12345678)");
    const exact = "y".repeat(140 - " (rev-12345678)".length);
    expect(formatReviewStatusDescription(exact, "rev-12345678")).toBe(`${exact} (rev-12345678)`);
  });
});
