# ADR-0004: Three-Layer Policy Configuration & Role-Level Cross-Family Selection

- **Status**: Accepted (`owlgate oracle plan` approved: `plan-8ed209a6`)
- **Date**: 2026-12-08
- **Author**: matrix7095
- **Source**: `plans/2026-12-07-settings-remote-policy-plan.md` (Package B)

## Context

In OwlGate v1.0–v1.1:
1. **Single repository layer**: `loadPolicy` (`src/adapters/fs/policy.ts`) only reads `<repo>/.owlgate/policy.yaml` or bundled `policy/default.yaml`, requires every repo file to be complete (`version`, `roles`, `rules`), and `owlgate init` copies the full default policy into every repo.
2. **Reviewer-only cross-family**: Cross-family enforcement (`review.reviewer_family`) only applied to Reviewer. `pickOracleModel` (`src/kernel/policy.ts`) ignored author and reviewer families.
3. **Candidate toggling & write safety**: Disabling a candidate required deleting it; policy writers (`config-cmd.ts`, `v1-panel-service.ts`) wrote directly without optimistic hash checks, backups, or atomic renames.

## Decision

### 1. Three-Layer Policy Resolution, Merge & Contracts

Priority (low to high):
1. **Built-in default (`default`)**: `<repo>/policy/default.yaml` **only** when `<repoRoot>/package.json` has `"name": "owlgate"`; otherwise always `resolvePackagedAsset("policy", "default.yaml")` (prevents unrelated user `policy/default.yaml` files from hijacking or fail-opening hooks).
2. **Global user overlay (`global`)**: `resolveGlobalPolicyPath(env?)` checks `OWLGATE_GLOBAL_POLICY_PATH` first, then Windows `%APPDATA%\owlgate\policy.yaml` (`%USERPROFILE%\AppData\Roaming\owlgate\policy.yaml`), or Unix `$XDG_CONFIG_HOME/owlgate/policy.yaml` (`$HOME/.config/owlgate/policy.yaml`). When an explicit `env` is passed, `os.homedir()` is never consulted.
3. **Repository overlay (`repo`)**: `<repo>/.owlgate/policy.yaml`.

| Field | Merge rule |
|---|---|
| `version` | Remains `1` |
| `enforce` | Scalar override by highest layer defining it |
| `review.*` (`arbitrate_after`, `max_rounds`, `rotate_after_rounds`, `rotate_after_tokens`, `timeout_minutes`) | Per-key scalar override |
| `cross_family.reviewer`, `cross_family.oracle` | Per-key override (with `review.reviewer_family` read alias per layer) |
| `roles.reviewer`, `roles.oracle` | Whole-list replacement (no concatenation) |
| `rules` | Whole-list replacement |

