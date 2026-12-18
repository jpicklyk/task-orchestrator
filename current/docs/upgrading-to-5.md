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
  `v5.0.0-rc.N` (the `v` stays, unlike the stable image tags); add the marketplace at `#v5.0.0-rc.N` (see
  [Release channels](integration-guides/plugin-skills-hooks.md#release-channels)). Candidates never move `latest`,
  `5` or `5.0`.
- **Check what 5.0 reads more strictly.** Any numeric environment variable that is set but empty or not a whole
  number now stops startup (`API_JWKS_MAX_TOKEN_LIFETIME_SECONDS` may still be empty), and so does an API token file
  in which two entries share a `token_sha256`. A JWT is rejected when its `to_capabilities` claim is present but
  unusable (it was read as read-only), and one with no `kid` verifies only when exactly one key of the set fits it. A
  bound MCP session refuses a token that keeps its id but changes scope, capabilities or kind. Some log categories
  moved to new packages, so update log filters and alerts that name them. `DATABASE_SHOW_SQL` is no longer read: use
  `LOG_LEVEL=DEBUG`.
- **Replace a container health check.** The image no longer declares a `HEALTHCHECK` (Podman drops one). A monitor, a
  compose `depends_on` or a script that reads the container's health status needs its own probe: run
  `docker exec <container> test -f /tmp/mcp-task-orchestrator.ready` (`podman exec` under Podman), where exit code 0
  means ready. See "Readiness" in the [fleet deployment guide](fleet-deployment.md).
- **Fix config that 5.0 refuses.** `director` is now a reserved seat name: rename such a seat, and push the config,
  before you upgrade. A stored version that carries it cannot be read, and a server config file that declares it stops
  startup. So does a server config file with `runs.budgets.tokens`, `runs.budgets.cost_usd` (delete them) or
  `note_schemas:` (see step 1).
- **Migrate an old trend file.** The session retrospective no longer migrates `memory/retrospectives.md`. If yours
  still holds the trends, run a retrospective on 4.x first.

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
   with the fix (move each type's list under that type's `notes:` key in `work_item_schemas:`).
   Upgrade a volume a 3.x server wrote to 4.0.x first: the 5.0 start does not read the 3.x form when it pins items.
2. **Update clients and scripts** that call the server:

   - Decisions are served only by `decisions_read` and `decisions_write`. Send each `runs_write` `raise`, `ack`,
     `answer` or `withdraw` element to `decisions_write`, and replace `runs_read` `decisions` and `decision` with
     `decisions_read` `list` (its `decisionIds` takes full UUIDs only).
   - Links to `current/docs/api-rest.md`, `openapi.yaml` and `search-and-discovery.md` no longer resolve: the tools'
     `describe: true` answer holds what they served.
   - `coordinatorToken`, `coordinatorSeenAt` and `coordinatorStalled` are now `orchestratorToken`,
     `orchestratorSeenAt` and `orchestratorStalled`. Redact the new token name in logs.
   - The director profile no longer serves `runs_write` `open`; open runs on the orchestration profile.
   - An item whose schema has a review phase completes only from review: `complete` from queue or work answers
     `invalid_transition`, and an `auto` parent cascades into review instead of terminal.
   - `items_read` `next` and `advance` `claim` by selector return only leaf items in queue, and skip types that set
     `builds: false`. A fleet that claims parents passes `includeParents: true`.
   - `advance` `resume` is refused while the decision that blocked the item is pending.
   - A `blocks` edge between an item and its own ancestor or descendant, directly or through a chain, is refused, and
     so is an `items_write` reparent that would create one.
   - A move to another root is refused when that root does not declare the type or traits of the item or a descendant.
   - Raising a decision again under a `dedupeKey` answered before the item last left terminal is
     `idempotency_mismatch`: use a new key.
3. **Move the plugins to 5.x.** The `orchestration-mode` plugin and the early-access `task-orchestrator-mod` are gone: uninstall them if you have them. Then remove the
   marketplace and add the stable channel:

   ```
   /plugin uninstall orchestration-mode@task-orchestrator-marketplace
   /plugin marketplace remove task-orchestrator-marketplace
   /plugin marketplace add jpicklyk/task-orchestrator#stable
   /plugin install task-orchestrator@task-orchestrator-marketplace
   /plugin install task-orchestrator-engineering@task-orchestrator-marketplace
   ```

   The second plugin holds the engineering method skills, which the recommended seat lists name. Leave it out if you
   use your own.

   `run-wave`, `status-progression`, `dependency-manager`, `batch-complete`, `create-item`, `manage-schemas`, the
   retrospective reviews and the setup skills are no longer typed commands: ask in words, or use `start`, `tune` and
   `shape`.
   `scripts/resolve-changelog.mjs` is gone, so anything that calls it needs its own merge step.
4. **Check your config and open items.**

   - Steering is read from `extensions.claude-code.steering` only. A project that set
     `extensions.claude-code.orchestration.mode` to `off` or `schema` runs as `workflow` until you rename the key.
   - The `audit` workflow is now `deep-codebase-audit`, and it refuses `audit/args-v1` and a launch without
     `dispatchClasses`. Launch it with `/task-orchestrator:audit`, which builds the arguments it takes.
   - `runs.budgets.tokens` and `cost_usd` are refused on a push; a stored config that holds them loads with a warning.
     Delete them, and any `run-budget` entry under `decision_classes:`, which is now an ordinary declared class.
     `attempts_per_seat` and `max_active_seats` remain.
   - A seat's `skills`, `rules`, `agent`, `model` and `effort` come only from your config, and the `{ add: [...] }`
     list form is gone: write each list out in full.
   - Remove any declared `orchestrator` seat, which `assign` now refuses, and keep `seat: orchestrator` on the notes
     the orchestrator fills. A schema with no seats needs that label on those notes too.
   - `run-wave` plans only items whose type declares seats, and every seat needs a `model` and an `effort`, on the seat
     or in a trait's dispatch.
   - The plugin adds no skill or rule by a seat's name. Beyond its protocol rules, a seat gets its own `skills` and
     `rules` lists and the served rules its notes' `skill` names. Declare `review-scoping` on reviewing seats,
     `commit-message` on writing seats (it replaces `commit-discipline`) and `closure-notes` on seats that own closure
     notes.
   - A subagent's note write is now refused until it has invoked the note's `skill`, so a name it cannot load blocks
     the write. Check that every `skill` names an installed skill or a served rule.
   - `create-item` infers a trait only from its `applies_when` text, so add one to each trait it should pick.
   - A review note that names a branch-wide skill such as `security-review` needs `skill_mode: method-on-diff` to keep
     only the findings in the item's own files.
5. **Run `/task-orchestrator:start`** in each project and ask it to re-run setup, which pushes the config and seeds the bundled rules. It applies a
   setup template only to a config that declares no `work_item_schemas`, `traits`, `decision_classes` or
   `orchestrator`, so existing schemas stay as they are.
6. **Restart Claude Code.** A plugin and server of different majors do not work together. When the hooks have a REST
   API URL, they warn about that at session start, so confirm there is no warning.

## Going back

Pin the 4.x image (`4.0.2` or the newest `4.0.x`), restore the volume backup, remove the marketplace and add it at the
last 4.x tag. Do not point a 4.x server at a volume a 5.x server has started on.
