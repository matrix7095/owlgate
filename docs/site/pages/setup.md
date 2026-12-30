<!-- Read the repository before writing. Reuse an existing scope or draft one for the owner, then record the delivery permissions. -->

# Set up a project

[简体中文](./setup-zh.md) · [Overview](./index.md)

On a project you’ve never seen before, start by finding out what the maintainers have already decided. Run these read-only checks from the repository.

```sh
owlgate version
owlgate doctor --json
```

If the CLI is missing, get permission before installing it. Read `data.scope`, `data.checks.policy` and `data.checks.prePushHook`. Look for existing changes, Lefthook, an open pull request or an earlier draft. Continue existing work when possible.

## What did the diagnostic find?

| `data.scope.status` | Next step |
| --- | --- |
| `present` | Show and reuse the current scope. |
| `missing` | Draft a scope only for an explicit setup request. Continue ordinary work without asking for one. |
| `invalid` | Report `path` and `reason`. Continue authorized repairs where possible. |
| `unavailable` | Check the default branch and fetch it when appropriate. Do not substitute the working copy. |

When the CLI predates 5.0.0 or lacks `data.scope`, stay read-only and report what requires an upgrade.

## Agree before writing

If a draft is needed, look at how someone uses the project, who handles a failure and what the maintainers have turned down. Let that evidence guide the [project scope](./scope.md). Ask only about choices that change its direction. Keep a draft in the conversation until the owner agrees.

After agreement, `owlgate init` installs a local push reminder. Review any Lefthook change. Record the owner's exact words using `OwlGate-Scope-Approved:` when committing the scope, then request review. If policy skips review for a Markdown-only change, report the skip.

Record the repository, base revision, version, budget, delivery limit, sharing rules, contacts and stop conditions. Setup grants no permission to schedule, delegate, merge or release.

[Complete setup procedure](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#set-up-a-project) · [Hand off the work](./start.md#give-your-agent-a-starting-point)
