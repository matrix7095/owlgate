<!-- OwlGate lets coding agents keep improving your project on their own. This Orca plugin checks plans against project scope and has a second agent review the code. You decide what the project takes on. -->

# You set the direction. Agents make the improvements.

[简体中文](./index-zh.md)

Let a coding agent improve a project on its own and two things tend to go wrong. Features pile up until the project is no longer the one you set out to build. And nobody but the author reads the code.

OwlGate lets coding agents keep improving your project on their own without changing what the project is. It is an open source plugin for [Orca](https://orca.dev/), the agent development environment. It checks each plan against the project’s scope, whether the idea came from you or an agent, and a second agent independently reviews the committed code.

Changes that serve the project’s goal go ahead without you, large or small. When a change would give the project a new job, OwlGate stops and asks you.

```sh
orca plugin install matrix7095/owlgate
```

[Get Started](./start.md) · [How It Works](#how-it-works) · [Try without Orca](#explore)

<a id="why-owlgate"></a>

## A new kitchen or a delivery service?

You run a noodle shop. The goal is lunch on the table within ten minutes. To serve faster, the staff rearrange the whole kitchen. It is a big change, but the shop is still the same shop, so nobody needs to ask you.

Then someone suggests taking delivery orders. It only means answering a few more calls, but the shop now runs a second business and has to staff deliveries through every lunch rush. That decision is yours.

## The same question in a repository

fmtconv is a small tool that only converts formats. Last week the agent rewrote its core from Python to Rust. That was thousands of lines, and nobody asked you, because the tool still only converts. This week the agent wants a `--pick` flag that pulls fields out of JSON. It is about 40 lines, and OwlGate stops to ask you.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../media/decision-en-dark.png">
  <img src="../../media/decision-en-light.png" width="480" alt="Example OwlGate sidebar in Orca. Should fmtconv also pick fields out of JSON? Two options with a recommendation, and the answer goes back to the agent.">
</picture>

**The question OwlGate asks is whether the project is turning into something else. The size of the change does not come into it.** Example data.

<a id="how-it-works"></a>

## How OwlGate works

The project keeps its scope and review process in the repository, so the agreement survives a change of model or tool. You can start a round yourself or step in at any time.

### Agree on what the project does

Once you agree, the agent records the [project scope](./scope.md) under `Project Scope` in the root `AGENTS.md`. OwlGate reads the copy on the default branch. A plan that rewrites the scope is still judged against the version you agreed to.

### Check the plan before coding

The agent runs `owlgate oracle plan <plan-file.md>`. Oracle, the [plan reviewer](./plan.md), looks for a simpler way to get the same result. If upkeep would outweigh the benefit, the answer can be “leave it alone”.

### Bring in a second agent

After committing, the author runs `owlgate review`. OwlGate asks another agent to [review the commit](./review.md). The author fixes what the evidence shows and asks again. Agents follow this process by agreement: the local push check only sends a reminder.

<a id="explore"></a>

<a id="what-if-everything-works"></a>

## How agents find the next improvement

This is how we run OwlGate on itself. The project-improve skill, plan review and code review come with OwlGate. Orca provides the schedule and the Orca bot. The intervals are our own settings. [See schedules and prompts ›](./improve.md#scheduled-handoff)

What we are after is a project that keeps getting better as agents become more capable and as community practice and frameworks move on, with no owner stepping in. The Rust rewrite above is that kind of change. Today the project-improve skill looks for such opportunities in SDK updates and open source projects. Whether this holds up unattended over months is still to be shown.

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

<a id="fit"></a>

## When OwlGate fits

| You want | A good fit |
| --- | --- |
| Agents that keep improving a project while you keep its direction | OwlGate |
| A second opinion on one diff | A review plugin is lighter. OwlGate adds the question of whether the change belongs in the project. |
| A written spec before every feature | A spec-driven toolkit such as Spec Kit or OpenSpec |
| A loop that pushes one measurable number | A goal-driven loop. OwlGate judges against a written scope, with no score. |

Today OwlGate runs inside Orca with Claude Code, Codex or Antigravity. [See what works today](https://github.com/matrix7095/owlgate#what-you-can-use-today).
