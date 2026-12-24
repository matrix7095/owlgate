// The old path of the modules below. It goes away with its last importer in src/.
import { PLUGIN_VERSION } from "../plugin-version.js";

export { withCallTimeout } from "../hosts/wait.js";
export const getRuntimePluginVersion = (): string => PLUGIN_VERSION;
