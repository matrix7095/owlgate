## Summary

- What changed and why:
- What can the calling agent do next? When does it need human input?

## Verification

- [ ] Focused tests, relevant static checks and the L1 panel check passed locally (list commands below).
- [ ] Full verification passed in the required Ubuntu Node 24 job (confirm before merge).
- [ ] Every new check/rule includes a failing negative sample in `tests/meta/` or `tests/policy/l2/`
- Evidence for the expected result and the stop condition (include both locales for UI changes)
- Checks left unverified and why

## Changeset

- [ ] Added a `.changeset/*.md` file for user-visible changes
- [ ] NO-USER-VISIBLE-CHANGE (internal refactor, docs, or tests only)

## Architecture decision records

Check any that apply. Checking any box below requires an added or updated file in `docs/adr/`:

- [ ] ADR-REQUIRED: Added or changed a port boundary (`ForgePort`, `OrcaPort`, `StorePort`)
- [ ] ADR-REQUIRED: Breaking JSON Schema contract change (requires `major` changeset)
- [ ] ADR-REQUIRED: Added, removed, or modified a security invariant in `docs/invariants.md`
- [ ] ADR-REQUIRED: Added a runtime dependency
- [ ] ADR-REQUIRED: Changed the threat model or security boundary
- [ ] ADR-REQUIRED: Added a plugin capability in `orca-plugin.json`
