# Dependencies Policy & Inventory

Runtime dependencies are strictly capped at `<= 3` pinned packages (bundled into single-file `dist/owlgate.mjs` by `esbuild`), with zero lifecycle install scripts (`preinstall`/`install`/`postinstall`). Enforced by `npm run check:deps`.

## Runtime Dependencies (3 / 3)

| Package | Pinned Version | Transitive Deps | Purpose | Reuse Evaluation |
|---|---|---|---|---|
| `canonicalize` | `5.1.0` | 0 | RFC 8785 JSON Canonicalization Scheme (JCS) for attestation HMAC signing (`4.3`) | Active official JCS implementation (`erdtman/canonicalize`); avoids hand-rolling IEEE-754/Unicode canonical sorting edge cases. |
| `picomatch` | `4.0.7` | 0 | POSIX path glob matching for `policy/l2-rules.yaml` (`3.2`) | Active zero-dep matcher (`micromatch/picomatch`); avoids brittle custom glob-to-regex conversion. |
| `yaml` | `2.9.1` | 0 | YAML 1.2 parser for `policy/l2-rules.yaml` and config files | Active zero-dep parser (`eemeli/yaml`). |

Node.js `>= 24.0.0` built-ins cover SQLite (`node:sqlite`), HMAC/SHA-256 (`node:crypto`), HTTP (`fetch`), process execution (`node:child_process`), and filesystem (`node:fs`).

## Development Dependencies

| Package | Pinned Version | Purpose |
|---|---|---|
| `@changesets/cli` | `3.1.0` | Changeset authoring, semantic versioning, and major-bump checks (`6.3`, `6.7`). |
| `@stryker-mutator/core` | `10.1.1` | Weekly mutation testing on `kernel/settle`, `kernel/classify`, and `kernel/attestation` (`6.2`). |
| `@stryker-mutator/vitest-runner` | `10.1.1` | Vitest adapter for Stryker mutation runs. |
| `@types/node` | `26.6.11` | TypeScript declarations for Node 24/26 built-ins including `node:sqlite`. |
| `ajv` | `8.20.0` | Build-time JSON Schema standalone validator compiler (`4.5`); bundled to zero runtime imports. |
| `esbuild` | `0.28.2` | Single-file CLI bundle (`dist/owlgate.mjs`) and standalone validator inlining (`4.5`). |
| `fast-check` | `4.11.0` | Property-based testing for pure kernel invariants (`6.2`). |
| `json-schema-to-typescript` | `16.0.0` | Generates `src/contracts/types.generated.ts` from `contracts/schemas/*.schema.json` (`4.1`). |
| `tsx` | `4.23.15` | Executes TypeScript build/verification scripts under `tools/`. |
| `typescript` | `6.0.3` | Strict type-checking (`tsc --noEmit`) and official Compiler AST API for `tools/arch-check.ts` and `tools/generate-contracts.ts` (chosen over `typescript@7` native preview because TS 6 exposes the stable JS Compiler AST API needed for expression-level kernel purity checks without duplicating tooling alongside `dependency-cruiser`). |
| `vitest` | `5.1.2` | Fast test runner for unit, architecture, invariant, conformance, contract, migration, policy, integration, and meta suites. |

### Why custom `tools/check-schema-compat.ts` instead of `json-schema-diff`?
Atlassian's `json-schema-diff@1.0.0` pulls legacy transitive dependencies (`json-schema-ref-parser@9`, `convict@6`, `verror`) and does not integrate with `.changeset/*.md` major-bump enforcement. Our focused recursive Draft-07 schema compatibility checker directly enforces Section 6.3 rules with negative-sample tests in `tests/meta/guards-must-fail.test.ts`.
