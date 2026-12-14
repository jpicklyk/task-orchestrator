# Note Schemas

A note schema makes the server refuse to advance an item until the notes its phase requires are written. Schemas are
optional: an item whose type has no schema advances freely.

## Schemas and notes are separate

- **Schemas** are rules in `.taskorchestrator/config.yaml`, loaded by the server at boot or pushed per project root.
  They say which notes must exist at each phase. They are not attached to items.
- **Notes** are content an agent writes with `notes_write`. A note carries no reference to a schema.
- **They meet only at the gate.** When an `advance` `transition` fires, the server checks the item's notes against its
  schema and rejects the transition with `gate_blocked` if a required note is missing.

## Your first schema

```yaml
work_item_schemas:
  my-feature:
    notes:
      - key: task-scope
        role: queue
        required: true
        description: "What the feature must do."
      - key: implementation-notes
        role: work
        required: true
        description: "How you will build it."
```

An item of `type: my-feature` now needs a `task-scope` note before it leaves queue, and an `implementation-notes` note
before it leaves work. Every key is described in the [config reference](../config-reference.md).

To set how the server gets the file (a read-only mount, or `config-sync` pushing it on save), run
`/task-orchestrator:start` and say which you want; without the plugin, mount the folder as
`/project/.taskorchestrator` and set `AGENT_CONFIG_DIR=/project`. A mounted file is read at boot, so restart the server after editing it.
Mount with an absolute host path: editor placeholders such as `${workspaceFolder}` are not substituted.
When containers share one data volume but mount different folders, the last one to boot wins.

## Guidance

A note entry may carry a `guidance` string: instructions from the schema author to the agent that writes the note.
Responses name the next note by key only (`guidanceKey`); the text is read once with `items_read` `select: "schema"`
and `fields: ["guidance"]`. The protocol is in the [Workflow Guide](../workflow-guide.md#filling-notes).

With the plugin installed, `/task-orchestrator:manage-schemas` writes, validates and audits schemas for you.
