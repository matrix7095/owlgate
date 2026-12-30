<!-- OwlGate is an Orca plugin for autonomous coding agents. Plan review checks project scope. Independent code review checks the commit. You decide what the project takes on. -->

# You set the direction. Agents make the improvements.

[简体中文](./index-zh.md)

A one-time request can lead to years of maintenance. Even useful changes can gradually steer a project away from its original purpose.

OwlGate is an open source Orca plugin for autonomous coding agents. It checks plans against the project’s scope, whether the idea came from you or an agent. A second agent independently reviews the committed code.

Agents choose what to improve within the limits you set. **You decide what the project takes on.**

[Get Started](./start.md) · [How It Works](#how-it-works)

<a id="why-owlgate"></a>

## Imagine you run a noodle shop

You set one goal for lunch. Everyone should have a hot bowl of noodles within ten minutes of walking in.

A staff member notices the bowls are ready, but the line to order blocks pickup. After visiting a few busy shops, they suggest opening a second window.

The manager spots some unused counter space and suggests moving pickup there first. A colleague checks wait times and order mix-ups during the lunch rush.

## Two bowls or a delivery service?

One day you ask someone to take two bowls next door. Putting “We deliver” on the menu would mean keeping enough staff on hand to deliver orders even during the lunch rush.

**The agent is the staff member who finds and makes the improvement. OwlGate plays the manager’s role, reviewing the plan and arranging an independent check.** Moving pickup serves your existing goal. You decide whether to offer delivery.

<a id="how-it-works"></a>

## How OwlGate works

The project records its scope and review process in the repository. Agents can follow the same agreement across models and tools.

### Agree on what the project does

Once you agree, the agent records the [project scope](./scope.md) under `Project Scope` in the root `AGENTS.md`. OwlGate reads the copy on the default branch. If a change rewrites the scope, the original agreement still applies to that review.

### Check the plan before coding

The agent runs `owlgate oracle plan <plan-file.md>`. Oracle, the [plan reviewer](./plan.md), looks for a simpler way to get the same result. If upkeep outweighs the benefit, the work can stop here. You decide whether to take on new responsibilities.

### Bring in a second agent

After committing, the author runs `owlgate review`. OwlGate asks another agent in Orca to [review the commit](./review.md). If the reviewer finds a defect, the author gets the evidence, fixes the code and asks for another review.

<a id="explore"></a>

## What if everything works?

Check whether the last change helped, then follow someone through a routine task. Even when everything works, a new SDK might let the user skip a step or replace code the project maintains.

On the OwlGate project, an external agent uses [project-improve](https://github.com/matrix7095/owlgate/blob/main/skills/project-improve/SKILL.md) daily. An authorized writer shares evidence in GitHub Issues. Every ten minutes, an Orca bot checks permissions and work in progress before assigning a task. [See how research reaches the bot](./improve.md#scheduled-handoff).

You can start a round yourself, use an existing scheduler or step in at any time. Agents follow the project’s agreement. The local push check only sends a reminder.

[Get started](./start.md) · [For agents](./agents.md) · [Browse commands](./cli.md)

### Explore without installing

Replace `<repository URL>` with the repository address. Send the prompt to an agent that can read it. This prompt limits the [discovery skill](https://github.com/matrix7095/owlgate/blob/main/skills/project-improve/SKILL.md) to read-only research and keeps findings in the conversation.

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Study <repository URL> read-only. If we built it today for the same users, what could they do for the first time, or stop doing? Check a real workflow, past decisions and recent work elsewhere. Give me the revision, evidence and open questions here. Do not edit, post, schedule or delegate.
```
