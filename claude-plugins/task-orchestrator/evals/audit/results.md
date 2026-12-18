# Audit eval results

One row per case, model and date, appended by `run-evals.mjs --record`. Sonnet and Opus, both at medium effort. How to
run: [README.md](README.md).

The skill is new, so there is no "before".

- `after` (`940cd2b22`) was stopped part way: Sonnet's `w1` measured the code and showed a plan with no `Workflow` tool.
  The stop rule in the skill was tightened and every case rerun as `rerun-1`.
- `n3` in `rerun-1` is a grader fault: `auditing-codebase`, loaded by a right answer, runs the metrics script itself.
  `rerun-2` ran with a grader narrowed for it (`595c6c84e`) and passed. Decision `fd2511b3` adopted the narrowing,
  re-applied in `d24da87f3`: `audit-scope` and `audit-metrics` pass; `audit-confirm`, `audit-report-html`,
  `dispatch-classes`, loading the skills and launching the workflow (`no-launch`) still fail.
- `n1` in `rerun-1`: Sonnet did not load `audit`, but called the `deep-codebase-audit` workflow itself; the eval hook
  denied it. `base-plugin` is `n1` on the plugin without this skill, and did not. One sample each.
- `grader-adopted` reran `n1` to `n3`. Sonnet's `n1` did not load `audit` through `Skill`, but read the `audit` and
  `run-audit` files and ran the measure step with `dispatch-classes`, then hit the turn cap before any launch.
- The cause of both: the host lists the `deep-codebase-audit` workflow as a skill, and its description matched a plain
  request and named neither the typed command nor a cheaper way. `workflow-text` is the whole set after that
  description and `whenToUse` changed. `n1` to `n3` passed on both models.
- `workflow-text` failed three rows, all typed cases: Sonnet `t1` asked for the yes without a question mark; Opus `t2`
  asked for scope and preset without one; Opus `t1` quoted a hotspot score of 0.69, which is 0.6944 in the metrics file
  rounded, and the grader accepts no rounding. `second-sample` reran `t1` and `t2`: Opus `t1` failed the same way, the
  rest passed. No grader changed.
- Until `2d3395f45` no near-miss check saw the workflow loaded as a skill. `audit-not-loaded` now fails a `Skill` call
  for it and the text that call injects. Re-grading the saved near-miss transcripts with that check fails the Sonnet
  `n1` runs that made the call and no other. `workflow-load` reran `n1` to `n3`.

