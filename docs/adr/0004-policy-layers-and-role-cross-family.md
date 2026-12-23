# ADR-0004: Three-Layer Policy Configuration & Role-Level Cross-Family Selection

- **Status**: Accepted (`owlgate oracle plan` approved: `plan-8ed209a6`)
- **Date**: 2026-12-08
- **Author**: matrix7095
- **Source**: `plans/2026-12-07-settings-remote-policy-plan.md` (Package B)

## Context

In v1.0–v1.1: (1) `loadPolicy` (`src/adapters/fs/policy.ts`) only read `<repo>/.owlgate/policy.yaml` or bundled `policy/default.yaml`, requiring full repo policies and copying the full default in `owlgate init`; (2) `review.reviewer_family` only governed Reviewer while `pickOracleModel` ignored author/reviewer families; (3) disabling a candidate required deleting it, and policy writers lacked hash checks, backups, and atomic renames.

## Decision

### 1. Three-Layer Policy Resolution, Merge & Contracts

Priority (low to high):
1. **Default (`default`)**: `<repo>/policy/default.yaml` only when `<repoRoot>/package.json` has `"name": "owlgate"`; otherwise always `resolvePackagedAsset("policy", "default.yaml")`.
2. **Global (`global`)**: `resolveGlobalPolicyPath(env?)` checks `OWLGATE_GLOBAL_POLICY_PATH`, then Windows `%APPDATA%\owlgate\policy.yaml` (`%USERPROFILE%\AppData\Roaming\owlgate\policy.yaml`), or Unix `$XDG_CONFIG_HOME/owlgate/policy.yaml` (`$HOME/.config/owlgate/policy.yaml`), never consulting `os.homedir()` when explicit `env` is passed.
3. **Repo (`repo`)**: `<repo>/.owlgate/policy.yaml`.
   - **Amendment (linked git worktrees, `owlgate oracle plan` approved: `plan-15e68607`)**: Working-tree callers (`loadPolicy` without `repoPolicyOverride`, `resolvePolicyForHook`, `evaluateLocalReviewGate`, `owlgate check-push`, `owlgate config path|show|set|unset|promote`, `owlgate status --include-policy`, `owlgate oracle`, Settings) resolve the repo layer via `resolveEffectiveRepoPolicyRoot(repoRoot)`: own `<worktree>/.owlgate/policy.yaml` always wins; otherwise if `resolvePrimaryRepoRoot(repoRoot)` confirms a valid existing main checkout (requiring a `commondir` file with `basename(commonDir) === ".git"` and an existing `<primary>/.git` directory), working-tree reads and repo-scoped writes (`config path|show|set|unset|promote`, `status`, Settings) target `<primary>/.owlgate/policy.yaml` (`layers.repo` reports the inherited primary path when present). When the primary checkout is missing, pruned, bare, or `--separate-git-dir`, callers fall back safely to `<repoRoot>/.owlgate/policy.yaml`. Exception: `owlgate init` in a linked worktree is a no-op with a warning when `<primary>/.owlgate/policy.yaml` already exists, and creates only `<repoRoot>/.owlgate/policy.yaml` (never writing into the primary checkout) when neither checkout has a policy. Commit-pinned ref callers (`resolvePolicyForRef` in `owlgate review` and `resolvePolicyAtRefAsync`) stay unchanged and read `<ref>:.owlgate/policy.yaml` only.

Merge rules: `version` stays `1`; `enforce` and `review.*` (`arbitrate_after`, `max_rounds`, `rotate_after_rounds`, `rotate_after_tokens`, `timeout_minutes`) and `cross_family.{reviewer,oracle}` override per key (with per-layer `review.reviewer_family` alias); `roles.{reviewer,oracle}` and `rules` replace whole lists.

