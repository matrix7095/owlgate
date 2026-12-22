# Rules & Enforcers Table

Every project rule carries its fix layer (1 = Architecture, 2 = Types, 3 = Lint/CI Check, 4 = Tests, 5 = Documentation/Judgment) and its concrete machine enforcer.
`pnpm run check:rules` verifies every non-`无` enforcer exists, and rejects `无` outside Layer 5.

| ID | Layer | Rule | Enforcer |
|---|---|---|---|
| `R-01` | 1 | Layering dependencies only point downward (`apps -> adapters -> kernel -> ports -> contracts`) | `tests/arch/layering.test.ts, tools/arch-check.ts` |
| `R-02` | 1 | Pure kernel forbids `node:*`, `Date.now`, `new Date()`, `Math.random`, `process.env`; ports forbid `node:*` and external packages | `tests/arch/layering.test.ts, tools/arch-check.ts` |
| `R-03` | 2 | TypeScript strict nullability, indexed access, and exact optional properties | `tsconfig:strict, tsconfig:noUncheckedIndexedAccess, tsconfig:exactOptionalPropertyTypes` |
| `R-04` | 2 | Discriminated unions use exhaustive `assertNever` | `src/kernel/assert-never.ts, pnpm:typecheck` |
| `R-05` | 3 | Generated contracts in `src/contracts/` match `contracts/schemas/*.json` with zero runtime package imports | `tools/generate-contracts.ts, pnpm:contracts:check` |
| `R-06` | 3 | Every active (non-retired) invariant ID in `docs/invariants.md` maps 1:1 to `tests/invariants/INV-xx.test.ts` | `tools/check-invariants.ts, pnpm:check:invariants` |
| `R-07` | 3 | Runtime dependencies <= 3, exact version pinned, zero install scripts, all deps documented | `tools/check-deps.ts, pnpm:check:deps` |
| `R-08` | 3 | Inline exceptions require expiry date, GitHub approver, and obey monotonic ratchet | `tools/check-exceptions.ts, pnpm:check:exceptions` |
| `R-09` | 3 | Breaking JSON Schema changes require a `major` changeset | `tools/check-schema-compat.ts, pnpm:check:schema-compat` |
| `R-11` | 3 | ADR-triggering PRs include a `docs/adr/*.md` file and user-visible changes include a changeset | `tools/check-pr-governance.ts, pnpm:check:pr-governance` |
| `R-12` | 4 | Every L2 rule in `policy/l2-rules.yaml` has both positive and negative test fixtures | `tests/policy/l2/l2-rules.test.ts` |
| `R-13` | 4 | Every `ForgePort` adapter passes HTTP status conformance tests | `tests/conformance/forge-replay.test.ts` |
| `R-15` | 4 | Every new guard ships with a failing negative-sample test proving the guard catches violations | `tests/meta/guards-must-fail.test.ts` |
| `R-16` | 5 | Architectural trade-offs, port boundary changes, and threat-model judgments are documented in ADRs | `无` |
| `R-17` | 3 | GitHub workflows pin 40-hex action SHAs, reference existing package and tool scripts, and avoid `run:` event interpolation | `tools/check-workflows.ts, pnpm:check:workflows` |
| `R-18` | 3 | Orca plugin entrypoints (`orca-plugin.json` `main` and panels) have zero third-party `node_modules` imports and load cleanly in an isolated no-`node_modules` directory | `tools/check-plugin-deps.ts, pnpm:check:plugin-deps, tests/plugin/no-node-modules.test.ts` |
| `R-19` | 3 | Plugin i18n catalogs (`messages/*.json`) have exact key/placeholder parity and match committed zero-import generated modules in `src/apps/plugin/i18n/generated/` | `tools/compile-i18n.ts, pnpm:i18n:check` |
| `R-20` | 3 | `README.md`, `README.zh-CN.md`, and `orca-plugin.json` cover all `CLI_COMMANDS`, keep English README free of leaked CJK text, carry a valid showcase watermark, and reference valid PNG icon/cover assets. Both READMEs must embed localized review, host, delegation and model-routing images with nonempty alt text outside fenced examples. Referenced media and Skill samples must be tracked. Both install commands must match the package version. Check top-level commands in `ARCHITECTURE.md` and `docs/guide/getting-started.md` and tracked file references in the architecture guide | `tools/showcase-sync.ts, pnpm:docs:check, tests/unit/showcase-sync.test.ts` |
| `R-21` | 4 | Orca plugin panel views and all `panel.check.ts` scenarios must pass strict Orca 1.4.304 (catalog v4) declarative layout validation with zero refusals and zero warnings | `tests/plugin/helpers/orca-layout-validator.ts, tests/plugin/panel-layout-regression.test.ts` |
| `R-22` | 4 | Rendered Orca panel trees must pass design-system fitness invariants (non-text contrast pairings, status color semantics, English CJK purity, interpolation integrity, and non-duplicate header labels) | `tests/plugin/helpers/orca-layout-validator.ts, tests/plugin/panel-layout-regression.test.ts` |
| `R-23` | 4 | New reviewer tabs allow automatic release; a settled round (`PASS` or `BLOCK`) releases every dispatch of the case, and only a reviewer question keeps the tab. Open-terminal actions never resume an agent or select an ambiguous session. | `tests/unit/reviewer-flow.test.ts, tests/plugin/v1-panel.test.ts, tests/meta/guards-must-fail.test.ts` |
| `R-24` | 4 | Open owner questions require ASK_OWNER. NO_CHANGE cannot become approval during plan convergence or advisory downgrades. | `tests/meta/guards-must-fail.test.ts, tests/unit/oracle-ask-owner.test.ts` |
