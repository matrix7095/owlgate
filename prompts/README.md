# OwlGate v1 Prompt Templates

All prompts in this directory are rendered into dispatch spec files for Orca orchestration workers (`orca orchestration worker-start --spec-file <path>`).

| File | Role | Purpose | Output Schema |
|---|---|---|---|
| `reviewer.md` | Reviewer | Inspect `base..head` commit diff in current worktree (with optional approved plan attached), verify any blocker via `repro`, and write `PASS` / `BLOCK` JSON | `contracts/schemas/reviewer-conclusion.schema.json` |
| `oracle-plan.md` | Oracle | Pre-coding plan review (`owlgate oracle plan <file>`): return `APPROVE` or `REVISE` | `contracts/schemas/oracle-conclusion.schema.json` |
| `oracle-decide.md` | Oracle | L1 proxy decision while resting (`owlgate oracle decide <file>`): return `DECIDE` (with non-empty `rollback_plan`) or `ESCALATE_HUMAN` | `contracts/schemas/oracle-conclusion.schema.json` |
| `oracle-arbitrate.md` | Oracle | Dispute / repeated-`BLOCK` arbitration (`owlgate oracle arbitrate <case_id>`): issue per-finding `upheld` or `overruled` rulings | `contracts/schemas/oracle-conclusion.schema.json` |
