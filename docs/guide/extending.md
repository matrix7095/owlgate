# Architecture & Extending Policy (OwlGate v1)

## Clean Layering

OwlGate enforces strict downward dependencies via `tools/arch-check.ts` and `tests/arch/layering.test.ts`. A new command needs an entry in `src/apps/cli/command-table.ts`, a use case and a command file:

```text
apps  ->  usecases  ->  adapters  ->  kernel  ->  ports  ->  contracts
```

| Layer | Directory | Rules |
|---|---|---|
| **Contracts** | `src/contracts/` | Auto-generated from `contracts/schemas/*.schema.json`; zero runtime external imports |
| **Ports** | `src/ports/` | Pure TypeScript interfaces (`OrcaPort`, `ForgePort`, `StorePort`); zero `node:*` or external imports |
| **Kernel** | `src/kernel/` | Pure deterministic logic (`policy.ts`, `risk.ts`, `roles.ts`, `oracle-roles.ts`, `review-loop.ts`, `hook-match.ts`, `model-family.ts`); zero I/O, clock, randomness, or `process.env` |
| **Adapters** | `src/adapters/` | Concrete I/O implementations (`orca-cli/`, `forge/`, `git/`, `fs/`, `sqlite/`) |
| **Use cases** | `src/usecases/` | One flow for each operation (`review/`, `oracle/`, `push/`, `delegation/`, `status/`, `worker/`); returns data, formats nothing |
| **Apps** | `src/apps/` | CLI (`cli/`) and Orca plugin (`plugin/`) |

All `orca` CLI invocations live strictly in `src/adapters/orca-cli/`, and all Orca Host API calls live strictly in `src/apps/plugin/`.

## Customizing `.owlgate/policy.yaml`

Place `.owlgate/policy.yaml` in your repository root, or save a setting with `owlgate config set --scope repo`. Rules are evaluated top-to-bottom; first match wins.

```yaml
version: 1

roles:
  oracle:
    - { agent: claude, model: claude-opus-5-5, effort: xhigh }
    - { agent: codex, model: gpt-6.2-astra, effort: xhigh }
  reviewer:
    - { agent: codex, model: gpt-6.2-astra, effort: high }
    - { agent: claude, model: claude-opus-5-5, effort: high }

cross_family:
  reviewer: prefer_cross # prefer_cross | require_cross | any
  oracle: prefer_cross

review:
  arbitrate_after: 3
  max_rounds: 6
  rotate_after_rounds: 3
  rotate_after_tokens: 150000
  timeout_minutes: 15

rules:
  - when: { risk: L2 }
    then: { action: human }
  - when: { paths: ["**/*.md", "docs/**"], only: true }
    then: { action: skip }
  - when: { risk: L0, lines_changed: "< 20" }
    then: { action: review, effort: medium }
  - default:
    then: { action: review }
```

Test any edit immediately with `owlgate policy test`.

Keep `risk: L0` in a rule that lowers the effort. Without it, a small change to a high-risk path such as `auth/**` would get the lower effort too, because the path alone adds a warning to the review and does not trigger the `human` rule.

A rule can also match an `event`. `owlgate review` always evaluates the rules as `manual`, so a rule with `event: push`, `pr_create` or `pr_merge` never picks its reviewer or effort. Such a rule only matters for reminders, where `action: skip` can silence one. `push` covers the push reminder and the plan and review reminders at the start of a turn. `pr_create` and `pr_merge` cover the reminders that the Orca plugin shows before those commands. See which rule wins with `owlgate policy test --event <event>`.

## Deterministic L2 Guardrails (`policy/l2-rules.yaml`)

High-risk paths (`db/migrations/**`, `auth/**`, `billing/**`, `**/*.sql`, `policy/l2-rules.yaml`, `.env*`), destructive commands, and policy relaxations are classified as `L2` by `src/kernel/risk.ts`. Model outputs cannot downgrade deterministic `L2` classifications (`INV-02`, `INV-03`, `INV-18`).
