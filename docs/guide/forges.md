# Forge Adapters & Server-Side Enforcement

`owlgate` does not depend on any proprietary forge API for its cryptographic proof format: every attestation is a standard annotated Git tag `refs/tags/owlgate/attest/<head_sha>` signed with RFC 8785 HMAC-SHA256.

## Three-Tier Defense Hierarchy (Section 4.8)

| Tier | Required Capabilities | Enforcement Mechanism |
|---|---|---|
| `server` | `tagPush` + `requiredChecks` + `ciRunner` | CI runs `owlgate attest verify --sha <HEAD>` as a required branch protection check. |
| `receive` | `tagPush` + `serverHooks` | Server `pre-receive` hook runs `owlgate attest verify-receive` (fails closed on errors, `INV-13`). |
| `detect` | Fallback when server controls unavailable | Local `pre-push` + periodic `owlgate audit --branch <default>` flags any unattested commit. |

`doctor` reports **only** the highest tier confirmed by live probing (`INV-11`).

## Templates Included

- **GitHub / GHES**: `templates/ci/github-actions.yml` — triggers on `pull_request_target` **without checking out or running PR code**, safely supporting fork PRs once a maintainer runs `owlgate submit --pr <n>`.
- **GitLab (SaaS & Self-Managed)**: `templates/ci/gitlab-ci.yml` — pair with Protected Branch + "Pipelines must succeed".
- **Gitea / Forgejo**: `templates/ci/gitea-actions.yml` — pair with Protected Branch required status checks.
- **Self-Hosted Git + Jenkins**: `templates/ci/Jenkinsfile.groovy`.
- **Bare Git / Gitolite (`receive` tier)**: `templates/hooks/pre-receive`.

## Air-Gapped & Corporate Environments

- **Offline CI binary**: Set `OWLGATE_BIN_URL` and `OWLGATE_BIN_SHA256` pointing to your internal artifact mirror hosting `owlgate-<version>.mjs`.
- **Subpath instances**: Configure `forge.baseUrl` (e.g. `https://git.corp/gitlab`) or let `detectForge` preserve path prefixes automatically.
- **Credentials**: Uses `OWLGATE_FORGE_TOKEN` or falls back to `git credential fill`.
- **Proxies & Custom CAs**: `bin/owlgate.mjs` automatically re-execs with `NODE_USE_ENV_PROXY=1` when `HTTPS_PROXY`/`HTTP_PROXY` is set (Appendix A-9); pass custom root CAs via `NODE_EXTRA_CA_CERTS` or `forge.caFile`.

## Main-Branch Proof Rules (`receive` / `detect`, `INV-21`)

A commit on the default branch is recognized as attested if and only if:
1. The commit SHA itself carries a valid signed attestation tag;
2. It is a merge commit whose second parent carries a valid signed attestation tag;
3. It is a single-parent squash commit whose `git patch-id --stable` relative to its first parent matches a valid attestation's `patch_id`.

Disable rebase-merge in repository settings so every merged commit preserves one of the three verifiable forms.
