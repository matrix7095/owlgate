---
id: repo/editor-save
version: 1
description: Check that saving and reopening preserves the intended edits.
roles: [reviewer]
stages: [review]
paths: ["web/editor/**"]
default_enforcement: advisory
---

Follow one edit through save and reopen. Check that the new value survives and unrelated fields stay intact. Report a concrete failure path with evidence and a minimal regression test. Do not count a success notification as proof of saved data. Apply this advisory rule only to gaps in persistence evidence or test coverage. Evaluate proven defects under the core review rules. Tag only advisory findings with `repo/editor-save`.
