# OwlGate security policy

## Report a vulnerability

Open the [Security tab](https://github.com/matrix7095/owlgate/security) and choose **Report a vulnerability** when available. If the form is unavailable, open a public issue asking the maintainer for a private contact channel. Keep the vulnerability details, reproduction steps and affected deployments private.

Send the affected OwlGate and Orca versions, operating system, expected and actual behavior, and minimal reproduction through the private channel. Redact credentials, local paths and private repository data. Never attach a live database or an unredacted diagnostic log.

## Trust boundaries

- **Local execution.** The Orca plugin uses a trusted worker. Review its source and requested access before installation. Agents run in the selected worktree with the user's normal Orca configuration. Treat the repository, configured agents, local account and any availability script as trusted inputs.
- **Paired CLI upgrade.** Explicit `owlgate upgrade --apply` trusts the latest stable GitHub release publisher independently of Orca plugin directory approval. Only use it when authorized to install that release. See [ADR-0026](docs/adr/0026-paired-cli-upgrades.md).
- **Review integrity.** OwlGate checks the commit and working tree around a review. If they change, inspect the worktree and repeat the review. These checks cannot isolate a malicious process running as the same user.
- **Merge protection.** Configure the Git host to require the `owlgate/review` status on the intended commit. Restrict who can publish statuses and change branch protection. A credential with permission to write statuses can set this result. A local hook alone cannot enforce a server-side merge policy.
- **Overrides.** A user-authorized skip can publish a successful status with a skip description. Check the review record when you need evidence of an independent review. Preserve the case ID, commit and reason when reporting a discrepancy.

## Investigate unexpected behavior

Run `owlgate doctor` to inspect the installation and `owlgate why HEAD` to inspect the result source. A policy preview does not establish a past verdict. Compare the recorded SHA and outcome with the status on the Git host before proceeding.

See [forge integrations](docs/guide/forges.md), [paired-host precautions](docs/paired-status-forward.md) and [the architecture decision](docs/adr/0003-oracle-reviewer-policy-layer.md).
