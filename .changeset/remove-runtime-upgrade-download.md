---
"owlgate": patch
---

Remove runtime executable code downloads and execution from `owlgate upgrade` and paired-host CLI installation to comply with Orca plugin directory review (#98):

- `installRemoteCli` now always streams the reviewed CLI and asset files already bundled inside the installed plugin package (`installCliOnPairedEnv`) with SHA-256 verification, matching `README.md`.
- `owlgate upgrade` no longer downloads `.mjs`/`.sha256` bundles from GitHub Releases or runs `npm install -g`; it performs read-only version checks (`--check` / `--version`) and prints manual upgrade instructions (returning `UPGRADE_MANUAL_REQUIRED` when installation is requested and `UPGRADE_CHECK_FAILED` if latest tag lookup fails).
- Wrap compacted long lines in `src/apps/plugin/orca-env.ts` and `src/apps/plugin/panel.tsx` without changing emitted commands or UI behavior.
