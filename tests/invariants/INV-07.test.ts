import { describe, expect, it } from "vitest";
import { canInitiateGate } from "../../src/kernel/review-loop.js";

describe("INV-07: new gate initiation is blocked when OWLGATE_ACTIVE=1", () => {
  it("blocks initiation when OWLGATE_ACTIVE=1", () => {
    const res = canInitiateGate({ OWLGATE_ACTIVE: "1" });
    expect(res.allowed).toBe(false);
  });

  it("allows initiation when OWLGATE_ACTIVE is unset", () => {
    const res = canInitiateGate({});
    expect(res.allowed).toBe(true);
  });
});
