# Bare MCP: the tools from any client

The server works with any MCP client (Claude Code, VS Code, Cursor and others) with no plugin. This page shows the
registration and the handful of calls a session uses most. How a call is shaped (`select` for reads, `ops[]` for
writes, tool profiles, `describe: true`, the response envelope) is in [Calling the tools](../workflow-guide.md#calling-the-tools).

## Setup

The [Quick Start](../quick-start.md) steps 1-3 pull the image, register it and verify the connection. For a client
that takes the standard MCP server format:

```json
{
  "mcpServers": {
    "mcp-task-orchestrator": {
      "command": "docker",
      "args": [
        "run", "--rm", "-i",
        "-v", "mcp-task-data:/app/data",
        "ghcr.io/jpicklyk/task-orchestrator:latest"
      ]
    }
  }
}
```

The `mcp-task-data` volume keeps the SQLite database across container restarts.

## Core calls

Create a feature and its children, wired in sequence, in one call. `type` is required on every item and must be a type
your config declares:

```json
{
  "ops": [
    {
      "op": "create_tree",
      "root": { "title": "Add user search", "type": "feature" },
      "children": [
        { "ref": "design", "title": "Design search API", "type": "task" },
        { "ref": "index",  "title": "Build search index", "type": "task" },
        { "ref": "ui",     "title": "Add search UI", "type": "task" }
      ],
      "deps": [
        { "from": "design", "to": "index" },
        { "from": "index",  "to": "ui" }
      ]
    }
  ]
}
```

Move an item through its roles with `advance` triggers, never by updating the role. `items_read` `context` with an
`itemId` names the notes the phase still needs and the next trigger:

```json
{ "ops": [ { "op": "transition", "itemId": "a1b2c3d4", "trigger": "start" } ] }
```

See what is active, blocked or stalled, and what to pick up next:

```json
{ "select": "context" }
```

```json
{ "select": "next", "parentId": "5b21c0de" }
```

A transition that finishes a blocker lists the items it freed under `unblocked`.

## Conventions worth giving your agent

Without the plugin, nothing reminds an agent how to use the tools. A block like this in the project's agent
instructions (`CLAUDE.md`, `AGENTS.md` or your client's equivalent) covers the usual mistakes:

```markdown
## Task Orchestrator
- Create a feature with its children in one `items_write` `create_tree` call; give every item a declared `type`.
- Change roles only with `advance` `transition`, never with `items_write` `update`.
- Read `items_read` `context` with the item's `itemId` before starting it, and fill the notes it names with `notes_write` `upsert` before advancing.
- At session start, read `items_read` `context` with no `itemId`; when unsure what is next, read `next`.
- Send `{"describe": true}` to any tool when unsure of a field.
```

To make the server enforce the notes instead of trusting the agent, add [Note Schemas](note-schemas.md).
