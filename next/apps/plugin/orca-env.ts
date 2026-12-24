// The old path of the modules below. It goes away with its last importer in src/.
export { copyToSystemClipboard } from "../../adapters/clipboard.js";
export { fetchLatestReleaseTag } from "../../adapters/forge/latest-tag.js";
export { ensureLocalCliAutoInstalled, repairStaleManagedLocalCliShim, resolveLocalCliPath } from "../../adapters/fs/cli-shim.js";
export { environmentsConfigFingerprint, readOrcaEnvironmentsFile } from "../../adapters/orca-cli/environments.js";
export { inspectLocalOwlGatePluginAsync, updateLocalOwlGatePluginAsync } from "../../adapters/orca-cli/plugin.js";
export { DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG, resolveOrcaExecSpec, withHappyEyeballsEnv } from "../../adapters/orca-cli/program.js";
export { normRepoPathKey } from "../../kernel/path-key.js";
export { compareSemver, normalizeVersion } from "../../kernel/utils.js";
export { clearOrcaEnvCaches, clearSyncTerminals, closeSyncTerminalForEnv, enqueueEnvCommand, invalidatePairedEnvRepos } from "./hosts/connections.js";
export { discoverOrcaCliHostsAsync, mergeOrcaEnvironmentsIntoHosts, parseOrcaHostListJson } from "./hosts/discovery.js";
export { decodeEncodedCliJson, extractChunkedManifest, extractChunkSlice, extractMarkedCliJson, type RemoteChunkManifest } from "./hosts/frames.js";
export { installCliOnPairedEnv, resolveInstallChunkSize } from "./hosts/install.js";
export { jumpPairedEnvViaCli } from "./hosts/jump.js";
export { activateSyncTerminals } from "./hosts/lifetime.js";
export { formatModelCatalogWarning, listInstalledOrcaAgentsAsync, listModelsViaOrca, listWorktreeAgentsAsync, type OrcaModelListRaw, parseOrcaModelList } from "./hosts/models.js";
export { invalidateHostApiWorkspaceCache } from "./hosts/paired-host.js";
export { canOverlapPairedStatus, listPairedEnvProjectsViaHostApi, listPairedEnvReposWithMetaAsync, listPairedEnvWorktreesAsync } from "./hosts/project-lists.js";
export { enrichProjectsWithWorktrees } from "./hosts/project-worktrees.js";
export { collapseWorktreesToProjects, inferWorktreeProjectName, isNestedWorktreePath, normalizeProjectListToRepos, reconcileActiveRepoIntoProjects } from "./hosts/projects.js";
export { classifyRemoteCommandPriority, isReadOnlyRemoteArgs, runBatchConfigPathOnPairedEnv, runCliOnPairedEnv } from "./hosts/run-cli.js";
export {
  buildChunkCleanupCommand, buildChunkSliceCommand, buildPairedBatchConfigPathCommand, buildPairedEnvCommand, buildPairedEnvSendCommands, chunkBatchConfigPathPaths, parseBatchConfigPathResults,
  wrapWindowsHostApiCommand,
} from "./hosts/scripts/index.js";
export { buildCliInstallCommand, type BundledCliPayload, packBundledCliPayload } from "./hosts/scripts/install.js";
export { sweepOrphanSyncTerminals } from "./hosts/sweep.js";
export type {
  EnvCommandPriority, HostApiBridge, HostApiRemoteContext, ModelOptionView, OrcaCliHostEntry, PairedEnvWorktreeEntry, RemoteCliResult, RemoteExecDiag, RepoOptionView, RunOrcaJsonFn,
} from "./hosts/types.js";
export { computePollSleepMs } from "./hosts/wait.js";
export { resolvePairedEnvViaHostApi } from "./hosts/workspaces.js";
export { DEFAULT_RELEASE_TAG, PLUGIN_VERSION } from "./plugin-version.js";
