import { DEFAULT_RELEASE_TAG, PLUGIN_VERSION } from "./plugin-version.js";
import { setRuntimePluginVersion } from "./orca-env/state.js";

export { DEFAULT_RELEASE_TAG, PLUGIN_VERSION };
setRuntimePluginVersion(PLUGIN_VERSION);

export { decodeEncodedCliJson, extractChunkedManifest, extractChunkSlice, extractMarkedCliJson, type RemoteChunkManifest } from "./terminal-frames.js";
export { compareSemver, normalizeVersion } from "../../kernel/utils.js";
export { normRepoPathKey } from "./policy-utils.js";
export {
  DNS_RESULT_ORDER_FLAG, HAPPY_EYEBALLS_TIMEOUT_FLAG,
  type BundledCliPayload, type EnvCommandPriority, type HostApiBridge, type HostApiRemoteContext,
  type ModelOptionView, type OrcaCliHostEntry, type OrcaModelListRaw, type PairedEnvWorktreeEntry,
  type RemoteCliResult, type RemoteExecDiag, type RepoOptionView, type RunOrcaJsonFn,
} from "./orca-env/types.js";
export {
  activateSyncTerminals, classifyRemoteCommandPriority, clearOrcaEnvCaches, clearSyncTerminals,
  closeSyncTerminalForEnv, computePollSleepMs, enqueueEnvCommand, invalidateHostApiWorkspaceCache,
  invalidatePairedEnvRepos,
} from "./orca-env/state.js";
export {
  copyToSystemClipboard, ensureLocalCliAutoInstalled, fetchLatestReleaseTag, inspectLocalOwlGatePluginAsync,
  listInstalledOrcaAgentsAsync, repairStaleManagedLocalCliShim, resolveLocalCliPath, resolveOrcaExecSpec,
  updateLocalOwlGatePluginAsync, withHappyEyeballsEnv,
} from "./orca-env/local-cli.js";
export {
  discoverOrcaCliHostsAsync, environmentsConfigFingerprint, mergeOrcaEnvironmentsIntoHosts,
  parseOrcaHostListJson, readOrcaEnvironmentsFile,
} from "./orca-env/hosts.js";
export {
  collapseWorktreesToProjects, inferWorktreeProjectName, isNestedWorktreePath,
  normalizeProjectListToRepos, reconcileActiveRepoIntoProjects,
} from "./orca-env/projects.js";
export {
  canOverlapPairedStatus, enrichProjectsWithWorktrees, isReadOnlyRemoteArgs,
  listPairedEnvProjectsViaHostApi, listPairedEnvReposWithMetaAsync, listPairedEnvWorktreesAsync,
  listWorktreeAgentsAsync, resolvePairedEnvViaHostApi,
} from "./orca-env/worktrees.js";
export {
  buildChunkCleanupCommand, buildChunkSliceCommand, buildPairedBatchConfigPathCommand,
  buildPairedEnvCommand, buildPairedEnvSendCommands, chunkBatchConfigPathPaths,
  parseBatchConfigPathResults, wrapWindowsHostApiCommand,
} from "./orca-env/commands.js";
export { sweepOrphanSyncTerminals } from "./orca-env/terminal-helpers.js";
export { runBatchConfigPathOnPairedEnv, runCliOnPairedEnv } from "./orca-env/transport.js";
export { formatModelCatalogWarning, listModelsViaOrca, parseOrcaModelList } from "./orca-env/models.js";
export {
  buildCliInstallCommand, installCliOnPairedEnv, jumpPairedEnvViaCli, packBundledCliPayload,
  resolveInstallChunkSize,
} from "./orca-env/install-jump.js";
