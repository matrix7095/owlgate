---
"owlgate": minor
---

Add safe layered policy writer (`src/adapters/fs/policy-writer.ts`) with optimistic concurrency (`--expect-hash` / `POLICY_CONFLICT`), `.bak` backups (auto-excluded via `.git/info/exclude`), atomic writes, and global L2 guard enforcement; add `owlgate config show|set|unset|promote|path --scope effective|global|repo`, minimal `version: 1` overlay template in `owlgate init`, redundant override hints in `owlgate doctor` and `owlgate config show`, and updated layered policy docs.
