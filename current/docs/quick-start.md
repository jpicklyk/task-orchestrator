# Quick Start

This guide runs the server, adds the Claude Code plugin and creates a first work item. The server is one long-running
HTTP container that serves all your projects. To change how it runs, run `/task-orchestrator:start` and say what to
change; [Fleet Deployment](fleet-deployment.md) lists the settings.

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/), running (or [Podman](https://podman.io/docs/installation): use `podman` in place of `docker` in every command below; see [Running under Podman](fleet-deployment.md#running-under-podman))
- [Claude Code](https://claude.ai/code) or another MCP client

## Step 1: Pull the image

```bash
docker pull ghcr.io/jpicklyk/task-orchestrator:latest
```

## Step 2: Start and register the server

Start the server once from a terminal:

```bash
docker run -d --name mcp-task-orchestrator-http --restart unless-stopped -v mcp-task-data:/app/data -e MCP_TRANSPORT=http -e API_ENABLED=true -e API_AUTH_MODE=none -e API_ALLOW_UNAUTHENTICATED=true -p 127.0.0.1:3001:3001 ghcr.io/jpicklyk/task-orchestrator:latest
```

> **Security warning:** this command starts the server without authentication. Anyone who can reach the port can read, change and delete everything. Keep it published on `127.0.0.1` only. To share it over a network, turn on authentication first: see [Fleet Deployment](fleet-deployment.md).

The `mcp-task-data` volume keeps the database when the container is replaced. If you registered the server over stdio
before, remove that entry in each project where you added it, because a local entry, or one in the project's
`.mcp.json`, overrides the one below. Run whichever applies:

```bash
claude mcp remove mcp-task-orchestrator -s local
claude mcp remove mcp-task-orchestrator -s project
```

Remove a stdio director entry too (`claude mcp remove mcp-task-orchestrator-director`);
setup leaves an existing one in place.

Then register the server with Claude Code:

```bash
claude mcp add --transport http --scope user mcp-task-orchestrator http://localhost:3001/mcp
```

To share the registration with a team, or to use another MCP client, see
[Bare MCP](integration-guides/bare-mcp.md).

## Step 3: Verify the connection

Restart Claude Code and run `/mcp`. `mcp-task-orchestrator` should be listed as connected. If it is not, check that
`docker ps` lists `mcp-task-orchestrator-http` as up, that `docker exec mcp-task-orchestrator-http test -f /tmp/mcp-task-orchestrator.ready` succeeds, and read `docker logs mcp-task-orchestrator-http`.

## Step 4: Install the plugin

The plugin is optional, but in Claude Code it supplies the workflow: session context, plan-mode integration,
delegation and the `/task-orchestrator:*` commands.

```
/plugin marketplace add jpicklyk/task-orchestrator#stable
/plugin install task-orchestrator@task-orchestrator-marketplace
```

The engineering method skills that the recommended seat lists name are a second, optional plugin:

```
/plugin install task-orchestrator-engineering@task-orchestrator-marketplace
```

Restart Claude Code, then run `/task-orchestrator:start` in your project. It hands over to setup, which creates the
project's root item, writes `.taskorchestrator/config.yaml`, applies the template you pick and sets up the director
entry used to answer decisions (with the user-scope registration above, it prints the command for you to run). Run
`/task-orchestrator:start --user` once for a personal root that serves every directory with no project config. The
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
