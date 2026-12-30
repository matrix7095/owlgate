<!-- Explain what belongs in AGENTS.md, which branch supplies the scope and when the owner must approve a change of direction. -->

# Project scope

[简体中文](./scope-zh.md) · [Overview](./index.md)

Name who uses the project, what it helps them do and what belongs to other tools. The next agent can use the same criteria when deciding what to improve.

## Write down what this project owns

Start with a task your users already do. A tool that summarizes build results might include this in the root `AGENTS.md`.

```md
## Project Scope

Help maintainers understand build failures from existing logs. Leave job execution and retries to the CI service.
```

Linking to the failed step fits that purpose. Retrying a job takes over work the continuous integration service owns today. Permission to retry once leaves the ongoing responsibility with that service.

An agent opening this repository for the first time should be able to understand that choice. The reasoning should still hold when you change models or tools. Check the task for permission to research, write, merge or release. [Set up a project](./setup.md) only when asked.

<a id="scope-sources-and-limits"></a>

## Where the text comes from

Fresh decisions use the locally tracked default branch, usually `origin/HEAD`. If it is absent, a sole `origin/main` or `origin/master` can supply the baseline. A stale reference gives stale context. Fetch before relying on a merged update.

Use one `## Project Scope` section. A single relative link to a dedicated Markdown file is also supported. Keep secrets out. If the baseline is missing or the section is ambiguous, inspect `owlgate doctor --json`. For ordinary work without a scope, follow the request and observable behavior.

<a id="scope-lock"></a>

## When the direction changes

A proposed scope cannot govern its own review. Where a trusted scope exists, a change to it requires the owner’s explicit words for that content. A later edit needs fresh approval. A one-time exception expires with its stated object, action and period. Review existing responsibilities against the new direction as well.

[See OwlGate’s own scope](https://github.com/matrix7095/owlgate/blob/main/AGENTS.md#project-scope) · [Review a plan](./plan.md)
