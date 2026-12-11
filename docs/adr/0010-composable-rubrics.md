# ADR-0010: Composable Rubrics (`rubrics`) & Self-Review Threat Model

- Status: Accepted
- Date: 2026-12-10

## Context

OwlGate ships four static prompt templates (`prompts/reviewer.md`, `prompts/oracle-plan.md`, `prompts/oracle-decide.md`, `prompts/oracle-arbitrate.md`) loaded strictly from packaged assets (`loadPromptTemplate` ignores `_repoRoot` after commit `5adca20` closed repo-local prompt tampering). Operators want to attach role-scoped engineering rubrics (lean diffs, newly added comment hygiene, plan sharpening, pre-mortem decision checks, and repository-specific guidelines such as ADR discipline) without editing core templates, triggering conflicting local `SKILL.md` workflows, or introducing noisy false-positive `BLOCK` loops.

## Decision

1. **Minimal Composable Rubrics (`rubrics`) across 3 Namespaced Tiers**:
   - **Official built-in (`owlgate/*`)**: stored in `policy/rubrics/*.md` and embedded into `bin/owlgate.bundle.mjs` / `bin/owlgate-worker.bundle.mjs` (`package-asset.ts`, `tools/build.ts`, `orca-env.ts`). Four built-in rubrics ship by default at `advisory`: `owlgate/reviewer-lean-diff`, `owlgate/reviewer-new-comments`, `owlgate/oracle-plan-sharpen`, and `owlgate/oracle-decide-premortem`.
   - **Personal global (`user/*`)**: loaded from `~/.config/owlgate/rubrics/*.md` (`%APPDATA%\owlgate\rubrics\*.md` on Windows) with `realpathSync` directory-jail verification.
   - **Repository custom (`repo/*`)**: stored in `.owlgate/rubrics/*.md` (dogfooding `repo/adr-discipline` for `R-16`).
   - Policy configuration adds a minimal, purely additive `rubrics` section to `policy.schema.json` and `policy-overlay.schema.json` (`max_tokens_per_stage`, default `800`, and `items.<id>.{enforcement, paths}` where `enforcement` is `"off" | "advisory" | "blocking"`). No conflict-resolution DSL, per-rubric token cap, or separate `locked` boolean is added in v1.
   - Zero new runtime dependencies (`R-07`): YAML frontmatter splitting stays in `src/adapters/fs/rubrics.ts`; `src/kernel/rubrics.ts` and `src/kernel/comment-scan.ts` remain 100% pure (`R-01` / `R-02`).

2. **Deterministic Precheck & Non-Diff Path Determinism**:
   - `owlgate/reviewer-new-comments` declares a built-in `{ kind: "diff_new_comments" }` precheck (`src/kernel/comment-scan.ts`) that scans only `+` lines in `base..head` unified diffs; zero hits skip injecting the rubric (`0 tokens`). Non-`owlgate/*` rubrics cannot declare `precheck` or execute shell commands.
   - Path filtering (`paths`) applies exclusively to the diff-based `review` stage and is deterministically ignored on non-diff stages (`plan`, `decide`).
   - Round 2+ re-reviews automatically skip `advisory` rubrics to preserve convergence freeze.

3. **Threat Model: Preventing Self-Review Bypass & Gate Relaxation (`INV-18`)**:
   - **Trusted base-ref loading AND L2 diff guard (both run together)**: during `review` and `oracle` runs over a `base..head` range, `repo/*` rubric files and repo-tier `rubrics.items` are loaded strictly from the trusted `base_sha` git ref (`git ls-tree` rejecting `120000` symlinks + `git show`), never from the untrusted HEAD worktree, **and** the HEAD diff + policy diff still go through `assessRisk`.
   - **Deterministic L2 on `.owlgate/rubrics/**`**: `policy/l2-rules.yaml` (`L2-PATH-RUBRICS`) classifies any added, modified, or deleted `.owlgate/rubrics/**` file in `base..head` as deterministic L2 (`gate_relaxation`), preventing a PR from self-approving rubric edits.
   - **Blocking rubric relaxation guard**: `detectPolicyRelaxation` (`src/kernel/risk.ts#detectRubricRelaxation`) flags disabling (`off`), downgrading (`blocking -> advisory`), or narrowing `paths` on any rubric whose effective enforcement in baseline policy is `blocking` as deterministic L2 across `review-cmd.ts`, `review-helpers.ts#resolvePolicyDiffForRange`, and `review-gate.ts`.
   - **Anti-trigger hygiene**: Frontmatter `inspired_by` metadata is never rendered into worker prompts, and base templates instruct workers not to load external/local `SKILL.md` workflows.
   - **Bounded severity-cap blast radius**: `owlgate/reviewer-lean-diff` covers strictly leanness (never duplicating core correctness/safety rules), workers tag `rubric_id` only for rubric-specific findings (`null` for core defects), and `enforceReviewerRubricSeverityCap` / `enforcePlanRubricSeverityCap` deterministically downgrade `advisory`-tagged `blocker` findings to `major` while recording original severity in round summaries.

4. **Observability & Bilingual Plugin UI**:
   - SQLite `findings` gains an additive `rubric_id TEXT` column (`ensureColumn`), surfaced in `owlgate report` as per-rubric `overruled` effective false-positive rates.
   - Orca plugin panel renders a single `Rubrics / 准则` collapsible section (`messages/en.json` + `messages/zh-CN.json`, `R-19`) grouped by `Reviewer`, `Oracle`, and `Custom`, with local-only degradation for file/template operations on paired remote hosts and `INV-07` guards on template writes.

## Consequences

- Operators gain composable, role-scoped rubrics with zero runtime dependency growth and no self-review bypass regression.
- Every modification under `.owlgate/rubrics/**` requires human sign-off (`L2`), trading a small manual approval step on routine rubric changes for strict fail-closed security.
- Existing v1 policies, SQLite databases, and older remote CLIs remain 100% backward-compatible.
