---
"owlgate": minor
---

Add an opt-out default "Auto-update CLI" toggle in the Orca plugin System tab (`版本` card) with assisted plugin upgrade:

- Automatically update managed local CLI shims and paired remote server CLIs from the plugin's bundled payload when hosts are idle (default on, persisted in `orca.storage`, overridable via `OWLGATE_AUTO_UPDATE_CLI=0`), with strict no-downgrade protection, unmanaged-shim preservation, Singleflight deduplication, atomic local shim replacement, and per-`(host, version)` failure circuit breaking.
- Detect when the Desktop Orca plugin itself is behind the latest release (via throttled read-only tag checks or newer server CLI versions) and surface an explicit user-triggered "Update plugin" action using `orca plugin update <key> --json`, preserving Orca's approval boundary (`--approve` copyable command on exit code `3`) and guarding dev installs.
