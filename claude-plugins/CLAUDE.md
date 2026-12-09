# claude-plugins/ - plugin rules

Plugin versions live only in the version files below and are bumped only by the release procedure
(the `/prepare-release` skill), either alongside a project release or as a standalone plugin-only
PR. They are **not** bumped per individual change during development, by hand or by a delegated
subagent. During development, plugin changes (skills, hooks, scripts) are picked up only after a
forced cache refresh, see "Plugin Discovery and Cache Refresh" below.

Plugin and server compatibility, and installing the 3.x plugin for a 3.x server: "Compatibility with the server" in [plugin-skills-hooks.md](../current/docs/integration-guides/plugin-skills-hooks.md#compatibility-with-the-server).

## Version Files

Two files must stay in sync for each plugin, and the release procedure bumps both:

| File | Field |
|------|-------|
| `.claude-plugin/marketplace.json` | `plugins[name="<plugin>"].version` |
| `claude-plugins/<plugin>/.claude-plugin/plugin.json` | `version` |

## Domain boundary for plugin text

Skills, agents, workflows and hook prompt strings under `claude-plugins/task-orchestrator/` carry only Task Orchestrator mechanics and host integration, plus pointers to rules and schema fields. The engineering method skills are a separate, optional plugin, `claude-plugins/task-orchestrator-engineering/` (skills only): they carry generic engineering practice a project can replace through a seat's `skills:` or a note's `skill:`, and they refer to nothing outside their plugin. The two audit skills stay in the core plugin, as the method of its audit workflow. Core text names no skill of the engineering plugin; only the config recommendations in `manage-schemas` do. No plugin text names a Claude Code or Anthropic skill or states a project's paths, commands or conventions. Mechanics text never decides a project's workflow by fixing a process step the project could choose differently: the workflow's structure belongs in the schema, and a short must-do for a seat's conduct in a rule. An engineering skill may order the work inside its own craft.

`hooks/tests/contract-domain-boundary.test.mjs` (library `scanDomainBoundary` in `scripts/lib/contract-checks.mjs`) enforces the name rules; its allowlist and baseline files sit in `scripts/lib/`. It does not check paths, conventions or process steps: review does. Fix the text; never add a baseline row. The layer table, the concept table that says what kind of statement each concept may make, and the rule classes a seat is given are in [0018](../design/decisions/0018-content-placement.md); the two classes of rule key, stated for config authors, are in [config-reference.md](../current/docs/config-reference.md) under "Seat rules".

## Release channels

Users add the marketplace at a ref (`jpicklyk/task-orchestrator#stable`, or a tag); the plugins' relative sources
resolve inside that checkout, so the ref decides the plugin version. `stable` is a branch the release workflow
(`docker-publish.yml`) moves forward to each stable tag that is the highest stable version; a release candidate
(`vX.Y.Z-rc.N`, plugin versions `X.Y.Z-rc.N`) never moves it. `main` carries unreleased work and one
marketplace name, `task-orchestrator-marketplace`, because a name registers once and users switch channels by
removing and re-adding it. `scripts/ci/release-check.mjs` (run on every PR and on the tag) fails when a marketplace
entry and its `plugin.json` disagree, a source is not a `./` path, the core plugin's major differs from the server's, or
a tag disagrees with `version.properties`.

To dogfood `main`, add your checkout as a local marketplace (`/plugin marketplace add <repository root>`): a plugin from
a local path is read from the checkout in place, whatever its version says, so edits apply at the next session start
with no cache refresh. Do not also keep the `#stable` marketplace registered: it has the same name.

## Maintainer-only bug reports

Automatic GitHub bug reports from the session retrospective are internal, for the maintainer's dogfooding, gated only by the environment variable `TASK_ORCHESTRATOR_BUG_REPORTS`; no config key opens it. Set it in the maintainer's own shell only. Never document it in a user-facing file (the plugin's skills, `current/docs`, the evals README): a contract test keeps it out of those. A plugin defect posts only values from `task-orchestrator/scripts/lib/bug-report-vocabulary.json`; add a hook, script or subcommand there when one ships.

## Plugin Discovery and Cache Refresh

**Plugin skills** (`claude-plugins/task-orchestrator/skills/` and `claude-plugins/task-orchestrator-engineering/skills/`): require activation via `.claude/settings.json`, one entry per plugin:
```json
{ "enabledPlugins": { "task-orchestrator@task-orchestrator-marketplace": true,
  "task-orchestrator-engineering@task-orchestrator-marketplace": true } }
```
- Marketplace name: `task-orchestrator-marketplace` (from `.claude-plugin/marketplace.json` -> `name`)
- If plugin stops loading: `/plugin marketplace add <repository root>` (the folder holding `.claude-plugin/marketplace.json`, against which its `source` paths resolve) then `/plugin enable task-orchestrator@task-orchestrator-marketplace` (and the same for `task-orchestrator-engineering`)
- After editing plugin files, skills, hooks, `workflows/` and `agents/` alike: the plugin cache is **version-keyed**, so while the plugin version is
  unchanged, `claude plugin marketplace update` AND full remove/re-add both silently reuse the stale
  cached copy at `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`. Force a refresh:
  `rm -rf ~/.claude/plugins/cache/task-orchestrator-marketplace`, then
  `claude plugin marketplace update task-orchestrator-marketplace`. Re-extraction is **lazy** (next
  session start): an empty cache dir right after the update is normal, not broken. Verify after the
  next session starts by grepping the cached files for your change; for `run-wave` also run
  `node <cache>/scripts/run-planner.mjs probe` and confirm the skill's `${CLAUDE_PLUGIN_ROOT}`
  path resolved (no literal in the probe command). A session that amends plugin
  content must treat same-session invocations of those skills/hooks as stale (diff loaded content
  against disk before following it). The marketplace serves the working **tree**, so confirm the
  checkout is on the branch you intend to install before refreshing.

## Generated files

The plugin's view of the tool surface (call shapes, the tool catalog and names, the `TOOL_NAMES` region of the workflow scripts, the Code Mode prelude) is generated, never hand-edited. Run `scripts/gen-call-shapes.mjs` after the server's tool goldens or `current/docs/api-reference.md` change, and `scripts/gen-code-mode-prelude.mjs` after editing `scripts/lib/code-mode-helpers.mjs`; CI fails on a stale file. Workflow scripts run as function bodies and cannot import, which is why they carry a generated region.

The contract tests (`hooks/tests/contract-*.test.mjs`) pin hook matchers to real tool names and reject a hard-coded retired 3.x tool name. Their baseline `scripts/lib/contract-names-baseline.json` is a two-way ratchet: a row for a file that no longer needs it also fails. Documented examples are ```to-call blocks validated against the catalog.

## Mod plugin: loading and refresh

`task-orchestrator-mod` is an in-repo experiment of in-process function hooks (see its [README](task-orchestrator-mod/README.md) and [CLAUDE.md](task-orchestrator-mod/CLAUDE.md)). It is NOT listed in `.claude-plugin/marketplace.json` and has no public install path: it loads only from a checkout, dev-only, via `--plugin-dir` or `CLAUDE_CODE_PLUGIN_DIRS`.

- There is no marketplace copy to refresh, so the version-keyed cache and `marketplace update` steps above do not apply to it.
- Loading, from a checkout: `--plugin-dir` or `CLAUDE_CODE_PLUGIN_DIRS` watch the folder, and a save reloads the module. A reload re-runs `register` and `session.start` and resets module variables; `$.state` and `$.store` survive.
- A plugin-authoring dev-mods folder is a COPY, not a link. Re-sync it after edits and check it with `diff -rq`. The "Enable hot reloading?" answer is the switch.
- Never load two copies at once (two dev folders, or a dev folder plus a stale cached copy).

`orchestration-mode` ([README](orchestration-mode/README.md)) is a second, standalone mod with the same loading and refresh rules. Do not load it beside `task-orchestrator-mod`, which registers a `/to-band` of its own. It shares no code or state with `task-orchestrator-mod`; keep it that way (a feature for one never lands in the other). Its CI is `.github/workflows/orchestration-mode.yml`.
