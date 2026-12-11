import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, vi } from "vitest";

process.env["OWLGATE_GLOBAL_POLICY_PATH"] = join(tmpdir(), "owlgate-test-no-global-policy.yaml");

afterEach(() => {
  vi.useRealTimers();
});
