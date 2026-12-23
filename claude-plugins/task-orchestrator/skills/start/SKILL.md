---
name: start
description: "Gets Task Orchestrator working here: sees what this session is connected to, reads whether a project or personal root is set up, and routes setup to init, configure-server or adopt-project-scope, or says what is in place and what to do next. Use when the user says: set up task orchestrator, get started, onboard me, first time setup, install task orchestrator, connect or reconfigure the server, initialise this project, set up a knowledge base, set up a personal root, adopt an existing database into project scope, or when a session notice says Task Orchestrator is not set up. Load it first, before any Task Orchestrator call, also when other Task Orchestrator skills are loaded. Not for: how something works or a tutorial on it (learn), changing the process (tune), status or what needs me (work-summary), planning or building work (shape), Claude Code's own /init."
argument-hint: "[--user] [--no-director] [project name] [--dry-run]"
---

# Start

The front door to setup: find out what is here, then hand over to the skill that does the work. Call shapes are in [`_generated/call-shapes.md`](../_generated/call-shapes.md); ids below are 8-hex shorts.

## Rules

- **Write nothing.** No item, note, config push, rule or file. The skill you route to does the writing, under its own confirmations, which stand.
- **Do not repeat the routed skill's steps.** Never edit an MCP entry, run a container or create a root from here.
- **Ask only what routing needs**, such as project or personal root when the request could mean either.
- **A missing tool, profile or server is said and routed**, never reached another way: no REST call, shell command or config file stands in for it.

## Director mode

When the session context says this session is in director mode, setup cannot run there. Say so, say to run `/task-orchestrator:director off` and ask again, and stop.

## 1. Connection

Decide it from the tools this session can call, before any read:

| Tools | Connection |
|---|---|
| no Task Orchestrator tools | no server |
| `docs_read` and no `advance` | **knowledge connection** (no phases, `config` or `runs_read`; this is not an old server) |
| `advance` and no `runs_read` | a 3.x server: go to [Route](#3-route) |
| otherwise | orchestration |

A read that fails to connect also means no server: say so and go to [Route](#3-route).

## 2. State

Read it before you route, also when the request already names the target (a personal root, a server change). Only a missing, unreachable or 3.x server skips it.

The session context comes first: a `## Setup Status` section means not set up; `## Project Scope` or `## Personal Scope` names the config and the rootId. With neither, read `project.rootId` from `.taskorchestrator/config.yaml` in the checkout; none means not set up.

**Set up:** read the root.

```to-call
{"tool": "items_read", "select": "get", "args": {"itemId": "9f3a1c22"}}
```

`not_found` means the recorded root is not on this server: say so and route to init. On orchestration, also read the applied template, `extensions.claude-code.template` in the stored document (none recorded is an answer):

```to-call
{"tool": "config", "op": "get", "args": {"rootId": "9f3a1c22"}}
```

Two things put that config behind:

- Its template's recorded version is lower than that of the shipped file, read from `../manage-schemas/references/templates/`: `software-delivery.yaml` (variant `base`), `software-delivery-engineering.yaml` (`engineering-skills`), `light-tracking.yaml` or `knowledge-base.yaml`.
- It names a dead skill: a `<plugin>:<skill>` name whose plugin has other skills available in this session while this one is not. A served rule key, or a name from a plugin that is not installed, is not dead.

**Not set up:** look for work that has no project anchor. Read the anchors, ignoring any tagged `personal-root`:

```to-call
{"tool": "items_read", "select": "list", "args": {"type": "project", "depth": 0}}
```

```to-call
{"tool": "items_read", "select": "overview", "args": {"excludeTerminal": false, "limit": 200}}
```

Follow `page.next` to the last root. The database is **unscoped** when a depth-0 root is not a `project`, not an `agent-observation` item and not a global container (Session Retrospectives, Improvement Proposals, Retrospective Trends).

## 3. Route

Invoke one skill with the Skill tool, passing the user's arguments as `args`. The first row that matches wins:

| Found | Invoke |
|---|---|
| no server, a failed connection, a 3.x server, or a request to run, reconnect or upgrade the server, or change its transport, REST API, published port, config mount (the process-schema floor too), config-sync or allowed hostname | `task-orchestrator:configure-server` |
| a personal root is wanted | `task-orchestrator:init`, `args` `--user` and the rest |
| not set up and the database is unscoped, or the user asks to adopt | `task-orchestrator:adopt-project-scope` |
| not set up (a knowledge base too); only Personal Scope and a project is wanted; or set up and the user asks to finish, repair or re-run setup (a session notice, the director entry, `client.json`, unserved rules, a template for a config that declares no schemas) | `task-orchestrator:init` |
| set up on orchestration, and the user asks for a config upgrade or a newer template version | `task-orchestrator:manage-schemas`, `args` `upgrade` |
| set up, and nothing more is asked | none: see below |

A session notice that names `/task-orchestrator:start` with `--user` asks for the personal root.

## Already set up

Say, in a few lines: the root's name and id, the connection, and the recorded template or that none is recorded. Then name the next step: `/task-orchestrator:learn` for a tour, `/task-orchestrator:shape` to plan the first work, and for a single fix this session does itself one item of the lightest declared type, through `/task-orchestrator:create-item`. When the config is behind, also say how and offer to upgrade it; otherwise say nothing about upgrades. Write nothing, and stop. On a yes, invoke `task-orchestrator:manage-schemas` with `args` `upgrade` through the Skill tool (it has no typed command).
