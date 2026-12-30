# Dependencies Policy & Inventory

Runtime dependencies are strictly capped at `<= 3` pinned packages, with zero lifecycle install scripts (`preinstall`/`install`/`postinstall`). Enforced by `pnpm run check:deps`. Libraries that `esbuild` inlines into the single-file `dist/owlgate.mjs`, `bin/owlgate.bundle.mjs`, and `bin/owlgate-worker.bundle.mjs` are build inputs, so they are pinned as development dependencies and `npm install owlgate` downloads nothing extra.

## Runtime Dependencies (0 / 3)

None. Everything the CLI and the Orca worker load at runtime is either a Node.js built-in or inlined into the bundles.

## Bundled Libraries (development dependencies, inlined at build time)

| Package | Pinned Version | Transitive Deps | Purpose | Reuse Evaluation |
|---|---|---|---|---|
| `picomatch` | `4.0.7` | 0 | POSIX path glob matching for `policy/l2-rules.yaml` and `.owlgate/policy.yaml` rules | Active zero-dep matcher (`micromatch/picomatch`); avoids brittle custom glob-to-regex conversion. |
| `yaml` | `2.9.1` | 0 | YAML 1.2 parser/serializer for `policy/default.yaml`, `.owlgate/policy.yaml`, `policy/l2-rules.yaml`, `lefthook.yml` merges, and Oracle options files | Active zero-dep parser (`eemeli/yaml`). |

Node.js `>= 24.0.0` built-ins cover SQLite (`node:sqlite`), SHA-256 (`node:crypto`), HTTP (`fetch`), process execution (`node:child_process`), and filesystem (`node:fs`).

## Development Dependencies

| Package | Pinned Version | Purpose |
|---|---|---|
| `@changesets/cli` | `3.1.0` | Changeset authoring, semantic versioning, and major-bump checks. |
| `@changesets/parse` | `1.1.0` | Read major release declarations for R-09 with the same parser as the Changesets CLI. |
| `@stryker-mutator/core` | `10.1.1` | Mutation testing on `kernel/policy`, `kernel/risk`, and `kernel/review-loop`. |
| `@stryker-mutator/vitest-runner` | `10.1.1` | Vitest adapter for Stryker mutation runs. |
| `@types/node` | `26.6.11` | TypeScript declarations for Node 24/26 built-ins including `node:sqlite`. |
| `ajv` | `8.20.0` | Build-time JSON Schema standalone validator compiler; bundled to zero runtime imports. |
| `esbuild` | `0.28.2` | Single-file CLI/worker bundles (`dist/owlgate.mjs`, `bin/owlgate.bundle.mjs`, `bin/owlgate-worker.bundle.mjs`) and standalone validator inlining. |
| `fast-check` | `4.11.0` | Property-based testing for pure kernel invariants. |
| `json-schema-to-typescript` | `16.0.0` | Generates `src/contracts/types.generated.ts` from `contracts/schemas/*.schema.json`. |
| `marked` | `18.4.1` | Render trusted repository Markdown to static English documentation at build time. |
| `tsx` | `4.23.15` | Executes TypeScript build/verification scripts under `tools/`. |
| `typescript` | `6.0.3` | Strict type-checking (`tsc --noEmit`) and official Compiler AST API for `tools/arch-check.ts` and `tools/generate-contracts.ts`. |
| `vitest` | `5.1.2` | Fast test runner for unit, architecture, invariant, conformance, contract, policy, plugin, and meta suites. |

### Why custom `tools/check-schema-compat.ts` instead of `json-schema-diff`?
Atlassian's `json-schema-diff@1.0.0` pulls legacy transitive dependencies (`json-schema-ref-parser@9`, `convict@6`, `verror`) and does not integrate with `.changeset/*.md` major-bump enforcement. Our focused recursive Draft-07 schema compatibility checker directly enforces schema compatibility rules with negative-sample tests in `tests/meta/guards-must-fail.test.ts`.
