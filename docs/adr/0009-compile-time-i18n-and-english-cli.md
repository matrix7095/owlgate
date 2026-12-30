# ADR-0009: Compile-Time Plugin i18n and English-Only CLI

- Status: Accepted
- Date: 2026-12-10

## Context

OwlGate's Orca plugin panel, worker status bar/notifications, and parts of the CLI/kernel accumulated hardcoded Chinese strings while `README.md`, `prompts/*.md`, and machine contracts were English. At the same time, OwlGate enforces strict architectural guards:

- **R-01 / R-02**: `src/kernel/`, `src/ports/`, and `src/contracts/` must remain zero-dependency pure modules.
- **R-07**: Runtime `dependencies` are capped at `<= 3` pinned packages.
- **R-18**: Orca installs plugins directly from Git without `npm install`; `src/apps/plugin/panel.tsx` is loaded directly without a bundler and cannot import third-party `node_modules` packages.

## Decision

1. **Bilingual Orca plugin (`en` and `zh-CN`) via `@inlang/paraglide-js` v3 (dev-only compiler)**:
   - Author source catalogs in `messages/en.json` and `messages/zh-CN.json` using OwlGate's fixed terminology (no machine-translation API).
   - Compile messages at build time via `tools/compile-i18n.ts` (`npm run i18n:compile` / `npm run i18n:check`) with `--output-structure locale-modules --disable-async-local-storage --strategy globalVariable baseLocale` into `src/apps/plugin/i18n/generated/`.
   - Generated modules contain zero external or `node:*` imports, passing R-07 and R-18 while providing strict TypeScript key and placeholder checks.
   - Use local `./node_modules/@inlang/plugin-message-format/dist/index.js` in `project.inlang/settings.json` for offline deterministic CI builds.
   - Store locale preference (`auto` / `en` / `zh-CN`) solely in local Orca plugin storage (default `auto` -> Orca `env.locale`, fallback `en`); never write UI language into `.owlgate/policy.yaml`.
2. **English-only CLI and pure kernel/adapters**:
   - Normalize all user-facing CLI, kernel, adapter, and shared text outputs to English without introducing CLI locale flags or environment variables.
   - Attach optional structured `reasonCode` / `reasonParams` fields on live guidance and delegation payloads so the Orca plugin renders localized descriptions while remaining backward-compatible with older remote CLIs and existing SQLite rows.
   - Keep `src/kernel/worktree-badge.ts` prefix stripping compatible with both legacy Chinese and English text prefixes.

## Consequences

- `npm run verify` enforces catalog key/placeholder parity and generated output freshness via `npm run i18n:check` (`R-19`).
- Adding future plugin locales only requires adding a catalog file in `messages/`, registering the locale in `project.inlang/settings.json`, and re-running `npm run i18n:compile`.
- CLI automation, CI logs, and agent interactions remain deterministic English-only.

## Clarification on 2026-12-29

Localization ends at the Orca UI. The CLI, agent instructions, worker-authored prose, clipboard handoffs, probes, tutorials and documentation use English regardless of UI locale. Preserve identifiers, paths, user data, evidence and exact owner quotes in their original form. Keep recognizing historical replies. Never translate stored records or infer consent from a copy action.

The worker instruction is part of the existing prompt fingerprint. It adds no dispatch, retry, translation service or permission. Generated prose can still depart from the instruction. The English retirement marker in `docs/invariants.md` and the Layer 5 sentinel in `docs/rules.md` change documentation and their readers together. Invariant IDs, active checks, approval requirements and policy semantics are unchanged.

## Public documentation exception

The repository READMEs and GitHub Pages have English and Simplified Chinese editions, including explanatory diagrams. The English CLI, worker output, agent instructions, copyable prompts and protocol are unchanged. The Orca catalog uses a single English listing and links to the bilingual site.
