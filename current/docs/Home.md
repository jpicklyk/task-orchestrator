# MCP Task Orchestrator

MCP Task Orchestrator is an open-source MCP server that gives AI agents persistent, structured task tracking across sessions: a graph of work items with notes and dependency edges, a role-based workflow, and note schemas that gate each phase.

Start with the [Field Guide](https://jpicklyk.github.io/task-orchestrator/field-guide/), a short guide to how the workflow works, then the [Quick Start](quick-start.md) to install it.

## Documentation

| Guide | Read it to |
|-------|------------|
| [Quick Start](quick-start.md) | Install the server and the plugin, and create a first item |
| [Getting the Most out of TO](getting-the-most.md) | Decide when to use it, how to brief it, and where your time counts |
| [Bare MCP](integration-guides/bare-mcp.md) | Use the tools from any MCP client, without the plugin |
| [Workflow Guide](workflow-guide.md) | Learn how the calls fit together: roles, notes, dependencies, runs and decisions |
| [Plan Mode and Tracking](plan-mode-and-tracking.md) | See how an approved plan becomes items on the board, and what `plan_approval` does next |
| [Note Schemas](integration-guides/note-schemas.md) | Gate each phase on the notes an agent must write |
| [Reporting](reporting.md) | Pick the `report` select that answers your question |
| [Plugin: Skills and Hooks](integration-guides/plugin-skills-hooks.md) | Install the Claude Code plugin and find its commands |
| [API Reference](api-reference.md) | Look up a tool, select or op, its fields and its errors |
| [Config Reference](config-reference.md) | Look up what a config key means and who owns it |
| [Fleet Deployment](fleet-deployment.md) | Run the server for several agents or hosts: auth, environment variables, upgrades |
| [Upgrading to 5.0](upgrading-to-5.md) | Move a server, its plugins and its config from 4.x, and go back |

## Links

- [GitHub Repository](https://github.com/jpicklyk/task-orchestrator)
- [Container Registry (ghcr.io)](https://github.com/jpicklyk/task-orchestrator/pkgs/container/task-orchestrator)
- [Changelog](https://github.com/jpicklyk/task-orchestrator/blob/main/CHANGELOG.md)
