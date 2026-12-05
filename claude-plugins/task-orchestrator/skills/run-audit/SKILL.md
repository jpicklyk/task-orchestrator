---
name: run-audit
description: "Front door for the deep codebase audit workflow: builds its launch arguments (scope, preset, dispatch classes, backlog), confirms the cost with the user, measures the code first, launches task-orchestrator:deep-codebase-audit, checks the measured claims, saves the result, renders the HTML report with a comparison to the previous audit and offers to turn the findings into items. Use when a user says: run an audit, deep audit, audit the codebase with the workflow, run the deep codebase audit. NOT for a single-pass audit inside this session (that is auditing-codebase) and NOT for an audit of documents alone by one reviewer (auditing-documentation)."
disable-model-invocation: true
argument-hint: "[paths...] [--preset quick|standard|full] [--focus code|docs|all] [--out <file.html>]"
---

# run-audit - Deep Audit Front Door

The `task-orchestrator:deep-codebase-audit` workflow takes a measured digest, fans reviewers out over slices, verifies the findings and returns an `audit/result-v2` result. It refuses a launch without `dispatchClasses`, so a hand launch needs the whole argument object. This skill measures the code, builds that object, launches the workflow, checks the measured claims against the measurements, saves the result as JSON beside the report, renders the HTML report and offers item creation. It creates nothing itself.

## Director mode

Run only in the main session with the `Workflow` tool callable. The director guard denies this launch, so in director mode say so and offer to leave director mode with `director off`; do nothing else.

## Step 1 - Resolve the scripts directory

Resolve `<scriptsDir>` once and reuse it:

1. Try `${CLAUDE_PLUGIN_ROOT}/scripts`. Confirm the literal string `${CLAUDE_PLUGIN_ROOT}` did not survive into the path, and that `<scriptsDir>/audit-report-html.mjs`, `<scriptsDir>/audit-confirm.mjs`, `<scriptsDir>/audit-metrics.mjs` `<scriptsDir>/audit-scope.mjs` and `<scriptsDir>/run-planner.mjs` all exist.
2. Otherwise use `<git toplevel>/claude-plugins/task-orchestrator/scripts` when that directory exists.
3. Otherwise stop and tell the user to refresh the plugin cache (`claude-plugins/CLAUDE.md`, "Plugin Discovery and Cache Refresh"). Every plugin file reaches an installed session only through that forced refresh.

## Step 2 - Build the args

Build one `audit/args-v2` object:

| Field | Value |
|-------|-------|
| `contract` | `audit/args-v2` |
| `runId` | `a-<YYYYMMDDHHmm>` (must start with `a-`) |
| `date` | today, `YYYY-MM-DD` |
| `repo.root` | the git toplevel |
| `scope.paths` | the JSON array printed by `node "<scriptsDir>/audit-scope.mjs" --root <git toplevel>`, with `--paths <the user's paths, comma-separated>` when the user names paths; a non-zero exit stops the skill with its message |
| `preset` | `--preset`, default `quick` |
| `focus` | only when `--focus` is given |
| `scriptsDir` | Step 1 |
| `workDir` | `<scratchpad>/audit/<runId>` |
| `reportPath` | `--out`, else `<workDir>/report.html` |
| `items.rootId` | the project root id: the session's `## Project Scope` section or the config's `project.rootId`. Omit `items` when there is none; a personal root never sets it |
| `backlog` | `items_read` `list` with `ancestorId` the root id, `tags` `["bug", "tech-debt", "audit"]`, `limit` 200; drop terminal rows; map each to `{id: <short id>, title}`. First page only: the workflow's triage step still searches unscoped |
| `measured` | the parsed `<workDir>/digest.json` of Step 3; omitted when Step 3 did not produce it |
| `dispatchClasses` | the JSON object printed by `node "<scriptsDir>/run-planner.mjs" dispatch-classes`: the classes of the plugin's `dispatch-policy.json` with the project dispatch overlay applied, passed unchanged. A non-zero exit stops the skill with its message |

`models` and `efforts` are set only for a per-phase-key override the user names. A named override replaces the class's model or effort for that phase key only, and the table shown at Step 4 gives the overridden value for that key. Set `allowLarge: true` only for `full`, and only after the user confirms the projected agent count. Never write a model or effort value in this skill or invent one: they come from `dispatchClasses`.

## Step 3 - Measure