- **Overlay schema (`contracts/schemas/policy-overlay.schema.json`, `OwlGatePolicyOverlay`)**: Identical constraints to `policy.schema.json` (`additionalProperties: false`) with all top-level and `roles.*` fields optional. Uses distinct definition names (`Overlay*`) to avoid duplicate exported identifiers in `src/contracts/types.generated.ts`, enforced by a contract drift test asserting structural equivalence to `policy.schema.json` minus `required`.
- **Canonical normalization**: `loadPolicy` resolves `review.reviewer_family` into `cross_family.reviewer` per layer, emits canonical `cross_family: { reviewer, oracle }` on the effective policy, and drops `review.reviewer_family` from the effective object. `policy/default.yaml` keeps the v1.1.1-compatible `review.reviewer_family: prefer_cross` alias during rollout (normalized on load to `cross_family: { reviewer: prefer_cross, oracle: prefer_cross }`) so existing v1.1.1 hosts/hooks do not fail-open before upgrading to v1.2.0.
- **Minimal `owlgate init` & migration**: `owlgate init` writes no policy file, so a new repo inherits global settings. It used to write a `version: 1` overlay that changed no setting and left the worktree dirty before the first review (amended 2026-12-23). Existing files stay valid. `config show` and `doctor` report `redundantRepoKeys` (repo keys equal to lower layers) and suggest `owlgate config unset --scope repo <keys...>`.
- **`PolicyLoadResult` contract**:
  - `ok: true`: `source: "repo" | "global" | "default"` (highest existing layer), `path` (that layer's path), `policy`, `layers: { global?: string; repo?: string }`, `fieldSources: Record<string, "default" | "global" | "repo">` (dotted keys: `enforce`, `cross_family.{reviewer,oracle}`, `review.{arbitrate_after,max_rounds,rotate_after_rounds,rotate_after_tokens,timeout_minutes}`, `roles.{oracle,reviewer}`, `rules`), `warnings`, `globalRelaxations`.
  - `ok: false`: `source: "repo" | "global" | "default"`, `path`, `error`, `issues`. Fail-loud: never silently falls back on malformed existing files.
- **Test hermeticity**: `loadPolicy`/`resolvePolicyForHook` accept `LoadPolicyOptions` (`globalPolicyPath`, `ignoreGlobal`, `env`), and `vitest.config.ts` loads `tests/setup-hermetic-policy.ts` setting `OWLGATE_GLOBAL_POLICY_PATH` to a non-existent temp path.

### 2. Security Invariants & Hook Safety

- **Kernel L2 short-circuit (`INV-02`)**: `decide()` (`src/kernel/policy.ts`) short-circuits `input.risk === "L2"` to `{ action: "human" }` **before** evaluating `policy.rules`, preventing rule-order shadowing in any layer.
- **Global relaxation model (`INV-18`)**: Global `rules` omitting `{ when: { risk: L2 }, then: { action: human } }` are rejected at load/write time. Global `enforce: false` is permitted as advisory mode (when `fieldSources.enforce === "global"`, `enforce_disabled` notifications name the global path). Exported `detectPolicyRelaxation` (`src/kernel/risk.ts`) checks `enforce`, `cross_family.{reviewer,oracle}` (with `review.reviewer_family` fallback), and L2 rule removal; `loadPolicy` flags true global relaxations (`enforce: false`, weakened `cross_family.*`, added/broadened `skip` rules) in `globalRelaxations` + `warnings`. `owlgate config set|unset|promote` checks `canInitiateGate` (`OWLGATE_ACTIVE=1` -> exit `2`, `RECURSIVE_GATE_BLOCKED`). `docs/invariants.md` wording (`INV-14`, `INV-18`) stays unchanged per `CONTRIBUTING.md`; `INV-02`/`INV-18` tests add coverage. Follow-up (out of scope): add `.owlgate/policy.yaml` path_glob to `policy/l2-rules.yaml`.
- **Hook fail-open protection (`resolvePolicyForHook`, `review-gate.ts`, `check-push-cmd.ts`)**: When `loadPolicy` fails with `source === "global"`, `resolvePolicyForHook` reloads with `{ ignoreGlobal: true }` (`default + repo`) so one broken global file never fail-opens every repo on the host, attaching `globalWarning`. `evaluateLocalReviewGate` composes all applicable notices (`globalWarning`, `globalRelaxations`, and `inheritedRepoRelaxations`) into `notifyTitle`/`notifyBody` naming every relevant file path across allow paths (`policy_skip`, `head_reviewed`, `enforce_disabled`, `clean_sync_carry_forward`). When a linked worktree inherits `layers.repo` from the primary checkout, `loadPolicy` always emits a warning naming the inherited path and runs `detectPolicyRelaxation` comparing an independent deep clone of the pre-repo merged policy against the post-repo policy; if relaxed (`enforce`, `cross_family`, or `skip` rules), `inheritedRepoRelaxations` is threaded through both `resolvePolicyForHook` branches (including the `ignoreGlobal` fallback).

### 3. Role-Level `cross_family` & `RoleCandidate.enabled`

- Top-level `cross_family: { reviewer, oracle }` (`prefer_cross | require_cross | any`), both defaulting to `prefer_cross`. Default Oracle behavior switches to cross-family preference (called out in changeset).
- `review.reviewer_family` remains a read alias for `cross_family.reviewer` (`cross_family.reviewer` wins + warning in `config show` if both set). CLI writes normalize to `cross_family.reviewer` and delete `review.reviewer_family`.
- `RoleCandidate.enabled?: boolean` (default `true`): `pickModel` skips `enabled: false`, including when pinned by `then.model` (returning `no_model` naming the disabled pin).
- **Options-based Oracle API**: `pickModel` supports `string | readonly string[] | null` family exclusions; `pickOracleModel(policy, available, options?)` and `decideArbitration(policy, available, reason, options?)` take `{ authorFamily?, avoidFamily?, overrideEffort? }` (eliminating positional string confusion).
- **Author/reviewer family sources (no SQLite schema change)**: Shared `resolveAuthor(ctx)` exported from `src/apps/cli/commands/review-helpers.ts` for `oracle plan|decide` and standalone `arbitrate`; in-loop arbitration passes `authorFamily` from `review-cmd.ts`; `avoidFamily` reads the latest review round's `family` from `owlgate.v1.sqlite`. Oracle outputs include `crossFamily` and mark `已用同家族` on same-family fallback.

### 4. Shared Safe Writer, CLI Surface & Plugin Write Path

Shared writer in `src/adapters/fs/policy-writer.ts` (`computePolicyFileHash`, `applyPolicyPatch`, `unsetPolicyKeys`, `promotePolicyKeys`):
- Reads only the target overlay layer (never seeds repo from merged `loaded.policy`), validates layer against `OwlGatePolicyOverlay` and merged result against `OwlGatePolicy`, preserves `RoleCandidate.enabled`, normalizes `review.reviewer_family` -> `cross_family.reviewer`.
- `--expect-hash <sha256 | absent>` compares raw file bytes SHA-256 (`"absent"` when file does not exist); mismatch fails with `POLICY_CONFLICT` without writing.
- Writes sibling `policy.yaml.bak` before overwriting (and for repo scope, excludes `.owlgate/policy.yaml.bak` via `<git-dir>/info/exclude` if not already ignored so `git status --porcelain` stays clean), then atomic sibling temp file + `renameSync` (with bounded retry on Windows `EPERM`/`EBUSY`).
- **Default scopes**: `config show` defaults to `effective`; `config set` defaults to `repo`; `config unset` requires `--scope repo|global`; `config promote` writes global layer first then removes keys from repo layer (supporting `--expect-hash` / `--expect-global-hash`), noting that promoting changes the global default for all other repos on the host.
- `policy test` adds an `oracle` selection result (with `crossFamily`); `status --include-policy` includes `fieldSources`, `layers`, `hashes`, `warnings`.
- `saveLocalPolicyPatch` in `src/apps/plugin/v1-panel-service.ts` delegates to `applyPolicyPatch`; `policyObjectToSummaryView` accepts `source: "repo" | "global" | "default"`.

### 5. Version Compatibility

- **Mixed-version read/fail-open note**: Older CLIs/plugins (`< 1.3.0`, including `1.1.x` and `1.2.0`) reject `cross_family`, `RoleCandidate.enabled`, or minimal `version: 1` overlays because `policy.schema.json` uses `additionalProperties: false` and required top-level keys (hooks on older CLIs then fail-open via `passThrough: true`). First supported version is `1.3.0`; teams should upgrade CLI and plugin together, called out explicitly in the changeset.
- **Newer plugin -> older remote CLI (write)**: Because `args.ts` ignores unknown flags, Package C (`remote-host-service.ts`) must detect remote capability (`cliVersion >= 1.3.0` or `hashes`/`layers` in `config show`) before issuing `--scope`/`--expect-hash`/`unset`/`promote`, and widen `parsePolicyPayload`'s `source` union to `"repo" | "global" | "default"`.

## Consequences

- Non-breaking `minor` schema extension; zero new runtime dependencies; `src/kernel/` stays pure; no SQLite migration.
- Delivered in stacked PRs (`<= 600` non-generated lines each per `CONTRIBUTING.md`): B1 (ADR-0004, `policy.schema.json`, kernel `cross_family`/`enabled`/L2 short-circuit, Oracle cross-family dispatch & panel `enabled` preservation), B2a (`policy-overlay.schema.json` + parity test, 3-layer loader, hook safety), B2b (`policy test`/`status`), B3a (shared writer), B3b (`config` CLI, minimal `init`, guide).
