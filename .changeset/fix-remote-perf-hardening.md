---
"owlgate": patch
---

Harden remote paired-host performance paths and policy mutation error handling:
- Guard `computePolicyFileHash` against unreadable/directory policy paths (`EISDIR`/`EACCES`) so `owlgate status --all --include-policy` and `config show` never crash, and include file hashes when reporting invalid global policy overlays.
- Restrict permanent `hostApiSendTextUnsupported` marking in `orca-env.ts` to permanent method/permission errors (excluding transient `unavailable`/`invalid_params` errors and `null` responses), preventing permanent terminal-reuse degradation and unsafe write-command replay on transient runtime disconnects; also prevent `listModelsViaOrca` from falling through to CLI subprocesses after plugin deactivation.
- Ensure `finishConfigMutation` and `panel.tsx` never treat stale fallback snapshots (`dataStale: true`) as fresh post-mutation policy after saves or conflicts.
- Avoid duplicate `diagnostics.list` requests when switching hosts on the System tab with cached diagnostics, and refresh expired or cold-hydrated model catalogs when returning to the Review tab.
