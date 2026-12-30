<!-- OwlGate is an Orca plugin for autonomous coding agents. Plan review checks project scope. Independent code review checks the commit. You decide what the project takes on. -->

# You set the direction. Agents make the improvements.

[简体中文](./index-zh.md)

If I have to spot every opportunity and write a ticket before my agent can act, the project still moves at the speed of my spare time.

I want my agent to work out what to improve next. My worry is that each change can make sense on its own, and six months later I barely recognize the project.

**That’s why my requests get reviewed too.** OwlGate checks plans against the project’s purpose and brings in another agent to review the code. New responsibilities are my call.

[Get Started](./start.md) · [How It Works](#how-it-works)

<a id="why-owlgate"></a>

## Imagine you run a noodle shop

You set one goal for lunch. Everyone should have a hot bowl of noodles within ten minutes of walking in.

A staff member notices the bowls are ready, but the line to order blocks pickup. After visiting a few busy shops, they suggest opening another window.

The manager spots an empty stretch of counter. “Let’s move the pickup sign there.” The team makes the change. At lunch, a colleague checks the wait and watches for mix-ups.

## Two bowls or a delivery service?

One day you ask someone to take two bowls next door. The next morning, a staff member wants to print “We deliver” on the menu. The manager checks with you first. Are we taking delivery orders every day? Who’s going out during the lunch rush?

**You own the shop. The coding agent works the counter. OwlGate plays the manager’s part in reviewing changes.** Nobody needs your permission to move a sign. You decide whether to start a delivery service.

<a id="how-it-works"></a>

## How OwlGate works

Your requests and your agent’s ideas go through the same review. The agreement stays in the project even when you change tools or models.

### Agree on what the project does

Once you agree, the agent records the [project scope](./scope.md) under `Project Scope` in the root `AGENTS.md`. OwlGate reads the copy on the default branch. If a change rewrites the scope, the original agreement still applies to that review.

### Check the plan before coding

The agent runs `owlgate oracle plan <plan-file.md>`. Oracle, the [plan reviewer](./plan.md), looks for a simpler way to get the same result. If upkeep outweighs the benefit, the work can stop here. You decide whether to take on new responsibilities.

### Bring in a second agent

After committing, the author runs `owlgate review`. OwlGate asks another agent in Orca to [review the commit](./review.md). If the reviewer finds a defect, the author gets the evidence, fixes the code and asks for another review.

<a id="explore"></a>

## What if everything works?

Start the next round by checking whether the previous change helped. Then follow a task that goes smoothly. Could the user skip a step entirely? Look at new tools, recent SDK releases and how other open source projects handle it. What’s possible today that wasn’t when you started?

You or your scheduler start each round. An external agent researches and implements the change. You can step in at any time. The local push check is a reminder. Agents still need to follow the agreed workflow.

[Get started](./start.md) · [For agents](./agents.md) · [Browse commands](./cli.md)

### Explore without installing

Replace `<repository URL>` with the repository address. Send the whole prompt to an agent that can read it. [These instructions](https://github.com/matrix7095/owlgate/blob/main/skills/project-improve/SKILL.md) authorize research only. The results stay in the conversation.

```text
Read https://raw.githubusercontent.com/matrix7095/owlgate/main/skills/project-improve/SKILL.md
Study <repository URL> read-only. If we built it today for the same users, what could they do for the first time, or stop doing? Check a real workflow, past decisions and recent work elsewhere. Give me the revision, evidence and open questions here. Do not edit, post, schedule or delegate.
```
