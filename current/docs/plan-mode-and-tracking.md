# Plan Mode and Tracking

How a plan Claude writes in plan mode and the work items on the board fit together, with the Claude Code plugin installed. The plan and the items are not duplicates: each keeps what the other does not.

- **The plan file holds the design.** In plan mode Claude explores the code and writes the approach to a markdown file: what to build and how.
- **The board holds execution state.** The items record who is on each unit of work, what is blocked, what is done and what comes next, across sessions. The plan says the approach; the board says where you left off.

## From plan to items

1. **You enter plan mode.** Before it starts, the plugin has Claude read the work already tracked and the note schemas, so the plan accounts for open work instead of repeating it, and for the notes each phase will ask for.
2. **Claude writes the plan and you approve it.** The plan is a document on disk. When the plugin can reach the server's REST API, it also stores the approved plan as a plan document on your project root, so the items can quote its sections instead of retyping them.
3. **The plugin runs a post-plan step.** Claude creates the items from the plan: one tree per parent, with dependency edges and the queue notes the schema requires. It checks that every item exists before going on.
4. **The project's `plan_approval` setting says what happens next.** It is read from `extensions.claude-code.plan_approval` in `.taskorchestrator/config.yaml` (see the [config format reference](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md)); an absent or unknown value is `dispatch`.

   | `plan_approval` | After the items exist |
   |---|---|
   | `materialize` | Claude reports the items and stops. Nothing is started and no agent is dispatched. |
   | `inline` | This session builds the items itself, in dependency order, through their phases. A seat that judges the work stays a separate agent. |
   | `dispatch` | Agents build the items. |

5. **Progress is a phase transition.** An item is started, filled with the notes its phase requires and completed, and `items_read` `context` shows what is done and what is not.

The plugin hooks add this guidance to the session on their own; with steering `off`, or on a knowledge connection, they stay silent. The calls themselves are in the [Workflow Guide](workflow-guide.md), the settings in the [Config Reference](config-reference.md), and the plugin's commands in [Plugin: Skills and Hooks](integration-guides/plugin-skills-hooks.md).
