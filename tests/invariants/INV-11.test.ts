import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeProbedDefenseTier } from "../../src/kernel/defense.js";

describe("INV-11: doctor defense tier never exceeds actually probed capabilities", () => {
  it("only reports server when tagPush, requiredChecks, and ciRunner all succeeded", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (tagPushVerified, requiredChecksVerified, ciRunnerVerified, serverHooksVerified) => {
          const tier = computeProbedDefenseTier({
            tagPushVerified,
            requiredChecksVerified,
            ciRunnerVerified,
            serverHooksVerified,
          });
          if (tier === "server") {
            expect(tagPushVerified && requiredChecksVerified && ciRunnerVerified).toBe(true);
          }
          if (tier === "receive") {
            expect(tagPushVerified && serverHooksVerified).toBe(true);
          }
        },
      ),
    );
  });
});
