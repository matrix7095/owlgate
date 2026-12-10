---
"owlgate": major
---

Remove the policy `enforce` toggle, warn-only local gate mode (`enforce_disabled`), and the「未过审禁止推送」switch in the Orca plugin panel (ADR-0008).

**Breaking change & migration:**
- `enforce` is removed from `policy.schema.json`, `policy-overlay.schema.json`, `policy/default.yaml`, CLI `doctor`/`policy test` payloads, and plugin policy RPCs.
- Local hooks (`owlgate check-push` and `agent.tool.before`) now always block unreviewed pushes unless bypassed with `owlgate review --skip --reason "<reason>"` or matched by a `skip` rule.
- If your global (`~/.config/owlgate/policy.yaml`) or repository (`.owlgate/policy.yaml`) policy file still contains an `enforce:` line, manually edit the file and delete that line; active repo configs containing `enforce` fail closed with a migration hint.
