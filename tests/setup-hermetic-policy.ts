import { tmpdir } from "node:os";
import { join } from "node:path";

process.env["OWLGATE_GLOBAL_POLICY_PATH"] = join(tmpdir(), "owlgate-test-no-global-policy.yaml");
