/** Where the plugin keeps its state between runs. Released versions read these names and formats, so they stay as they are. */
export const STORAGE = {
  activeHost: "activeHost", followWorkspace: "followWorkspace", locale: "locale:v1", diagLogs: "diagnosticLogs",
  snapshot: "snapshotCache:v1", snapshotIndex: "snapshotCache:index:v1", snapshotHostPrefix: "snapshotCache:v1:",
  model: "modelCache:v1", scopedPolicy: "scopedPolicyCache:v1", guidance: "guidanceCache:v1", wtIndex: "worktreeHostIndex:v1",
  cliAutoUpdate: "cliAutoUpdate:v1", latestReleaseCache: "latestReleaseCache:v1",
} as const;
export const MAX_PERSISTED_HOSTS = 12;
export const snapshotHostStorageKey = (hostId: string): string => `${STORAGE.snapshotHostPrefix}${hostId}`;