- **Overlay schema (`contracts/schemas/policy-overlay.schema.json`, `OwlGatePolicyOverlay`)**: Identical constraints to `policy.schema.json` (`additionalProperties: false`) with all top-level and `roles.*` fields optional. Uses distinct definition names (`Overlay*`) to avoid duplicate exported identifiers in `src/contracts/types.generated.ts`, enforced by a contract drift test asserting structural equivalence to `policy.schema.json` minus `required`.
- **Canonical normalization**: `loadPolicy` resolves `review.reviewer_family` into `cross_family.reviewer` per layer, emits canonical `cross_family: { reviewer, oracle }` on the effective policy, and drops `review.reviewer_family` from the effective object. `policy/default.yaml` keeps the v1.1.1-compatible `review.reviewer_family: prefer_cross` alias during rollout (normalized on load to `cross_family: { reviewer: prefer_cross, oracle: prefer_cross }`) so existing v1.1.1 hosts/hooks do not fail-open before upgrading to v1.2.0.
- **Minimal `owlgate init` & migration**: `owlgate init` writes a minimal `version: 1` overlay (with comments) so freshly initialized repos inherit global settings. `config show` and `doctor` report `redundantRepoKeys` (repo keys equal to lower layers) and suggest `owlgate config unset --scope repo <keys...>`.
- **`PolicyLoadResult` contract**:
  - `ok: true`: `source: "repo" | "global" | "default"` (highest existing layer), `path` (that layer's path), `policy`, `layers: { global?: string; repo?: string }`, `fieldSources: Record<string, "default" | "global" | "repo">` (dotted keys: `enforce`, `cross_family.{reviewer,oracle}`, `review.{arbitrate_after,max_rounds,rotate_after_rounds,rotate_after_tokens,timeout_minutes}`, `roles.{oracle,reviewer}`, `rules`), `warnings`, `globalRelaxations`.
  - `ok: false`: `source: "repo" | "global" | "default"`, `path`, `error`, `issues`. Fail-loud: never silently falls back on malformed existing files.
- **Test hermeticity**: `loadPolicy`/`resolvePolicyForHook` accept `LoadPolicyOptions` (`globalPolicyPath`, `ignoreGlobal`, `env`), and `vitest.config.ts` loads `tests/setup-hermetic-policy.ts` setting `OWLGATE_GLOBAL_POLICY_PATH` to a non-existent temp path.

### 2. Security Invariants & Hook Safety

- **Kernel L2 short-circuit (`INV-02`)**: `decide()` (`src/kernel/policy.ts`) short-circuits `input.risk === "L2"` to `{ action: "human" }` **before** evaluating `policy.rules`, preventing rule-order shadowing in any layer.
- **Global relaxation model (`INV-18`)**:
  - Global `rules` omitting `{ when: { risk: L2 }, then: { action: human } }` are rejected as a hard error at load and write time.
  - Global `enforce: false` is permitted by design as advisory mode (required by Package C's global toggle); when `fieldSources.enforce === "global"`, `enforce_disabled` notifications explicitly name the global policy path.
  - `detectPolicyRelaxation` (exported from `src/kernel/risk.ts`) covers `enforce`, `cross_family.reviewer` (with `review.reviewer_family` fallback), `cross_family.oracle`, and L2 rule removal.
  - `loadPolicy` flags true global relaxations (`enforce: false`, weakened `cross_family.*`, or added/broadened `skip` rules in global `rules`) in `globalRelaxations` and `warnings` (non-relaxing global rule customizations are surfaced in `config show`/`doctor` only to avoid hook alert fatigue).
  - `owlgate config set|unset|promote` checks `canInitiateGate` (`OWLGATE_ACTIVE=1` -> exit `2`, `RECURSIVE_GATE_BLOCKED`).
  - `docs/invariants.md` wording (`INV-14`, `INV-18`) stays unchanged per `CONTRIBUTING.md`; `tests/invariants/INV-02.test.ts` and `INV-18.test.ts` add coverage. Follow-up (out of scope): add `.owlgate/policy.yaml` path_glob to `policy/l2-rules.yaml`.
- **Hook fail-open protection (`resolvePolicyForHook`, `review-gate.ts`, `check-push-cmd.ts`)**: When `loadPolicy` fails with `source === "global"`, `resolvePolicyForHook` reloads with `{ ignoreGlobal: true }` (`default + repo`) so one broken global file never fail-opens every repo on the host, attaching `globalWarning`. `evaluateLocalReviewGate` attaches `notifyTitle`/`notifyBody` naming the global path whenever `globalWarning` or `globalRelaxations` is non-empty (including allow paths `policy_skip`, `head_reviewed`, `enforce_disabled`).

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

- **Mixed-version read/fail-open note**: Older CLIs/plugins (`<= 1.1.1`) reject `cross_family`, `RoleCandidate.enabled`, or minimal `version: 1` overlays because `policy.schema.json` uses `additionalProperties: false` and required top-level keys (hooks on older CLIs then fail-open via `passThrough: true`). Teams should upgrade CLI and plugin together; called out explicitly in the changeset.
- **Newer plugin -> older remote CLI (write)**: Because `args.ts` ignores unknown flags, Package C (`remote-host-service.ts`) must detect remote capability (`cliVersion >= 1.2.0` or `hashes`/`layers` in `config show`) before issuing `--scope`/`--expect-hash`/`unset`/`promote`, and widen `parsePolicyPayload`'s `source` union to `"repo" | "global" | "default"`.

## Consequences

- Non-breaking `minor` schema extension; zero new runtime dependencies; `src/kernel/` stays pure; no SQLite migration.
- Delivered in 3 stacked PRs (`<= 600` non-generated lines each per `CONTRIBUTING.md`): B1 (ADR, schemas, kernel), B2 (3-layer loader, hook safety, Oracle/policy/status CLI), B3 (shared writer, `config` CLI, minimal `init`, `v1-panel-service`, docs).
