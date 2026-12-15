---
"owlgate": patch
---

Fix remaining delegation script auto-refresh, paired remote expiry sync, and probe cache invalidation gaps (#231):

- **Script auto-refresh across schedule boundaries**: Schedule periodic 60s status bar ticks for `script_resting`, `script_online`, and script-configured delegation snapshots so idle local and paired hosts automatically refresh across schedule boundaries; add matching 61s panel keepalive on idle local hosts (deduplicated against recent worker pushes) for hosts without `statusBar.update`.
- **Paired remote expiry & script sync**: Trigger `schedulePairedBackgroundStatusRefresh` when a paired remote host's `delegated_lease` or `online_override` expires or when a configured remote script poll is due, while preserving zero-RPC in-memory `quiet_window` transitions when no script is configured.
- **Probe cache invalidation**: Stat the resolved script (`mtimeMs`, `size`, `mode`) before serving `probeCache` hits in `prepareProbe` so file creation, edits, deletion, and permission changes invalidate immediately; invoke `clearDelegationProbeCache()` on local delegation config mutations (`mutationTouchesDelegation`), forced local snapshot refreshes, and worker disposal; wire `bypassScriptCache` through `syncAndResolveDelegationSync` and `buildV1PanelSnapshot`.
