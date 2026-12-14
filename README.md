# MCP Task Orchestrator

**Server-enforced workflow discipline for AI agents.**

[![Version](https://img.shields.io/github/v/tag/jpicklyk/task-orchestrator?sort=semver)](https://github.com/jpicklyk/task-orchestrator/releases)
[![CI](https://github.com/jpicklyk/task-orchestrator/actions/workflows/test.yml/badge.svg)](https://github.com/jpicklyk/task-orchestrator/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![MCP Compatible](https://img.shields.io/badge/MCP-Compatible-purple)](https://modelcontextprotocol.io)

## What it is for

An agent's plan lives in its conversation: when the session ends or the context fills up, what was decided and what is left can be lost. And "write a plan first" in a prompt is only a request, which the agent can skip.

Task Orchestrator is an [MCP server](https://modelcontextprotocol.io) that keeps work items, their notes and their order outside the conversation, and can refuse to move an item forward until the notes you require are written.

```mermaid
%%{init: {"flowchart": {"rankSpacing": 25, "nodeSpacing": 25, "padding": 8}}}%%
flowchart TB
  subgraph without["Without it"]
    direction LR
    a1["Session 1<br/>has the plan"] -- "ends" --> a2["Session 2<br/>starts blank"]
  end
  subgraph with["With Task Orchestrator"]
    direction TB
    b1["Session 1"] -- "writes" --> s[("Server keeps items,<br/>notes and order,<br/>enforces your gates")]
    s -- "reads" --> b2["Session 2<br/>carries on"]
  end
  without ~~~ with
```

### A gate

A gate is a check your config sets: an item cannot move on until its required notes are written ([turn on gates](#turn-on-gates)). Here, one item needs a plan note, then a work note:

```mermaid
%%{init: {"sequence": {"width": 90}}}%%
sequenceDiagram
  participant A as Agent
  participant S as Server
  Note over A,S: item in queue
  A->>S: start
  S--xA: refused: no plan note
  A->>S: writes the plan
  A->>S: start
  S-->>A: now in work
  A->>S: start
  S--xA: refused: no work note
  A->>S: writes what it did
  A->>S: start
  S-->>A: moves on
```

### Where you steer

With the Claude Code plugin, the agent does the work and you step in at five moments. Say, for example:

```mermaid
flowchart TB
  I["Intend<br/>I want password reset by email"] --> D["Decide<br/>what needs me?"]
  D --> E["Evaluate<br/>is this done?"]
  E --> A["Adapt<br/>this gate is too strict"]
  E --> S["Ship<br/>follows your acceptance"]
  A --> I
```

It is not a fixed order: use the ones the work needs. The [field guide](https://jpicklyk.github.io/task-orchestrator/field-guide/) explains [each moment](https://jpicklyk.github.io/task-orchestrator/field-guide/ideas.html) and the rest of the workflow.

## Install

This page describes Task Orchestrator 5.0; the released install may still be 4.x, where some of what is described here is missing.

You need [Docker](https://docs.docker.com/get-docker/), running.

### Claude Code

Start the server once from a terminal. It keeps running and serves all your projects:

```bash
docker run -d --name mcp-task-orchestrator-http --restart unless-stopped -v mcp-task-data:/app/data -e MCP_TRANSPORT=http -e API_ENABLED=true -e API_AUTH_MODE=none -e API_ALLOW_UNAUTHENTICATED=true -p 127.0.0.1:3001:3001 ghcr.io/jpicklyk/task-orchestrator:latest
```

> **Security warning:** this command starts the server without authentication. Anyone who can reach the port can read, change and delete everything. Keep it published on `127.0.0.1` only. To share it over a network, turn on authentication first: see [Fleet Deployment](current/docs/fleet-deployment.md).

If you registered the server over stdio before, [remove the old entries](current/docs/quick-start.md#step-2-start-and-register-the-server) first: they override this one.

Then register it with Claude Code:

```bash
claude mcp add --transport http --scope user mcp-task-orchestrator http://localhost:3001/mcp
```

Then add the plugin inside Claude Code:

```
/plugin marketplace add jpicklyk/task-orchestrator#stable
/plugin install task-orchestrator@task-orchestrator-marketplace
```

That is the core plugin. An optional engineering plugin adds method skills:

```
/plugin install task-orchestrator-engineering@task-orchestrator-marketplace
```

Restart Claude Code. The [Quick Start](current/docs/quick-start.md) walks through the same steps and your first work item.

For something lighter, the [stage kernel](claude-plugins/stage-kernel/README.md) is an experimental, opt-in alternative to the core plugin.

### Other MCP clients

The server works without the plugin. See [Bare MCP](current/docs/integration-guides/bare-mcp.md).

## Turn on gates

Without a config file there are no note gates. With the plugin, run `/task-orchestrator:start` in your project and pick a template (in a project set up without one, ask it to apply one); `/task-orchestrator:manage-schemas` changes the rules later. Without the plugin, see [Note Schemas](current/docs/integration-guides/note-schemas.md).

## Upgrading from 4.x

Back up the data volume first: once a 5.x server has migrated it, a 4.x server cannot open it. Upgrade the server and the plugins together, following [Upgrading to 5.0](current/docs/upgrading-to-5.md).

## Documentation

- [Field guide](https://jpicklyk.github.io/task-orchestrator/field-guide/): how the workflow works.
- [Quick Start](current/docs/quick-start.md): setup and a first work item.
- [All documentation](current/docs/Home.md): workflow, plugin, configuration, API and deployment.
- [Changelog](CHANGELOG.md): release history.
- [Contributing](CONTRIBUTING.md): developer setup, technical stack and process.

## License

[MIT License](LICENSE). Free for personal and commercial use.
