---
"owlgate": patch
---

Polish Orca panel layout and expand Orca visual QA coverage:

- Replace the wrapping 7-day metric strip with a 2-column muted grid and add a clean empty state when idle.
- Upgrade model candidate rows to a two-tier hierarchy with official brand icons on both candidate rows and agent filter pills.
- Rename the settings tab to `托管与防线` with a live status badge and compact footer schedule label at 360px.
- Expand `panel.check.ts` to 5 deterministic scenarios, upgrade `tools/panel-shots.ps1` for all 5 views + scenario mode, and add automated Orca visual contract tests.
