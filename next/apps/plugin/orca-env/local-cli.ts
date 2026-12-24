import { runOrca } from "../../../adapters/orca-cli/async.js";

// The old path of the modules below. It goes away with its last importer in the tests.
export { ensureLocalCliAutoInstalled } from "../../../adapters/fs/cli-shim.js";
export { isExecTimeoutError } from "../../../adapters/orca-cli/failure.js";
export const execFileAsync = (file: string, args: readonly string[], { timeout }: { readonly encoding: "utf8"; readonly timeout: number }) => runOrca(file, args, timeout);
