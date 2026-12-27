# Review committed changes

<!-- owlgate:review -->
Before push or PR, get PASS via `owlgate review`. Only explicit user authorization permits `--skip`.

Run `owlgate review --json` in a clean Orca terminal or chat (`git status --porcelain` empty, `ORCA_TERMINAL_HANDLE` or `ORCA_AGENT_SESSION_ID` set). Check `data.verdict`, `data.headSha` and, when present, `data.forgeStatus.written`. Report `data.status: skipped` separately. For `SCOPE_OWNER_REQUIRED`, see [scope changes](setup.md#maintain-project-scope).

- On `BLOCK` (exit `1`): fix the blocking findings, commit, and re-run `owlgate review` (starts a fresh Reviewer with the prior blockers and the incremental diff).
- On `PASS`, OwlGate attempts to publish `owlgate/review = success` on supported hosts. If the commit was not yet on the remote, push it: the `pre-push` hook from `owlgate init` publishes the status within a minute after a push to a branch of `origin`. Keep the commit checked out until then and check the platform. If the status is still missing, or the project uses Lefthook, use `owlgate review --sync-only` on the same clean commit. First check that `owlgate review --help` lists this flag (older versions ignore unknown flags). For a PASS that was carried forward or reached by Oracle arbitration, or when `--sync-only` names `owlgate review` as the next command, run `owlgate review` without `--base` on the same commit instead; with the same base it publishes the status without a new review. Preserve the original base. A rejected sync never authorizes a skip or automatic full review. Follow the project's merge permissions and required checks.
- **Multi-worktree concurrency hygiene**: prefer adding new per-feature test files instead of appending to monolithic test suites in parallel worktrees. Configure optional `review.generated_paths` (L2-guarded) for repo-specific generated folders and `review.max_concurrent_per_agent` (default `2`, shared across worktrees/repos on the host) to prevent concurrent agent overload.
- If you disagree with a finding:
  ```bash
  owlgate dispute <case_id> <finding_id> --reason "<technical explanation>"
  ```
  Or escalate directly to Oracle arbitration:
  ```bash
  owlgate oracle arbitrate <case_id>
  ```

For an authorized override, have the owner provide or approve the reason and run `owlgate review --skip --reason "<reason>"`.
