# Maintaining the OwlGate documentation

Run `pnpm run docs:build` after editing the English README, usage guide, `docs/guide/agent-workflow.md`, or a Skill sample. Preview `dist/site/index.html` and `dist/site/index-zh.html` locally. Keep generated files outside Git.

The builder uses the task headings as section boundaries. Rename a heading and its selector together. The home page takes its overview, table of roles and list of what is proven from the README. A guide link to a section that has its own page, such as `agent-workflow.md#improve-a-project`, leads to that page on the site and to the heading on GitHub.

`llms.txt` is the entry for agents that open the site. It names the workflow guide, the skill and the protocol. Keep the steps out of it, so there is one procedure to maintain. The site only renders trusted, reviewed Markdown from this repository. Never render a user-provided file or point Pages at the repository root.

Verify each legacy `*-zh.html` URL opens the same English topic and defaults to the page heading for obsolete anchors. Check the home page, the agent pages (start, set up, improve), the three task pages, project scope, model routing, the JSON preview, cleanup and report interpretation. Inspect 360 px and desktop widths with both themes. Make sure copying a command only writes to the clipboard. GitHub Pages builds pull requests without deployment credentials. Only main publishes the generated directory.

## Checking the evidence

Each result needs a source, denominator and time window. Keep the site's worked example separate from local operational measurements. Use the aggregate fields in the [workflow guide](../guide/agent-workflow.md#measure-outcomes). Never upload reports, private project names or raw usage transcripts.
