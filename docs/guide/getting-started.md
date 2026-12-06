# Getting Started

`owlgate` is designed for zero-configuration onboarding (`< 60 s` to your first verified run, G1).

## Prerequisites

- **Node.js `>= 24.0.0`** (Orca bundles Node `24.x` with native `node:sqlite` WAL support).
- **Git `>= 2.30`**.
- **Optional**: Orca `>= 1.4.290` for the right-sidebar cockpit plugin and multi-host synchronization; headless CLI mode works without Orca.

## 1. Initialize a Repository

```sh
cd /path/to/your-repo
owlgate init --json
```

`init` automatically:
1. Detects installed agents & models from Orca (or degrades safely in single-vendor / headless setups with a warning).
2. Reads your system timezone and enables the `balanced-overnight` preset (`23:00–09:00`).
3. Detects default branch, dependency setup command (`npm ci`, `pnpm install --frozen-lockfile`, `uv sync`), and preflight test commands.
4. Initializes `~/.local/state/owlgate/ledger.v1.sqlite` (WAL mode) and generates a `0600` per-repository HMAC signing key under `~/.config/owlgate/keys/`.
5. Installs a 1-line POSIX `pre-push` hook (or appends to `lefthook.yml`) and adds `.owlgate/` to `.git/info/exclude`.
6. Detects your forge (`github`, `gitlab`, `gitea`, or `generic-git`) and prints a `forge protect --dry-run` preview.

## 1b. Choose Review Models (user-wide)

Model chains and the overnight window are user-wide settings in `~/.config/owlgate/settings.json`; they apply to every repo on the host and win over `.owlgate/config.json`. Set them in the cockpit `模型` tab, or from the CLI:

```sh
owlgate config set --roles-json '{"reviewer":{"agent":"codex","model":"gpt-5.5","effort":"xhigh","crossFamily":true,"fallbacks":[{"agent":"claude","model":"claude-opus-5-5","effort":"high"}]}}'
```

Each role tries its chain in order (primary, then `fallbacks`). With `crossFamily: true`, entries whose model family differs from the author are tried first, keeping their order. A role with no chain falls back to automatic catalog selection. The gate `preset` is not user-wide: it stays in each repo's `.owlgate/config.json`. A `models.externalRouterCommand` in `settings.json` runs for every repo on the host.

## 2. Check Environment Health

```sh
owlgate doctor --json
```

Verify Node version, Orca compatibility, key file permissions (`0600`), actively probed defense tier (`server` / `receive` / `detect`), and `afk-autopilot` unlock progress.

## 3. Run Your First Gate Review

```sh
git checkout -b feat/my-change
# ... make edits and commit ...
owlgate submit --json
```

- Identical `git patch-id --stable` after a clean rebase reuses the prior verdict (`intensity: "reuse"`).
- Changes that hit an L2 rule stop with `L2_REQUIRES_HUMAN`; after user review and explicit authorization, sign with `owlgate attest --manual --sha <sha> --reason <text>` (`--sha` defaults to `HEAD`, and `submit --pr` prints the PR commit to use; works non-interactively outside `OWLGATE_ACTIVE=1` gate workers). The stop is listed by `owlgate status` as an escalated run.
- Plain `.md`/`.txt`/`.rst` changes run preflight only (`intensity: "skip_preflight_only"`). Agent instruction files (`prompts/`, `skills/`, `.github/`, `CLAUDE.md`, `AGENTS.md`, `SKILL.md`, ...) are always reviewed.
- Blocking P0/P1 findings with `repro` are empirically re-run on both `base` and `head` inside `.owlgate/pool/{a,b}` (`INV-15`). A finding that cannot be verified (timeout, environment error, flaky head runs, or missing evidence) escalates to a human; it never turns into an approval.
- On `APPROVED` or `WAIVE_AND_MERGE`, a signed annotated tag `refs/tags/owlgate/attest/<head_sha>` is written and verified on push.

## 4. Enable Server-Side Enforcement

```sh
owlgate forge protect --dry-run --json
```

Follow the platform-specific instructions in [docs/guide/forges.md](forges.md) to configure branch protection or `pre-receive`.
