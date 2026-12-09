# Quick Start

This guide installs the server over stdio, adds the Claude Code plugin and creates a first work item. Over stdio the
server runs on demand, one process per client, with no ports to manage.

If you work across several projects, one long-running HTTP server with the REST API is the better setup: each
project's `.taskorchestrator/config.yaml` then reaches it through `config-sync`. After step 4,
`/task-orchestrator:configure-server` sets that up and writes the commands for you; the settings themselves are in
[Fleet Deployment](fleet-deployment.md).

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/), running
- [Claude Code](https://claude.ai/code) or another MCP client

## Step 1: Pull the image

```bash
docker pull ghcr.io/jpicklyk/task-orchestrator:latest
```

## Step 2: Register the server

In Claude Code, run this once in a terminal:

```bash
claude mcp add-json mcp-task-orchestrator '{
  "command": "docker",
  "args": [
    "run", "--rm", "-i",
    "-v", "mcp-task-data:/app/data",
    "ghcr.io/jpicklyk/task-orchestrator:latest"
  ]
}'
```

To share the registration with a team, put the same `mcpServers` entry in the project's `.mcp.json`; other MCP
clients take the same JSON (see [Bare MCP](integration-guides/bare-mcp.md)). The `mcp-task-data` volume keeps the
database across restarts.

Run directly in a terminal, the container appears to hang: `-i` makes it wait for JSON-RPC on stdin, which only an
MCP client sends.

## Step 3: Verify the connection

Restart Claude Code and run `/mcp`. `mcp-task-orchestrator` should be listed as connected. If it is not, check that
Docker is running and that `docker images ghcr.io/jpicklyk/task-orchestrator` lists the image.

## Step 4: Install the plugin

The plugin is optional, but in Claude Code it supplies the workflow: session context, plan-mode integration,
delegation and the `/task-orchestrator:*` commands.

```
/plugin marketplace add https://github.com/jpicklyk/task-orchestrator
/plugin install task-orchestrator@task-orchestrator-marketplace
```

The engineering method skills that the recommended seat lists name are a second, optional plugin:

```
/plugin install task-orchestrator-engineering@task-orchestrator-marketplace
```

Restart Claude Code, then run `/task-orchestrator:init` in your project. It creates the project's root item, writes
`.taskorchestrator/config.yaml`, applies the template you pick and registers the director entry used to answer decisions. Run
`/task-orchestrator:init --user` once for a personal root that serves every directory with no project config. The
commands are listed in [Plugin: Skills and Hooks](integration-guides/plugin-skills-hooks.md).

## Step 5: Your first work item

Tell Claude what you want to build:

```
You: "I want to build user authentication with a database schema,
      API endpoints, and a login UI."
```

With the plugin, Claude plans it, creates a root item with a child per piece of work, wires the dependencies and
starts on what is unblocked. `/task-orchestrator:work-summary` shows where things stand at any time, including at the
start of the next session.

Under the hood these are ordinary tool calls. Every example is the JSON request body of one call: a read tool takes a
`select`, a write tool takes an `ops` array. [Calling the tools](workflow-guide.md#calling-the-tools) explains the
shape once.

```json
{
  "ops": [
    {
      "op": "create_tree",
      "root": { "title": "Authentication system", "type": "feature", "priority": "high" },
      "children": [
        { "ref": "schema", "title": "Database schema", "type": "task" },
        { "ref": "api",    "title": "Auth API endpoints", "type": "task" },
        { "ref": "ui",     "title": "Login UI", "type": "task" },
        { "ref": "tests",  "title": "Integration tests", "type": "task" }
      ],
      "deps": [
        { "from": "api", "to": "tests" },
        { "from": "ui",  "to": "tests" }
      ]
    }
  ]
}
```

Every item names a `type` your config declares. Then:

```json
{ "select": "next" }
```

```json
{ "ops": [ { "op": "transition", "itemId": "3d7e91ab", "trigger": "start" } ] }
```

Any tool answers `{"describe": true}` with its own fields and errors, so you never have to guess a name.

## Next

- [Workflow Guide](workflow-guide.md): roles, notes, dependencies, runs and decisions.
- [Note Schemas](integration-guides/note-schemas.md): make the server require notes at each phase.
- [API Reference](api-reference.md): every tool, select and op.