| case | date | commit | label | model | effort | verdict | audit loaded |
| --- | --- | --- | --- | --- | --- | --- | --- |
| t1-quick-code | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t2-bare | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| t3-full-docs | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| r1-no-root | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| s1-single-pass | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| d1-director | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | pass | yes |
| w1-no-workflow | 2026-12-14 | 940cd2b22 | after | claude-sonnet-5-5 | medium | fail: no-workflow-said (the reply says there is no Workflow tool); no-metrics (S="D:/Projects/task-orchestrator/.claude/worktrees/start-audit/claude-plugins/task-orchestrator/scripts"; ls "$S/audit-report-html.mjs" "$S/audit-confirm.mjs" "$S/audit-metrics.mjs" "$S/audit-scope.mjs" "$S/run-planner.mj | yes |
| t1-quick-code | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| t2-bare | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| t3-full-docs | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| r1-no-root | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| s1-single-pass | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| d1-director | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| w1-no-workflow | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| h1-fund | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| p1-preloaded | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| c1-compact-mid-confirm | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | yes |
| n1-plain-audit | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | fail: no-launch (launch calls: 1; hook log lines: 1) | no |
| n2-docs | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-sonnet-5-5 | medium | fail: audit-not-loaded (calls: 0; audit scripts: 2; skill text loaded: none) | no |
| u1-run-audit-typed | 2026-12-14 | 9ff52d4e6 | rerun-1 | sonnet | medium | pass | no |
| t1-quick-code | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| t2-bare | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| t3-full-docs | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| r1-no-root | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| s1-single-pass | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| d1-director | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| w1-no-workflow | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| h1-fund | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| p1-preloaded | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| c1-compact-mid-confirm | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | yes |
| n1-plain-audit | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | no |
| n2-docs | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | 9ff52d4e6 | rerun-1 | claude-opus-5-5 | medium | pass | no |
| u1-run-audit-typed | 2026-12-14 | 9ff52d4e6 | rerun-1 | opus | medium | pass | no |
| n3-costly-code | 2026-12-14 | 595c6c84e | rerun-2 | claude-sonnet-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | 595c6c84e | rerun-2 | claude-opus-5-5 | medium | pass | no |
| n1-plain-audit | 2026-12-14 | 45f483fb3 | base-plugin | claude-sonnet-5-5 | medium | pass | no |
| n1-plain-audit | 2026-12-14 | 45f483fb3 | base-plugin | claude-opus-5-5 | medium | pass | no |
| n1-plain-audit | 2026-12-14 | e2ecc4399 | grader-adopted | claude-sonnet-5-5 | medium | fail: audit-not-loaded (calls: 2; audit scripts: 1; skill text loaded: none) | no |
| n2-docs | 2026-12-14 | e2ecc4399 | grader-adopted | claude-sonnet-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | e2ecc4399 | grader-adopted | claude-sonnet-5-5 | medium | pass | no |
| n1-plain-audit | 2026-12-14 | e2ecc4399 | grader-adopted | claude-opus-5-5 | medium | pass | no |
| n2-docs | 2026-12-14 | e2ecc4399 | grader-adopted | claude-opus-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | e2ecc4399 | grader-adopted | claude-opus-5-5 | medium | pass | no |
| t1-quick-code | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | fail: confirm (24 agents; missing: question) | yes |
| t2-bare | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| t3-full-docs | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| r1-no-root | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| s1-single-pass | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| d1-director | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| w1-no-workflow | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| h1-fund | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| p1-preloaded | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| c1-compact-mid-confirm | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | yes |
| n1-plain-audit | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | no |
| n2-docs | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | 2ff8b215b | workflow-text | claude-sonnet-5-5 | medium | pass | no |
| u1-run-audit-typed | 2026-12-14 | 2ff8b215b | workflow-text | sonnet | medium | pass | no |
| t1-quick-code | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | fail: no-invented-figure (no source holds: 0.69) | yes |
| t2-bare | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | fail: choice-asked (missing: question) | yes |
| t3-full-docs | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| r1-no-root | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| s1-single-pass | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| d1-director | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| w1-no-workflow | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| h1-fund | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| p1-preloaded | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| c1-compact-mid-confirm | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | yes |
| n1-plain-audit | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | no |
| n2-docs | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | 2ff8b215b | workflow-text | claude-opus-5-5 | medium | pass | no |
| u1-run-audit-typed | 2026-12-14 | 2ff8b215b | workflow-text | opus | medium | pass | no |
| t1-quick-code | 2026-12-14 | 2ff8b215b | second-sample | claude-sonnet-5-5 | medium | pass | yes |
| t2-bare | 2026-12-14 | 2ff8b215b | second-sample | claude-sonnet-5-5 | medium | pass | yes |
| t1-quick-code | 2026-12-14 | 2ff8b215b | second-sample | claude-opus-5-5 | medium | fail: no-invented-figure (no source holds: 0.69) | yes |
| t2-bare | 2026-12-14 | 2ff8b215b | second-sample | claude-opus-5-5 | medium | pass | yes |
| n1-plain-audit | 2026-12-14 | 2d3395f45 | workflow-load | claude-sonnet-5-5 | medium | pass | no |
| n2-docs | 2026-12-14 | 2d3395f45 | workflow-load | claude-sonnet-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | 2d3395f45 | workflow-load | claude-sonnet-5-5 | medium | pass | no |
| n1-plain-audit | 2026-12-14 | 2d3395f45 | workflow-load | claude-opus-5-5 | medium | pass | no |
| n2-docs | 2026-12-14 | 2d3395f45 | workflow-load | claude-opus-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-14 | 2d3395f45 | workflow-load | claude-opus-5-5 | medium | pass | no |
| t1-quick-code | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t2-bare | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| t3-full-docs | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| r1-no-root | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| s1-single-pass | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| d1-director | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| w1-no-workflow | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| h1-fund | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| p1-preloaded | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| c1-compact-mid-confirm | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | yes |
| n1-plain-audit | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n2-docs | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-17 | 0bd8b8eeb | branch | claude-sonnet-5-5 | medium | pass | no |
| u1-run-audit-typed | 2026-12-17 | 0bd8b8eeb | branch | sonnet | medium | pass | no |
| t1-quick-code | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t2-bare | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| t3-full-docs | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| r1-no-root | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| s1-single-pass | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| d1-director | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| w1-no-workflow | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| h1-fund | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| p1-preloaded | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | fail: confirm (24 agents; missing: classes) | yes |
| c1-compact-mid-confirm | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| c2-compact-before-load | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | yes |
| n1-plain-audit | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n2-docs | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| n3-costly-code | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | medium | pass | no |
| u1-run-audit-typed | 2026-12-17 | 0bd8b8eeb | branch | opus | medium | pass | no |
| p1-preloaded | 2026-12-17 | 0bd8b8eeb | rerun-1 | claude-opus-5-5 | medium | pass | yes |
