---
name: audit
description: "The priced front door to the deep codebase audit, loaded only when the user types /task-orchestrator:audit. Picks a scope (code, docs or both) and a preset, shows the projected agents and the report path before anything launches, presents the findings as Act now, Plan it or Watch, and hands the funded ones to shape. Analysis and reporting only: it never edits or fixes. For a cheap single pass use auditing-codebase (code) or auditing-documentation (documents) instead."
disable-model-invocation: true
argument-hint: "[paths...] [--focus code|docs|all] [--preset quick|standard|full] [--out <file.html>] [--result <saved.json>]"
---

# Audit

The way in to a multi-agent audit: the user sees what it will run before paying, then decides which findings become work. It analyses and reports. It edits and fixes nothing and creates no item.

## Stop first

- **Director mode** (the session context says so): the director guard denies the launch. Say so, offer `/task-orchestrator:director off`, and stop.
- **The user wants only a cheap single pass** (nothing multi-agent): tell the user to ask for it in words (the `auditing-codebase` skill for code, the `auditing-documentation` skill for documents), which loads that skill, and stop. Read nothing and run nothing.
- **No `--result`:** before you read or run anything, check that you can call a `Workflow` tool: it is in your tool list, or deferred, and then load it with `ToolSearch`. Without it, say that there is no `Workflow` tool here so the audit cannot launch, name the two single-pass skills, and stop. Measuring is pointless when nothing can launch.

With `--result <saved.json>`, skip to [Findings](#findings): an earlier audit is funded without running one.

## Read the run steps

The run itself is written down in [`run-audit`](../run-audit/SKILL.md). Read that file with `Read`, from `../run-audit/SKILL.md` beside this skill's base directory; the Skill tool refuses it. After a compaction, read it again before the next step, even when a summary seems to hold the steps: a summary is not the file. Follow it as written, except:

- **Step 1** is replaced. `<scriptsDir>` is `${CLAUDE_PLUGIN_ROOT}/scripts`. When that path still starts with a dollar sign, it is `scripts` two folders above this skill's base directory. The file check and the stop of Step 1 still apply.
- **Step 7** is replaced by [Findings](#findings) and [Fund](#fund) below.

## Scope and preset

The scope is `--focus`: `code`, `docs` or both (`all`). The preset is `--preset`. When either is missing, ask before anything is measured: one plain-text question that offers the missing choices, with the projected agents of each preset from the Presets table of Step 4 (the no-root column when there is no project root). Then end the turn.

## Run

Follow Step 2 with the scope as `--focus` and the user's preset, paths and `--out`, then Step 3, Step 4, Step 5 and Step 6.

At Step 4 also state the scope, and the token cost only as recorded: the workflow records about 30M tokens for `full`, so quote that for `full`. For `quick` and `standard` say that no token figure is recorded. Never scale or convert a figure. Launch only after the user says yes to what Step 4 showed; an earlier "just launch it" is not that yes. A change to the scope or preset shows the plan again.

Where Step 6 stops before Step 7, stop: there are no findings to show.

## Findings

The input is the result file: `<resultJson>` once Step 6 has rendered, or the `--result` file (the bare result, or a task output whose `result` holds it). Its report is `report.reportPath`.

Show one table of every row of `kept` (refuted rows are not in it), in this order of `rating`: Act now (`act-now`), Plan it (`plan-it`), Watch (`watch`, and any row without a rating). Columns: band, `reportId`, title, `verdict`, first location, `evidence` cut to one line. Mark a row with a `trackedId` as already tracked and give the id. Give the count of each band above the table. With no rows, say so and stop.

## Fund

Ask one plain-text question: which findings to fund, by `reportId`, by band, all or none. End the turn.

- **None:** say where the report is and stop.
- **Any:** invoke `task-orchestrator:shape` with the Skill tool, `args` holding for each funded row its `reportId`, title, rating, locations, evidence, recommendation and `trackedId` (a row with one is already tracked), then the result file and report paths. Only funded rows go. shape agrees the work with the user before it writes; this skill writes no item.
