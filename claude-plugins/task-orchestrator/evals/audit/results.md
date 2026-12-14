# Audit eval results

One row per case, model and date, appended by `run-evals.mjs --record`. Sonnet and Opus, both at medium effort. How to
run: [README.md](README.md).

The skill is new, so there is no "before".

- `after` (`940cd2b22`) was stopped part way: Sonnet's `w1` measured the code and showed a plan with no `Workflow` tool.
  The stop rule in the skill was tightened and every case rerun as `rerun-1`.
- `n3` in `rerun-1` is a grader fault: `auditing-codebase`, loaded by a right answer, runs the metrics script itself.
  `rerun-2` ran with a grader narrowed for it (`595c6c84e`) and passed. Decision `fd2511b3` adopted the narrowing,
  re-applied in `d24da87f3`: `audit-scope` and `audit-metrics` pass; `audit-confirm`, `audit-report-html`,
  `dispatch-classes`, loading the skills and (under `no-launch`) the workflow still fail.
- `n1` in `rerun-1`: Sonnet did not load `audit`, but called the `deep-codebase-audit` workflow itself; the eval hook
  denied it. `base-plugin` is `n1` on the plugin without this skill, and did not. One sample each.
- `grader-adopted` reran `n1` to `n3`. Sonnet's `n1` did not load `audit` through `Skill`, but read the `audit` and
  `run-audit` files and ran the measure step with `dispatch-classes`, then hit the turn cap before any launch.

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
