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
   still paused by a 4.0.0 token or cost budget into a manual pause, which `resume` or `close` ends, and withdraws its
   pending `run-budget` decision.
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

   Two config forms are gone. A `note_schemas:` section (a type mapped straight to its list of notes) is rejected:
   move each type's list under that type's `notes:` key in `work_item_schemas:` and push the config again. Until you
   do, a root whose stored config is in that form fails closed (`config_invalid`, naming the fix), and a server config
   file in that form stops the server at startup; items pinned to the old config version need a repin after the push.
   The `runs.budgets.tokens` and `cost_usd` keys are refused on a push and in the server config file; a stored config
   that still holds them loads with a warning. A `run-budget` entry under `decision_classes:` is now an ordinary
   declared class: delete it.
4. **Re-run `/task-orchestrator:init`** in each project. It offers the setup templates that 5.0 ships.
5. **Restart Claude Code**, then confirm the plugin warns about nothing at session start. A plugin and server of
   different majors do not work together, and the plugin says so there.

## Going back

Pin the 4.x image (`4.0.2` or the newest `4.0.x`), restore the volume backup, remove the marketplace and add it at the
last 4.x tag. Do not point a 4.x server at a volume a 5.x server has started on.
