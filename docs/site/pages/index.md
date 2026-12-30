<!-- OwlGate lets coding agents keep improving your project on their own. This Orca plugin checks plans against project scope and has a second agent review the code. You decide what the project takes on. -->

# You set the direction. Agents make the improvements.

[简体中文](./index-zh.md)

A one-time request can lead to years of maintenance. Even useful changes can gradually steer a project away from its original purpose.

OwlGate lets coding agents keep improving your project on their own without changing what the project is. It is an open source Orca plugin. It checks each plan against the project’s scope, whether the idea came from you or an agent, and a second agent independently reviews the committed code.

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

The project records its scope and review process in the repository. Agents can follow the same agreement across models and tools. You can start a round yourself or step in at any time.

### Agree on what the project does

Once you agree, the agent records the [project scope](./scope.md) under `Project Scope` in the root `AGENTS.md`. OwlGate reads the copy on the default branch. If a change rewrites the scope, the original agreement still applies to that review.

### Check the plan before coding

The agent runs `owlgate oracle plan <plan-file.md>`. Oracle, the [plan reviewer](./plan.md), looks for a simpler way to get the same result. If upkeep outweighs the benefit, the work can stop here. You decide whether to take on new responsibilities.

### Bring in a second agent

After committing, the author runs `owlgate review`. OwlGate asks another agent to [review the commit](./review.md). The author uses the evidence to fix defects and requests another review. Agents follow the agreed process. The local push check only sends a reminder.

<a id="explore"></a>

<a id="what-if-everything-works"></a>

## How agents find the next improvement

Our Orca bot assigns eligible tasks. Agents research and implement changes. [See schedules and prompts ›](./improve.md#scheduled-handoff)

<picture>
  <source media="(max-width: 60em)" srcset="../../media/discovery-mobile.svg">
  <img src="../../media/discovery.svg" alt="An external agent uses project-improve daily to study user workflows, SDK updates and open source projects. Authorized writers share evidence in GitHub Issues. An Orca bot checks every ten minutes and assigns eligible tasks. Agents implement changes. OwlGate reviews plans and code. The next round checks the result.">
</picture>

[Get started](./start.md) · [For agents](./agents.md) · [Browse commands](./cli.md)

### Explore without installing

Replace `<repository URL>` with the repository address. Send the prompt to an agent that can read it. This prompt limits [project-improve](https://github.com/matrix7095/owlgate/blob/main/skills/project-improve/SKILL.md) to read-only research and keeps findings in the conversation.

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Study <repository URL> read-only. If we built it today for the same users, what could they do for the first time, or stop doing? Check a real workflow, past decisions and recent work elsewhere. Give me the revision, evidence and open questions here. Do not edit, post, schedule or delegate.
```
