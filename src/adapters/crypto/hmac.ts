import { createHmac, timingSafeEqual } from "node:crypto";
import canonicalizeModule from "canonicalize";
import type { HmacSigner } from "../../kernel/ports.js";

const canonicalizeFn =
  (canonicalizeModule as unknown as { default?: (input: unknown) => string | undefined })
    .default ?? (canonicalizeModule as unknown as (input: unknown) => string | undefined);

export class NodeHmacSigner implements HmacSigner {
  canonicalize(value: unknown): string {
    const out = canonicalizeFn(value);
    if (out === undefined) {
      throw new Error("RFC 8785 canonicalization returned undefined.");
    }
    return out;
  }

  hmacSha256Hex(key: string, payload: string): string {
    return createHmac("sha256", key).update(payload, "utf8").digest("hex");
  }

  constantTimeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a, "utf8");
    const bufB = Buffer.from(b, "utf8");
    if (bufA.length !== bufB.length) {
      return false;
    }
    return timingSafeEqual(bufA, bufB);
  }
}
