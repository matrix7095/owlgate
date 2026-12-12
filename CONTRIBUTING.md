# Contributing to owlgate

## Local Equals CI

Use Node.js 24 or later and the pnpm version pinned in `package.json`. If pnpm is missing, run `npm install --global "$(node -p 'require("./package.json").packageManager')"`.

Run the full PR verification suite locally before pushing.

```sh
pnpm install --frozen-lockfile
pnpm run verify
```

Commit dependency updates with `pnpm-lock.yaml`. Only esbuild can run its build script during installation.

## Key Contributor Rules

1. **Contracts**: Edit `contracts/schemas/*.schema.json` and run `pnpm run contracts:generate`. Never hand-edit `src/contracts/`. Breaking schema changes require a `major` changeset and an ADR.
2. **Kernel Purity & Layering**: Never import `node:*`, external packages, or adapters inside `src/kernel/`. Inject side effects via `src/kernel/ports.ts`.
3. **Invariants**: `docs/invariants.md` and `tests/invariants/INV-xx.test.ts` must stay in exact 1:1 correspondence. Changing any invariant requires an ADR and 2 maintainer approvals.
4. **Fix Hierarchy (P13/P14)**: Fix recurring bugs at the highest feasible layer (Architecture -> Types -> Lint/CI -> Tests -> Docs), register the enforcer in `docs/rules.md`, and add a failing negative sample in `tests/meta/` or `tests/policy/l2/`.
5. **Inline Exceptions**: Use `// owlgate-allow(<rule-id>): <reason>; expires=YYYY-MM-DD; approved-by=<github-id>`. Expired or unapproved exceptions fail CI.
6. **Conventional Commits & Changesets**: Use Conventional Commits and run `pnpm run changeset` for user-visible changes. Keep PRs under 600 non-generated lines when possible.
