# Plugin: Skills and Hooks

The Claude Code plugin drives the server for you through hooks and `/task-orchestrator:*` commands. The plugin's
[`hooks/README.md`](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/hooks/README.md) describes the hooks, and each skill's
`SKILL.md` describes the skill.

## Installation

```
/plugin marketplace add jpicklyk/task-orchestrator#stable
/plugin install task-orchestrator@task-orchestrator-marketplace
/plugin install task-orchestrator-engineering@task-orchestrator-marketplace
```

The second plugin is optional: it holds the engineering method skills that the recommended seat lists name. Leave it
out if you have your own method.

Restart Claude Code, then run `/task-orchestrator:start` in your project.

### Release channels

The `#<ref>` after the repository picks what the marketplace follows. Relative plugin sources resolve inside
that checkout, so the ref decides the plugin version too.

| Add | Follows | Use it for |
|-----|---------|-----------|
| `jpicklyk/task-orchestrator#stable` | The latest stable release; the branch moves forward with each one | Everyone, by default |
| `jpicklyk/task-orchestrator#v5.0.0` | That release only | Pinning an exact version, or rolling back |
| `jpicklyk/task-orchestrator#v5.0.0-rc.1` | A release candidate | Trying a large release before it is stable |
| `jpicklyk/task-orchestrator` | `main`, unreleased work | Contributors; expect breakage |

Third-party marketplaces do not auto-update, so you upgrade on purpose: `/plugin marketplace update
task-orchestrator-marketplace`, then `/plugin update task-orchestrator@task-orchestrator-marketplace` (and the same for
`task-orchestrator-engineering`). A marketplace name registers once, so switching channels means
`/plugin marketplace remove task-orchestrator-marketplace` and an add at the new ref. The server image tags follow the
same names: `X.Y.Z` pins, `X.Y` and `X` follow a line, `latest` is the newest stable release, and `X.Y.Z-rc.N` is a candidate.

### Compatibility with the server

The plugin and the server share a major version. The 4.x plugin needs a 4.x server whose
`GET /.well-known/mcp-task-orchestrator.json` lists the `seats` feature.

| Plugin | Server | Result |
|--------|--------|--------|
| 5.x | 5.x | Supported: see [Upgrading to 5.0](../upgrading-to-5.md). |
| 5.x | 4.x or older | Not supported. |
| 4.x | 4.x with `seats` | Supported. The work-summary Runs section and the director Dashboard also need the server to serve `report` select `board`. |
| 4.x | 3.x, or 4.x without `seats` | Not supported; the plugin warns at session start. |
| 3.x | 3.x | Supported (the `release/3.x` line). |
| 3.x | 4.x | Not supported: every 3.x call shape is gone. |

To stay on a 3.x server, install the plugin from a checkout of `release/3.x`: remove the 4.x marketplace first
(`/plugin marketplace remove task-orchestrator-marketplace`, since both lines use that name), then
`/plugin marketplace add <checkout>`. Keep the checkout on `release/3.x`.

### Two MCP entries

Setup, reached through `/task-orchestrator:start`, registers two entries. Both keys contain `task-orchestrator`, because the hooks match on it. On a knowledge connection (its URL ends `/mcp/knowledge`) it registers neither; that profile has no runs or decisions for a director to answer.

| Entry | Profile | Use |
|-------|---------|-----|
| the orchestration entry (for example `mcp-task-orchestrator`) | `orchestration` | Items, notes, dependencies, documents, config, transitions, claims, and the run ops of an orchestrator and its seats |
| `mcp-task-orchestrator-director` | `director` | Answering and acknowledging decisions, pausing and resuming runs; what director mode uses |

A background agent raises a decision on the orchestration entry and never answers one. Pass `--no-director` to skip the second
entry. The profiles are listed in the [API reference](../api-reference.md#tool-profiles).

### Steering

The plugin reads its settings from `extensions.claude-code` in `.taskorchestrator/config.yaml`; the keys and defaults
are in [config-format.md](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md#plugin-settings-extensionsclaude-code).
The one most people change is `steering`:

| Value | Behaviour |
|-------|-----------|
| `workflow` (default) | Claude sizes work, does small fixes inline and delegates larger work to subagents. |
| `schema` | No sizing tiers: each item's note schema alone sets the process. |
| `off` | The orchestration hooks stay silent. |

## Commands

| Command | Use it to |
|---------|-----------|
| `/task-orchestrator:quick-start` | Learn the tools by doing |
| `/task-orchestrator:start` | Set up or connect: a project or personal root (`--user`), the two MCP entries, the server, or adopting an unscoped database |
| `/task-orchestrator:work-summary` | See active work, blockers and what to do next, or the board (what needs you across runs), and hand pending decisions to the director |
| `/task-orchestrator:create-item` | Track a bug, idea or task from the conversation |
| `/task-orchestrator:shape` | Turn an intention into items that can start, or reorder, defer, drop and re-plan existing work |
| `/task-orchestrator:learn` | Ask how something works, what a term means or why an item is blocked; reads its documents from the public repository |
| `/task-orchestrator:accept` | Give the verdict on a finished item: accept it or send it back |
| `/task-orchestrator:tune` | Ask how the process is doing or change it: cost and quality, proposals, gates, reviewers and rules |
| `/task-orchestrator:manage-schemas` | Write, validate and audit note schemas |
| `/task-orchestrator:run-wave` | Run several ready items as one server run, with a seat agent per phase |
| `/task-orchestrator:ralph` | Drain a queue headlessly, one `claude -p` per item |
| `/task-orchestrator:director` | Watch runs and answer decisions from a lean session; `off` leaves |
| `/task-orchestrator:session-retrospective` | Review a finished run and record what to improve |
| `/task-orchestrator:review-retrospectives` | Review the retrospective record and its suggestions |
| `/task-orchestrator:review-proposals` | Accept, reject or defer improvement proposals |
| `/task-orchestrator:audit` | Run the priced deep audit of code, documents or both and fund what it finds. Typed only: a plain request to audit does not load it |
| `/task-orchestrator:auditing-codebase` | Audit code by hand, one scoped pass |
| `/task-orchestrator:auditing-documentation` | Audit a project's documents |

Claude also runs `status-progression`, `dependency-manager` and `batch-complete` on its own when you ask in words, for example "why can't I advance this?", "what blocks this?" or "close out this feature". They are not slash commands, and neither are `init`, `configure-server` and `adopt-project-scope`, which `start` loads.

A director never runs a wave itself: it hands the run to an orchestrator, by default a background
`task-orchestrator:orchestrator` agent. Where that orchestrator can live is described in
[`skills/_shared/coordinator-tiers.md`](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/skills/_shared/coordinator-tiers.md).
