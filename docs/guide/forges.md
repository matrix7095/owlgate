# Forge Integrations (OwlGate v1)

OwlGate v1 delegates merge gating to your Git forge via a single commit status context:

- **Context**: `owlgate/review`
- **States**: `pending`, `success`, `failure`
- **Description**: concise conclusion summary + case ID (marks `[same-family]` on same-family fallback and `User skipped: <reason>` on `--skip`).

## Supported Forges

| Forge | Commit Status Endpoint | Token Resolution | Required Check Setup |
|---|---|---|---|
| **GitHub** | `POST /repos/{owner}/{repo}/statuses/{sha}` (Commit Status API — **not** Check Runs, which require a GitHub App) | `GITHUB_TOKEN`, `GH_TOKEN`, or `gh auth token` | `owlgate init` adds `owlgate/review` to default branch protection (prints manual steps on 403) |
| **GitLab** | `POST /api/v4/projects/{id}/statuses/{sha}` | `GITLAB_TOKEN` / `GL_TOKEN` | Prints manual Protected Branch / External Status Check instructions if API unavailable |
| **Gitea / Forgejo** | `POST /api/v1/repos/{owner}/{repo}/statuses/{sha}` | `GITEA_TOKEN` / `FORGEJO_TOKEN` | `owlgate init` patches branch protection `status_check_contexts` |
| **generic-git** | Not supported | None | Local `pre-push` (`owlgate check-push --stdin`) soft-gating only; `owlgate doctor` warns explicitly |

## Enforcement Layers

1. **Orca plugin hook (`agent.tool.before`)** checks supported agent shell calls such as `git push`, `gh pr create` and `gh pr merge` against the local review record. The local gate has a 500 ms test budget.
2. **Local `pre-push` Hook (`owlgate check-push --stdin`)**: Same local gate for manual `git push` from any terminal.
3. **Required commit status (`owlgate/review`)** blocks merging on the Git host when configured as a required check. Confirm the exact head SHA and check description. An explicitly authorized skip can publish success.

## Optional CI Status Check Templates

Use the host's native required status where available. The [CI examples](../../templates/ci/) are starting points. Before relying on a custom check, test that it rejects a missing status, an unrelated success, a stale success and a failed latest status for the same commit and context. The Jenkins example prints instructions only. The [pre-push hook](../../templates/hooks/pre-push) runs locally.

## Multi-Worktree & Merge Queue Tips

- **GitHub Merge Queue**: Add `merge_group` to your CI workflow trigger and require CI verification checks on the merge queue while keeping `owlgate/review` as a PR-level requirement (since local `owlgate review` posts statuses on PR head SHAs, not temporary `merge_group` SHAs).
- **Syntax-Aware Local Merging (`mergiraf`)**: Installing [Mergiraf](https://mergiraf.org/) as a Git merge driver reduces line-adjacent conflicts locally; OwlGate independently verifies pure-additive test/doc merge resolutions via `git -c merge.conflictStyle=diff3 merge-tree` before carrying forward `PASS`.
- **Custom Generated Directories**: Repositories with generated directories (e.g. codegen, compiled i18n) can opt in via `review.generated_paths` in `.owlgate/policy.yaml` (gated once by L2 human approval under `INV-18`).

## Security Trade-Off

Any credential with repository write/status permissions can post a commit status. OwlGate v1 accepts this trade-off (see [ADR-0003](../adr/0003-oracle-reviewer-policy-layer.md)) instead of managing local HMAC keys on the developer workstation, and keeps audit transparency by labeling `[same-family]` and `User skipped:` in status descriptions, `owlgate why`, the plugin panel, and `owlgate report`.
