import { tmpdir } from "node:os";
import { join } from "node:path";

if (!process.env["OWLGATE_GLOBAL_POLICY_PATH"]) {
  process.env["OWLGATE_GLOBAL_POLICY_PATH"] = join(tmpdir(), "owlgate-test-no-global-policy.yaml");
}
