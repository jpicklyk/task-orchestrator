# Upgrading to 5.0

5.0 is a major release: the server, the `task-orchestrator` plugin and the config format move together. The
plugin and the server share a major version, so upgrade both. What changed, release by release, is in
[CHANGELOG.md](https://github.com/jpicklyk/task-orchestrator/blob/main/CHANGELOG.md) under `## [5.0.0]`; this page is
the order to do it in and how to go back.

## Before you start

- **Back up the data volume.** The server migrates its database forward on first start and refuses a database newer
  than itself, so a 4.x server cannot reopen a volume a 5.x server has migrated. See "Backups" under
  [Database](fleet-deployment.md#database) in the fleet deployment guide.
- **Try a release candidate first if you can.** A candidate is tagged `v5.0.0-rc.N` and published as the image tag
  `5.0.0-rc.N`; add the marketplace at `#v5.0.0-rc.N` (see
  [Release channels](integration-guides/plugin-skills-hooks.md#release-channels)). Candidates never move `latest`,
  `5` or `5.0`.

## Upgrade

1. **Stop every server process** that uses the volume, then start the 5.x image against the same volume:
   `ghcr.io/jpicklyk/task-orchestrator:5.0.0` to pin, or `:5` to follow the 5.x line. The migration turns a run
   still paused by a 4.0.0 token or cost budget into a manual pause and withdraws its pending `run-budget` decision.
   A director or a human ends that pause with `resume`, or ends the run with `close`; until then a `start` under one of
   the run's seat tokens is no longer refused, as under any manual pause. The migration records no events: the run's
   earlier `run.paused` event still reads `budget`, and the withdrawn decision has no `decision.withdrawn` event.

   The migration also renames the run token's seat value from `coordinator` to `orchestrator` wherever it is stored:
   the run's seat rows and the seat recorded on notes and decisions. A run token issued before the upgrade keeps
   working. A client or script that compares a seat from `runs_read` `seats`, a note or decision attribution, or a
   `forbidden` `required` value to `coordinator` now compares it to `orchestrator`. A 4.x member seat named
   `orchestrator`, and what its token wrote, is served as `orchestrator-legacy`. Events and the call log keep the
   value they recorded.

   The migration also leaves one row per `relates_to` pair: where a database holds both an a-to-b and a b-to-a
   `relates_to` row (written before a reverse duplicate was rejected), the row with the later `created_at` is deleted
   (a tie: the larger id) and the relationship survives. `blocks` rows are untouched, and no event is recorded.

   The first start also converts every stored config version (server and per-root, every version) that holds a
   `note_schemas:` section into `work_item_schemas:`, so items pinned to such a version stay readable. Each type's list
   becomes that type's `notes:` with the lifecycle `auto`, as before. The stored YAML text and fingerprint do not
   change. The 5.0 server no longer reads `note_schemas:`: a push or a server config file that carries it is refused
   with the fix (move each type's list under that type's `notes:` key in `work_item_schemas:`), and a server config file
   in that form stops the startup until you change it.
   Upgrade a volume a 3.x server wrote to 4.0.x first: the 5.0 start does not read the 3.x form when it pins items.
2. **Move the plugins to 5.x.** If you added the marketplace at a 4.x ref, remove it and add the stable channel again:

   ```
   /plugin marketplace remove task-orchestrator-marketplace
   /plugin marketplace add jpicklyk/task-orchestrator#stable
   /plugin install task-orchestrator@task-orchestrator-marketplace
   /plugin install task-orchestrator-engineering@task-orchestrator-marketplace
   ```

   The engineering method skills are no longer part of the core plugin. They are the second plugin above, and the
   recommended seat lists name them. Leave it out only if you replace those skills with your own.
3. **Check your config and open items for renamed names.** The `Plugin` section of the 5.0.0 changelog lists each
   renamed skill and workflow (for example the `audit` workflow is now `deep-codebase-audit`). A `skill:` or `skills:`
   entry in `.taskorchestrator/config.yaml`, or a note on an open item, that still holds an old name no longer resolves. Set the steering mode as `extensions.claude-code.steering`: 5.0 no longer reads
   `extensions.claude-code.orchestration.mode`, so a project that set it to `off` or `schema` runs as `workflow` until
   you rename the key.

   The `runs.budgets.tokens` and `cost_usd` keys are refused on a push and in the server config file, with a message
   that says they were removed and names the remaining ceilings, `attempts_per_seat` and `max_active_seats`; a stored
   config that still holds them loads with the same message as a warning. Delete them. A `run-budget` entry under
   `decision_classes:` is now an ordinary declared class: delete it too.
4. **Re-run `/task-orchestrator:start`** in each project. It offers the setup templates that 5.0 ships.
5. **Restart Claude Code**, then confirm the plugin warns about nothing at session start. A plugin and server of
   different majors do not work together, and the plugin says so there.

## Going back

Pin the 4.x image (`4.0.2` or the newest `4.0.x`), restore the volume backup, remove the marketplace and add it at the
last 4.x tag. Do not point a 4.x server at a volume a 5.x server has started on.
