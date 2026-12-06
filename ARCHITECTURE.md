# Architecture

`owlgate` enforces strict unidirectional layering verified by `tests/arch/layering.test.ts` (`tools/arch-check.ts`):

```text
apps/        CLI entrypoint (`bin/owlgate.mjs` -> `dist/owlgate.mjs`) + Orca plugin (`worker.ts`, `panel.tsx`, `verdict-editor.ts`)
   ↓
adapters/    All I/O (SQLite WAL, Git + Worktree Pool, Sandbox Repro, Forge HTTP APIs, Orca CLI/Host API, Agent CLI, Crypto/Keys, Frame Codec)
extensions/  Gates, Presets, Model Providers (depends ONLY on `kernel` + `contracts`)
   ↓
kernel/      100% pure domain logic (`settle`, `classify`, `attestation`, `defense`, `presence`, `prompts`, `merge`, `analytics`, `review-intensity`, `model-family`)
   ↓
contracts/   Generated TS types & zero-runtime-import standalone Ajv validators from `contracts/schemas/*.schema.json`
```

## Extension Seams (Section 4.2)

1. `GateHandler` (`src/kernel/seams.ts`) — `plan-review`, `decision`, `release-qa`, `arbitration`
2. `ModelProvider` (`src/kernel/seams.ts`) — `orca-catalog`, `external-command`
3. `ForgeAdapter` (`src/kernel/seams.ts`) — `github`, `gitlab`, `gitea`, `generic-git`

Every seam negotiates an integer `apiVersion` (`1..1`) and passes `tests/conformance/seams.test.ts`.

## Core Runtime Flows

1. **Empirical QA & Attestation (`submit` -> `verify-push` / `attest verify`)**:
   - Locks the 4-tuple worktree quad `(head_sha, tree_sha, status_hash, stash_hash)`.
   - Selects review intensity (`reuse` -> `skip_preflight_only` -> `diff_review` -> `full_review`).
   - Re-runs every P0/P1 `repro` twice on `head` and once on `base` inside the 2-slot worktree pool (`.owlgate/pool/{a,b}`) with `repro.files` path safety (`INV-22`) and sanitized environment (`INV-19`).
   - Settles under a single-winner SQLite lease (`INV-06`), writes an RFC 8785 HMAC-SHA256 signed annotated tag `refs/tags/owlgate/attest/<head_sha>`, and enforces server-side via `server` / `receive` / `detect`.
2. **Event-Sourced WAL Ledger (`~/.local/state/owlgate/ledger.v1.sqlite`)**:
   - `journal_mode=WAL`, `busy_timeout=5000`; append-only `events` table is the source of truth; `runs` is deterministically projected (`INV-10`).
   - Expand-contract migrations track `schema_version`, `min_reader`, and `min_writer` with automatic pre-migration backups (retaining last 3).
3. **Cross-Host Orca Plugin (`orca-plugin.json`)**:
   - `trusted-worker` never opens SQLite directly; local host calls CLI via `node:child_process`, remote hosts invoke `owlgate ... --json --frame` over Orca's Host API terminal channel (`@@OG-BEGIN` / 64-char base64 / SHA-256 / `@@OG-END`), requiring zero SSH configuration.
   - `agent.tool.before` hook (`onError: "pass"`) provides early client-side denial for `--no-verify`, default-branch force push, and `core.hooksPath` tampering.
