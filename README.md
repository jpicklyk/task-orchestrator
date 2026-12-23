# MCP Task Orchestrator

**Server-enforced workflow discipline for AI agents.** See it at [jpicklyk.github.io/task-orchestrator](https://jpicklyk.github.io/task-orchestrator/).

[![Version](https://img.shields.io/github/v/tag/jpicklyk/task-orchestrator?sort=semver)](https://github.com/jpicklyk/task-orchestrator/releases)
[![CI](https://github.com/jpicklyk/task-orchestrator/actions/workflows/test.yml/badge.svg)](https://github.com/jpicklyk/task-orchestrator/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![MCP Compatible](https://img.shields.io/badge/MCP-Compatible-purple)](https://modelcontextprotocol.io)

## What it is for

There are many skill collections that tell an agent how to write a spec, design, code or test. They do not make it follow your process: the agent decides what to load, and it can skip a step or do them out of order.

Task Orchestrator is an [MCP server](https://modelcontextprotocol.io) that runs **your** process, whether that is Agile, Waterfall or something of your own. You say what each stage requires and which skill does it. The server refuses to move work on until the stage's work item is completed, and names the skill at the moment the stage needs it.

```mermaid
flowchart LR
  Q["queue<br/>skill: requirements<br/>needs: requirements note"] -- "gate" --> W["work<br/>skill: implementation<br/>needs: implementation note"]
  W -- "gate" --> R["review<br/>skill: code review<br/>needs: findings note"]
  R -- "gate" --> D["done"]
```

### Your process is config
Note: The project's skills will help the AI be able to make these for you automatically.  You do not need to know how to build the schemas yourself.

This is a complete workflow for one kind of work. The skill names are yours: use your own skills or any collection's.

```yaml
work_item_schemas:
  feature:
    lifecycle: auto
    notes:
      - key: requirements
        role: queue
        required: true
        description: "What to build and how we know it works."
        skill: "my-requirements-skill"
      - key: implementation
        role: work
        required: true
        description: "What was built and how it was checked."
        skill: "my-tdd-skill"
      - key: findings
        role: review
        required: true
        description: "What the review found."
        skill: "my-review-skill"
```

Each item moves through queue, work, review (when you require one) and done. The rest is yours to set:

| You want | You set |
|---|---|
| Waterfall: each phase finished before the next starts | One item per phase (requirements, design, build, test), each blocking the next |
| Agile: small stories, done one at a time or in parallel | A feature with story items under it, with acceptance criteria required before work starts |
| Different rigor for bugs, features and docs | A schema for each item type |
| Extra checks on risky work | A trait that adds notes, such as a security assessment |

The software delivery, light tracking and knowledge base templates give you a starting point. A gate checks that the note is there, not that it is good: that is what a review stage is for.

### The right skill at the right time

A skill is named only when its stage comes up, so the agent does not carry the whole process in its context. With the Claude Code plugin, you can also give each role its own skills, model and effort, and a subagent in that role is held back until it has loaded its skills.

| | A skill collection alone | With Task Orchestrator |
|---|---|---|
| How to do a step | The skill | The same skill, named by the stage |
| When it is loaded | When the agent thinks of it | When the work reaches the stage |
| Skipping a step | Possible | Refused by the server |
| Order between pieces of work | A suggestion | Dependencies |
| A new session | Starts from the conversation | Reads where each item stands |

### Where you steer

Here is one feature, from idea to release, with the Claude Code plugin and the software delivery template. The agent does the work; the lines marked **you** are where you step in.

```mermaid
flowchart TB
  P["Plan<br/><b>you:</b> I want password reset by email<br/>agent proposes stories, you agree"]
  B["Build<br/>agent builds and tests each story<br/><b>you:</b> decide how long a reset link lasts"]
  R["Review<br/>a separate agent reviews the whole feature"]
  A["Accept<br/><b>you:</b> is this done?"]
  S["Ship<br/>your merge and cleanup steps run"]
  I["Retrospective, automatic<br/>sees review keep finding security gaps in login changes<br/>proposes a security review step<br/><b>you:</b> approve it"]
  P --> B --> R --> A
  A -- "send it back" --> B
  A -- "yes" --> S --> I
  I -. "next feature" .-> P
```

A retrospective proposes a change once the same problem has shown up more than once; nothing changes until you approve it. Small work skips what it does not need. The [field guide](https://jpicklyk.github.io/task-orchestrator/field-guide/) explains [each moment](https://jpicklyk.github.io/task-orchestrator/field-guide/ideas.html) and the rest of the workflow.

## Install

You need [Docker](https://docs.docker.com/get-docker/), running. Podman works too: use `podman` in place of `docker` (see [Running under Podman](current/docs/fleet-deployment.md#running-under-podman)).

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

Without a config file there are no note gates. With the plugin, run `/task-orchestrator:start` in your project and pick a template (in a project set up without one, ask it to apply one); `/task-orchestrator:tune` changes the rules later. Without the plugin, see [Note Schemas](current/docs/integration-guides/note-schemas.md).

## Upgrading from 4.x

Back up the data volume first: once a 5.x server has migrated it, a 4.x server cannot open it. Upgrade the server and the plugins together, following [Upgrading to 5.0](current/docs/upgrading-to-5.md).

## Documentation

- [Website](https://jpicklyk.github.io/task-orchestrator/): what it does, in five moments.
- [Field guide](https://jpicklyk.github.io/task-orchestrator/field-guide/): how the workflow works. For the skills you steer with and how runs and decisions work, read [Core skills](https://jpicklyk.github.io/task-orchestrator/field-guide/core-skills.html) and [Decisions and runs](https://jpicklyk.github.io/task-orchestrator/field-guide/decisions-and-runs.html).
- [Quick Start](current/docs/quick-start.md): setup and a first work item.
- [Getting the Most out of TO](current/docs/getting-the-most.md): when to use it, how to brief it, and where your time counts.
- [All documentation](current/docs/Home.md): workflow, plugin, configuration, API and deployment.
- [Changelog](CHANGELOG.md): release history.
- [Contributing](CONTRIBUTING.md): developer setup, technical stack and process.

## License

[MIT License](LICENSE). Free for personal and commercial use.
