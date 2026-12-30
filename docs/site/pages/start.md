<!-- Install OwlGate in Orca. Describe the project, agree on permissions and give your agent room to choose what to improve. -->

# Getting started in Orca

[简体中文](./start-zh.md) · [Overview](./index.md)

Pick a project you know. Tell your agent what matters to its users and what it can do on your behalf. In the example below the agent can open a pull request. You keep the decision to merge.

**No Orca yet?** [Start with read-only research](./index.md#explore). You can do that with an agent you already use.

## Install on the host you use

You need Node.js 24+, Orca 1.4.292+ and a coding agent such as Claude Code, Codex or Antigravity configured in Orca. OpenCode and Pi work too. In a terminal, run the [plugin](https://orca.dev/plugins/matrix7095/owlgate) installer.

```sh
orca plugin install matrix7095/owlgate
```

Check the source, permissions and fingerprint. Only approve the plugin if you trust it. Press `Mod+Alt+G`. Choose **Install CLI** if prompted, then **Settings → Host & System → Agent Setup → Install all**.

## Give your agent a starting point

**First, agree on the scope.** Start a new agent session in your repository. Paste the following message into the chat.

```text
Use the owlgate skill to set up OwlGate in this project.
```

Expect the agent to read the project and reuse the current scope or propose one. It should wait for your agreement before writing. [What setup changes](./setup.md).

**Let the agent choose the work.** Once you’ve agreed on the scope, you can hand over a task like this.

```text
Improve this project with OwlGate. Follow a task your users do often. Check recent upstream changes and how others solve the same problem. Follow the project's review process. Stop at a reviewed pull request, or tell me why you would leave things as they are.
```

If there’s a change, check the review for its latest commit. If the agent stopped, [see what the answer means](./agents.md#read-the-answer).

<a id="set-a-goal"></a>

## Have a specific outcome in mind?

You can also tell the agent what you want to be easier. Your requests get the same review as ideas the agent finds on its own.

> When a build fails, I want to find the failed step from the report without searching the logs. Check what the current tools already provide. You can change the report. Leave retries alone. Follow the project’s review process and leave the pull request for me to merge.

When you or your scheduler starts another round, [check the previous result first](./improve.md#a-promise-to-look-again).

## Check the current review policy

With the CLI installed, run this in your checkout. It may query Orca, but starts no review and publishes no status.

```sh
owlgate policy test --explain
```

Look for the matched rule and possible reviewers. A real commit still needs its own review under the project’s policy.

<a id="orca-plugin-panel"></a>

## Orca sidebar

Open **Worktree** for a finding, **Project** to compare branches or **Host** for cases that need you. [Who reviews a change?](./models.md) · [Read the report](./report.md).

**Example data.** fmtconv only converts formats. Its Rust rewrite went ahead without a question. A small flag that picks fields out of JSON would make it a different tool, so that decision stays with you.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../media/decision-en-dark.png">
  <img src="../../media/decision-en-light.png" width="480" alt="Example sidebar. Should fmtconv also pick fields out of JSON?">
</picture>

**Prefer the CLI?** Reviews still use Orca. Install the CLI and the agent instructions on the intended host.

```sh
npm install -g owlgate
owlgate guidance install
```
