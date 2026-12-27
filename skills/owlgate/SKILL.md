---
name: owlgate
description: Operate OwlGate in Orca for setup, scope changes, plan or commit review, delegated decisions and gate diagnostics. Ignore incidental mentions, repository URLs, issue or PR lookups and ordinary source questions unless the user requests an OwlGate operation.
---

# OwlGate

Follow the project's instructions. For an operation, read only the relevant topic below. Check [operating principles](./principles.md) before dispatch.

- [Setup and scope](./references/setup.md) · [Guide](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#set-up-a-project) · [中文](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.zh-CN.md#接入一个项目)
- [Plan review](./references/plan.md) · [Improve a project](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.md#improve-a-project) · [中文](https://github.com/matrix7095/owlgate/blob/main/docs/guide/agent-workflow.zh-CN.md#改进一个项目)
- [Commit review and disputes](./references/review.md)
- [Delegated decisions](./references/delegation.md)
- [Policy preview, diagnostics and exit codes](./references/troubleshooting.md)

Check the CLI result and exit code. Stop on `NO_CHANGE`, `SCOPE_OWNER_REQUIRED`, exit 3 or the limit of your authority. For `CONFIRM`, `ASK_OWNER` or `ESCALATE_HUMAN`, follow [owner decisions](./references/owner.md).