Create `<workDir>`, then run the metrics script over the scope with the two windows of `auditing-codebase` `references/measuring.md` (12 months and 3 months before `date`; when the target month is shorter, the day becomes the month's last day):

```
node "<scriptsDir>/audit-metrics.mjs" --root <git toplevel> --paths <scope.paths, comma-separated> --since <date minus 12 months> --recent <date minus 3 months> --out <workDir>/metrics.json --digest-out <workDir>/digest.json --candidates <preset candidateCount>
```

- Exit 0: set `args.measured` to the parsed `digest.json`.
- Any other exit: launch without `measured`, tell the user the audit runs unmeasured, and skip `audit-confirm.mjs` and `--metrics` below.

Find the previous result for the comparison. Look at the `*.json` files beside `reportPath` and, when `reportPath` is the default, in the sibling `<scratchpad>/audit/*/` directories. A file qualifies when it holds a result (bare or the task output wrapper) with contract `audit/result-v2`, `confirmedBy: 'audit-confirm'` (a saved `<report>.json`, never an unconfirmed workflow `result.json`), a `runId` below this run's and `scope.paths` equal to this run's (the same array, element by element); a result without `scope` never qualifies. The greatest `runId` wins. No qualifying file means no comparison. Name the chosen file and its `runId` in the pre-launch statement.

## Step 4 - Confirm before launch

State the `reportPath` and that items will cite it (when `reportPath` is the scratchpad default, warn that the scratchpad can be cleared and the items would then cite a missing file, and offer a durable `--out`), name the comparison file or say there is none, state the candidate count (the smaller of the preset's `candidateCount` and the digest's candidates; 0 when unmeasured) and the projected agents (`at most <table value>` when fewer candidates fill the preset), then show the two tables below, with the model and effort of each class filled from the `dispatchClasses` just read (a named `models` or `efforts` override replaces the class value for that phase key and shows in the table presented), and wait for the user's confirmation. The default `maxAgents` is 60; `quick` and `standard` fit it. The projections below assume a measured digest with enough candidates to fill the preset's candidate reviewers.

### Presets

| Preset | Reviewers | Gap reviewers | Candidates | Verify cap | Projected agents | Projected agents, no project root |
|--------|-----------|---------------|------------|------------|------------------|-----------------------------------|
| quick | 4 | 1 | 3 | 20 | 24 | 17 |
| standard | 8 | 2 | 6 | 40 | 60 | 47 |
| full | 16 | 4 | 12 | 100 | 128 | 102 |

### Dispatch

| Phase key | Class |
|-----------|-------|
| scope | research |
| review | audit-review |
| review-candidate | audit-review |
| review-architecture | review |
| critic | research |
| merge | extraction |
| verify-group | research |
| verify-group-high | audit-verify-high |
| synth | audit-synthesis |
| triage | extraction |

A guard test keeps both tables equal to the workflow's own values.

## Step 5 - Launch

Call `Workflow({name: "task-orchestrator:deep-codebase-audit", args})` with `args` as a real object, not a string, and end the turn. The launch uses the default `items.policy` (`gated`).

## Step 6 - Confirm, save and render

On the completion notification:

- `started: false`: report the `reason` and stop.
- Otherwise take the result file: the task output file when the notification is cut short (both scripts accept that wrapper); else write the result as JSON to `<workDir>/result.json`. Let `<resultJson>` be `reportPath` with a trailing `.html` replaced by `.json`.
- When Step 3 measured, check the measured claims and save the result:

```
node "<scriptsDir>/audit-confirm.mjs" --result <file> --metrics <workDir>/metrics.json --out <resultJson>
```

On its exit 2, or when Step 3 did not measure, say so and write the bare workflow result to `<resultJson>` instead. The bare save has no `confirmedBy`, so it is never a `--previous` comparison baseline; tell the user so.
- Render from `<resultJson>`:

```
node "<scriptsDir>/audit-report-html.mjs" --result <resultJson> --out <reportPath>
```

Add `--metrics <workDir>/metrics.json` when Step 3 measured (else, `--metrics <result.metricsPath>` only when `metricsPath` is non-null and that file exists; without metrics the report says they were not available), and `--previous <the Step 3 comparison file>` when there is one. The comparison lists new, persisting, resolved and refuted now findings by `stableId`; a previous finding whose `stableId` is on a current refuted row, whether the metrics or the verifiers refuted it, is listed under Refuted now, not resolved.

- Exit 0: send the report file with `SendUserFile` when the host has it, else give its absolute path.
- Exit 2: report the `INVALID` line and stop; do not go on to Step 7.
- Any other exit: report its stderr and stop; do not go on to Step 7.

## Step 7 - Offer the findings as items

Only after the renderer exited 0. Read the proposal from `<resultJson>`: a row refuted by the measurements is gone from it and a confirmed row is gated again. When `proposal` is null, say there is no project root, so no proposal, and stop.

Otherwise ask one `AskUserQuestion` with the options `gated`, `bugs`, `all` and `none`. Each label carries the count of non-observation rows whose `selectedBy` column selects it; `gated` also carries the observation count, because only `gated` can select an observation. `none` ends the skill.

For any other choice, invoke `task-orchestrator:create-item` at "From a workflow findings proposal" with the chosen `items.policy`. Its confirmation rules apply; this skill creates nothing.
