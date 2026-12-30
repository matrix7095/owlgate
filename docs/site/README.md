# Maintaining the OwlGate documentation

Run `pnpm run docs:build` to render the site into `dist/site/`. Open `index.html` and `index-zh.html` locally. Only the main branch publishes to GitHub Pages. Keep generated HTML out of Git.

## Editing a topic

Each file in [pages](pages) has a matching `-zh.md` file. Edit both. The opening comment supplies the page description. It is followed by a single title, a link to the other language and the body. Keep the files readable on GitHub. Use relative `.md` links, including for examples and images. The builder converts them for Pages and checks language links, runnable blocks, destinations and anchors. Keep explicit English anchors for existing links in either language.

[The layout](layout.mjs) defines the guide groups and navigation. The two home pages use four section anchors. Keep the noodle shop story and its repository example, with the sidebar picture, under `why-owlgate`. Keep the three steps under `how-it-works`, the research prompt under `explore` and the comparison table under `fit`. The install command sits in the first screen, above the calls to action. Keep the calls to action together in the last paragraph before the next heading. Avoid historical issues, pull requests and private session data on these surfaces.

The source of [llms.txt](../../llms.txt) lives at the repository root. The build copies it unchanged. Link to the [agent workflow](../guide/agent-workflow.md) for the full procedure and [the protocol](../protocol.md) for machine-readable results. Keep commands, prompts and answer fields in English in both editions. Never translate a decision or add a separate procedure to the site.

The discovery diagrams in both READMEs and home pages share [one drawing](../../tools/media/discovery.mjs). Run `pnpm run media:check` and copy the four reviewed `discovery*.svg` files from `.media-check/after/docs/media/` to `docs/media/`. Each language has a landscape and a portrait layout. Each SVG adapts to the reader's color scheme. Keep the text alternatives and the link to the scheduling example in both editions.

## Checking the result

- Run `pnpm run docs:check` and `pnpm run docs:build`. Stage new media first. Check the topic switcher, links from both READMEs, primary actions and old bookmarks. The two languages should work without JavaScript. Copying a command only writes to the clipboard.
- Check a narrow phone and desktop in both color schemes. Test keyboard focus, larger text, the guide menu and the research link. Review the [showcase playbook](../guide/maintaining-showcase.md) when replacing media.
- The start pages use [a sample owner question](../../tools/panel-render/sample-question.mjs) in the `timeline_owner` view. Run `pnpm run panel:check` to preview the four `decision-*.png` files in `.panel-check/readme/docs/media/`. The [view definitions](../../tools/panel-render/views.mjs) capture the first 362 px of a 480 px panel at 2×. Check that the question, options and final instruction fit in both languages and both themes. Copy the reviewed captures to `docs/media/`.
- The Orca listing uses `decision-en-dark.png`. After updating it, run `pnpm run media:check` and inspect `.media-check/index.html`. Copy the reviewed `.media-check/after/assets/screenshots/scope.png` to `assets/screenshots/scope.png`. The check only writes previews.
- Label illustrative examples. For a measured result include the source, denominator and time window. Never publish reports, private project names or raw transcripts. Only render reviewed repository Markdown and local assets.
