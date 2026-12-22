# Forge Integrations (OwlGate v1)

OwlGate publishes review results to your Git forge as a single commit status. It reminds agents and never blocks a push or changes branch rules:

- **Context**: `owlgate/review`
- **States**: `pending`, `success`, `failure`
- **Description**: concise conclusion summary + case ID (marks `[same-family]` on same-family fallback and `User skipped: <reason>` on `--skip`).

## Supported Forges

| Forge | Commit Status Endpoint | Token Resolution | Making it required (optional, by you) |
|---|---|---|---|
| **GitHub** | `POST /repos/{owner}/{repo}/statuses/{sha}` (Commit Status API — **not** Check Runs, which require a GitHub App) | `GITHUB_TOKEN`, `GH_TOKEN`, or `gh auth token` | Settings → Rules or Branches → require status checks → add `owlgate/review` |
| **GitLab** | `POST /api/v4/projects/{id}/statuses/{sha}` | `GITLAB_TOKEN` / `GL_TOKEN` | Settings → Merge requests → enable “Pipelines must succeed” and add a job that checks the status |
| **Gitea / Forgejo** | `POST /api/v1/repos/{owner}/{repo}/statuses/{sha}` | `GITEA_TOKEN` / `FORGEJO_TOKEN` | Settings → Branches → branch protection → Enable Status Check → add `owlgate/review` |
| **generic-git** | Not supported | None | Not available. The local `pre-push` reminder still works and `owlgate doctor` says so |

## Verify the default branch

Run `owlgate doctor --json`. On GitHub it reads repository metadata, the branch's classic protection summary and [all active rules applying to that branch](https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch), including inherited rules. The probe uses GET requests only and has a shared three-second network budget. It never changes repository settings.

- `required` means at least one rule requires the context. Check `complete` for missing sources. This cannot rule out bypass permissions.
- `not_required` means neither complete source requires the context. This is the default and produces no warning. Check that every PR path, including automated release PRs, can publish the status before an administrator adds the requirement.
- `unknown` means the evidence is incomplete. Check read access and connectivity. `unsupported` means this adapter does not inspect protection.
- `source: pinned` lists expected GitHub App IDs. Check the publishing identity separately. A personal token may fail to satisfy that rule. `any` means no specific App restriction was found. `unknown` makes no assertion about the publisher.

## Reminders and optional enforcement

1. **Orca plugin hook (`agent.tool.before`)** checks supported agent shell calls such as `git push`, `gh pr create` and `gh pr merge` against the local review record. A missing review shows an Orca notification and the command continues. Separately, it still denies an agent's force push to `main` or `master`. The check has a 500 ms test budget, or 1000 ms on Windows, where starting git takes longer.
2. **Local `pre-push` Hook (`owlgate check-push --stdin`)** runs the same check for `git push` from any terminal. It prints a reminder for each unreviewed ref and exits 0, so the push continues.
3. **Required commit status (`owlgate/review`)** blocks merging only if you make it a required check on the Git host. OwlGate does not set this up. Confirm the exact head SHA and check description. An explicitly authorized skip can publish success.

## Optional CI status checks

Prefer a native [required status](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches). The [CI examples](../../templates/ci/) require Node.js 24 and a trusted job definition. They read status metadata without checking out pull request code. Keep credentials outside untrusted pipelines.

| Example | Source commit and API | Credential |
| --- | --- | --- |
| GitHub Actions | Pull request head, combined status | Built-in token with status read access |
| Gitea Actions | Pull request head, combined status | Built-in token with repository read access |
| GitLab CI | Merge request source SHA for merged results, commit SHA otherwise. Request the latest named status by descending ID on GitLab 17.9+. | Supply a masked read-only `OWLGATE_READ_TOKEN` in a trusted pipeline if the job token lacks API access. |
| Jenkins | GitHub combined status. Configure trusted trigger values `REPO` (owner/repo) and `HEAD_SHA` (full source SHA). | Bind the read-only secret text credential `owlgate-status-read`. |

Require the check on the same repository and commit where OwlGate publishes. If a fork or a merge queue uses a different SHA, do not assume the source status covers the merge commit. Test the provider response and permissions before relying on a template. Missing, unrelated, ambiguous or unsuccessful results must block the job. The [pre-push hook](../../templates/hooks/pre-push) runs locally.

## Multi-Worktree & Merge Queue Tips

- **GitHub Merge Queue**: Add `merge_group` to your CI workflow trigger and require CI verification checks on the merge queue while keeping `owlgate/review` as a PR-level requirement (since local `owlgate review` posts statuses on PR head SHAs, not temporary `merge_group` SHAs).
- **Syntax-Aware Local Merging (`mergiraf`)**: Installing [Mergiraf](https://mergiraf.org/) as a Git merge driver reduces line-adjacent conflicts locally; OwlGate independently verifies pure-additive test/doc merge resolutions via `git -c merge.conflictStyle=diff3 merge-tree` before carrying forward `PASS`.
- **Custom Generated Directories**: Repositories with generated directories (e.g. codegen, compiled i18n) can opt in via `review.generated_paths` in `.owlgate/policy.yaml` (gated once by L2 human approval under `INV-18`).

## Security Trade-Off

Any credential with repository write/status permissions can post a commit status. OwlGate v1 accepts this trade-off (see [ADR-0003](../adr/0003-oracle-reviewer-policy-layer.md)) instead of managing local HMAC keys on the developer workstation, and keeps audit transparency by labeling `[same-family]` and `User skipped:` in status descriptions, `owlgate why`, the plugin panel, and `owlgate report`.
