# Maintaining the OwlGate documentation

Run `pnpm run docs:build` after editing either README, a walkthrough in `docs/guide/agent-workflow*.md`, or a Skill sample. Preview `dist/site/index.html` and `dist/site/index-zh.html` locally. Keep generated files outside Git.

The builder uses the task headings as section boundaries. Rename a heading and its selector together. The site only renders trusted, reviewed Markdown from this repository. Never render a user-provided file or point Pages at the repository root.

For each language, check the three task pages, project scope, model routing, the JSON preview, cleanup and report interpretation. Inspect 360 px and desktop widths with both themes. Make sure copying a command only writes to the clipboard. GitHub Pages builds pull requests without deployment credentials. Only main publishes the generated directory.

## Checking the evidence

Each result needs a source, denominator and time window. Keep the site's worked example separate from local operational measurements. Use the aggregate fields in the [workflow guide](../guide/agent-workflow.md#measure-outcomes). Never upload reports, private project names or raw usage transcripts.
