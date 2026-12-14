# MCP Task Orchestrator

**Server-enforced workflow discipline for AI agents.**

[![Version](https://img.shields.io/github/v/tag/jpicklyk/task-orchestrator?sort=semver)](https://github.com/jpicklyk/task-orchestrator/releases)
[![CI](https://github.com/jpicklyk/task-orchestrator/actions/workflows/test.yml/badge.svg)](https://github.com/jpicklyk/task-orchestrator/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![MCP Compatible](https://img.shields.io/badge/MCP-Compatible-purple)](https://modelcontextprotocol.io)

## What it is for

Task Orchestrator is an [MCP server](https://modelcontextprotocol.io) that keeps your AI agent's work items, notes and dependencies between sessions, and can refuse to move work forward until the notes you require are written.

For example, you ask for a feature. The agent breaks it down into items and records which must finish first. If your rules call for a plan before building, the server blocks the start of an item until its plan is written. Tomorrow, a new session reads where things stand instead of asking you again.

New to it? Read the [field guide](https://jpicklyk.github.io/task-orchestrator/field-guide/) to learn the workflow.

## Install

This page describes Task Orchestrator 5.0; the released install may still be 4.x, where some of what is described here is missing.

You need [Docker](https://docs.docker.com/get-docker/), running.

### Claude Code

Register the server from a terminal:

```bash
claude mcp add-json mcp-task-orchestrator '{"command":"docker","args":["run","--rm","-i","-v","mcp-task-data:/app/data","ghcr.io/jpicklyk/task-orchestrator:latest"]}'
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

Without a config file there are no note gates. With the plugin, run `/task-orchestrator:init` in your project and pick a template; `/task-orchestrator:manage-schemas` changes the rules later. Without the plugin, see [Note Schemas](current/docs/integration-guides/note-schemas.md).

## Several projects

Run one shared HTTP server instead of a container per session:

```bash
docker run -d --name mcp-task-orchestrator-http --restart unless-stopped -v mcp-task-data:/app/data -e MCP_TRANSPORT=http -e API_ENABLED=true -e API_AUTH_MODE=none -e API_ALLOW_UNAUTHENTICATED=true -p 127.0.0.1:3001:3001 ghcr.io/jpicklyk/task-orchestrator:latest
```

> **Security warning:** this command starts the server without authentication. Anyone who can reach the port can read, change and delete everything. Keep it published on `127.0.0.1` only. To share it over a network, turn on authentication first: see [Fleet Deployment](current/docs/fleet-deployment.md).

Then point your client at `http://localhost:3001/mcp`. In Claude Code, `/task-orchestrator:configure-server` walks you through this setup.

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
