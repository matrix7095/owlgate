# Project setup and scope

If the CLI is missing, check for Node.js 24 or later. With the owner's approval, install the public package with `npm install -g owlgate` and verify `owlgate version`. Installation does not initialize a repository or enable delegation.

- Start read-only with `owlgate version` and `owlgate doctor --json`. `data.scope.status` is `present`, `missing`, `invalid` or `unavailable`, with a reason. Do not run `owlgate init` to find out: it writes.
- Reuse a scope that is `present`. A missing scope is normal. Offer a draft only when the owner asked for setup.
- Write nothing to the project before the owner agrees, never answer or sign for the owner, and treat no answer as no change.
- Setup, delegation, scheduling and delivery are separate permissions. Model settings stay as they are.

## Maintain project scope

Use the optional `## Project Scope` section in the root `AGENTS.md`. Keep a single source. For an existing charter, make the section body one standalone link such as `[Scope](docs/scope.md)`. Keep the entire linked document or inline section within 2,048 characters. Use a simple relative Markdown path without spaces, traversal or fragments. Do not include secrets.

- **Show** the purpose, responsibilities and non-goals from the default branch with the source path and commit. Identify local proposals separately. If no scope exists, report that and continue ordinary work.
- **Initialize** on request, using the setup guide linked from [the skill](../SKILL.md).
- **Update** only the agreed section or its canonical linked document. Show the change in responsibilities and ongoing cost. Preserve unrelated instructions and managed blocks. A temporary exception needs a bounded task, expiry and rollback. Never turn it into a permanent scope edit.
- **Audit** a requested range against its starting scope. Cite the specific changes, users affected and smaller alternatives. Report uncertainty when evidence is missing. Do not remove existing behavior during an audit.

Keep a one-time exception with its exact object, action, expiry and rollback in the original task. Stop using withdrawn or expired decisions immediately. Repeated corrections can supply a counterexample for the next relevant scope discussion. They grant no authority. For a lasting preference, show the wording and limits, obtain explicit owner approval and use the scope process below. Rely on it only after merge and fetch. Keep subsystem goals in existing contracts, docs or tests.

Every repository with a trusted baseline locks its scope: `owlgate review` stops with `SCOPE_OWNER_REQUIRED` on any change to the scope section or its linked file, and the push check reminds with the same code. Treat that reminder as a stop: do not push. Ask the owner in the conversation. Only after the owner agrees, add `OwlGate-Scope-Approved: <the owner's words>` as a trailer to the latest commit that sets the scope. Never add it while the owner is away (delegated or resting presence), from a gate worker, or on the owner's behalf. A later scope edit needs a new approval. When the owner says an idea should never be pursued, offer to add it to the scope's non-goals through the same approval.

For a GitHub setup check, inspect `owlgate doctor --json` and report the local hook and `data.checks.reviewProtection` separately. Treat an absent field on older clients as unverified. A successful command does not prove branch protection or publisher compatibility. Leave changes to branch rules to an authorized administrator.
