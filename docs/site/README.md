# Maintaining the OwlGate documentation

Run `pnpm run docs:build` to render the site into `dist/site/`. Open `index.html` and `index-zh.html` locally. Only the main branch publishes to GitHub Pages. Keep generated HTML out of Git.

## Editing a topic

Each file in [pages](pages) has a matching `-zh.md` file. Edit both. The opening comment supplies the page description. It is followed by a single title, a link to the other language and the body. Keep the files readable on GitHub. Use relative `.md` links, including for examples and images. The builder converts them for Pages and checks language links, runnable blocks, destinations and anchors. Keep explicit English anchors for existing links in either language.

[The layout](layout.mjs) defines the guide groups and navigation. The two home pages use three section anchors. Keep the two parts of the noodle shop story under `why-owlgate`, the three steps under `how-it-works` and the research prompt under `explore`. Keep the calls to action together in the last paragraph before the next heading. Avoid historical issues, pull requests and private session data on these surfaces.

The source of [llms.txt](../../llms.txt) lives at the repository root. The build copies it unchanged. Link to the [agent workflow](../guide/agent-workflow.md) for the full procedure and [the protocol](../protocol.md) for machine-readable results. Keep commands, prompts and answer fields in English in both editions. Never translate a decision or add a separate procedure to the site.

## Checking the result

- Run `pnpm run docs:check` and `pnpm run docs:build`. Stage new media first. Check the topic switcher, links from both READMEs, primary actions and old bookmarks. The two languages should work without JavaScript. Copying a command only writes to the clipboard.
- Check a narrow phone and desktop in both color schemes. Test keyboard focus, larger text, the guide menu and the research link. Review the [showcase playbook](../guide/maintaining-showcase.md) when replacing media.
- The start pages use 480 px wide Orca panels captured at 2× with synthetic data. The example uses the `timeline_owner` view in the [panel renderer](../../tools/panel-render/) with a build report asking whether to retry failed builds. The captures show the question, choices and fallback through the last instruction, excluding the version footer. Recheck all four captures after changing that view.
- Label illustrative examples. For a measured result include the source, denominator and time window. Never publish reports, private project names or raw transcripts. Only render reviewed repository Markdown and local assets.
