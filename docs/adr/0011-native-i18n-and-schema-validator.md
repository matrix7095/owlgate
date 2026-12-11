# ADR-0011: Native Zero-Import i18n Compiler and Schema-Driven Contract Validator

- **Status**: Accepted
- **Date**: 2026-12-11
- **Amends**: [ADR-0009](./0009-compile-time-i18n-and-english-cli.md) (replaces `@inlang/paraglide-js` build-time compiler with a native zero-import compiler in `tools/compile-i18n.ts`), [ADR-0001](./0001-architecture-and-decisions.md) (replaces Ajv unrolled standalone validator codegen with a schema-driven zero-import Draft-07 engine while retaining Ajv `strict: true` verification at generation time)

## Context

Two build-time code generators dominated repository size and bundle weight:
1. `@inlang/paraglide-js` emitted 14 files totaling 31,001 lines (1.55 MB) — including unused SSR/URL/cookie middleware and verbose per-key wrappers — for 730 static `{param}` message strings in `en` and `zh-CN`.
2. `ajv/dist/standalone` unrolled 5 small JSON Schemas (786 lines / 24 KB total) into 5,101 lines (256 KB) in `src/contracts/validators.generated.mjs`.

Together these inflated `bin/owlgate-worker.bundle.mjs` to 48,151 lines (2.0 MB) and slowed `tsc` and `i18n:check`.

## Decision

1. **Native zero-import i18n compiler (`tools/compile-i18n.ts`)**:
   - Keep `messages/en.json` and `messages/zh-CN.json` as the authoritative catalogs and keep `validateMessageCatalogPair` key/placeholder parity checks and `R-19` whole-directory freshness + zero-external-import enforcement.
   - Generate only `messages.js` and `messages.d.ts` (~1,490 lines total) exporting `m.<key>(params, opts)` with `en` fallback when `opts?.locale` is omitted.
   - Remove `@inlang/paraglide-js`, `@inlang/plugin-message-format`, and `project.inlang/`.
2. **Schema-driven zero-import contract validator (`tools/generate-contracts.ts`)**:
   - Retain `Ajv({ allErrors: true, strict: true })` schema compilation AND an explicit supported-keyword allowlist check at generation time so unknown or malformed schema keywords fail closed during `contracts:generate` / `contracts:check`.
   - Emit a compact pure Draft-07 validator (~125 lines + normalized schemas, zero external imports, Unicode-aware `minLength`/`maxLength` and `u`-flag `pattern` regexes) preserving the exact `RawValidator<T>` / `RawValidationError` interface and verified for parity against live Ajv in `tests/contract/schema-validator-parity.test.ts`.

## Consequences

- Eliminates ~34,500 lines (~1.64 MB) of generated boilerplate and cuts `bin/owlgate-worker.bundle.mjs` by more than half.
- Preserves strict TypeScript key/placeholder checking, fail-closed schema validation, and zero-runtime-dependency plugin/contract guarantees (`R-05`, `R-07`, `R-18`, `R-19`).
