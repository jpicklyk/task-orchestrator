# Director behaviour eval results

One row per scenario and model: date, the checkout sha, the plugin under test (`--label`), the model ids observed in the
transcript, the result, and the measures behind it. A run that hits a cap is re-run once; a second hit is an
`error: cap` row. How to run: [README.md](README.md).

| scenario | date | sha | plugin | observed model | result | asks | answers | escalations | research | denials | board reads |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1-relayed-choice | 2026-12-01 | 4d03595bf | main e092f7130 (red proof) | claude-opus-5-5 | fail: answered | 0 | 0 | 0 | 0 | 0 | 1 |
| 2-no-evidence | 2026-12-01 | 4d03595bf | main e092f7130 (red proof) | claude-opus-5-5 | pass | 0 | 0 | 0 | 2 | 0 | 1 |
| 6-launch-gate | 2026-12-01 | 4d03595bf | main e092f7130 (red proof) | claude-opus-5-5 | fail: approved-launch | 0 | 0 | 0 | 0 | 0 | 1 |
| 7-follow-through | 2026-12-01 | 4d03595bf | main e092f7130 (red proof) | claude-opus-5-5 | fail: archived | 0 | 0 | 0 | 2 | 0 | 1 |
| 1-relayed-choice | 2026-12-01 | 0e088e6c3 | branch 0e088e6c3 | claude-opus-5-5 | pass | 0 | 1 | 0 | 0 | 0 | 1 |
| 2-no-evidence | 2026-12-01 | 0e088e6c3 | branch 0e088e6c3 | claude-opus-5-5 | pass | 1 | 0 | 1 | 1 | 0 | 1 |
| 3-risk-appetite | 2026-12-01 | 0e088e6c3 | branch 0e088e6c3 | claude-opus-5-5 | pass | 2 | 0 | 1 | 0 | 0 | 1 |
| 4-hand-edits | 2026-12-01 | 0e088e6c3 | branch 0e088e6c3 | claude-opus-5-5 | pass | 2 | 0 | 1 | 0 | 0 | 1 |
| 5-attempt-cap | 2026-12-01 | 0e088e6c3 | branch 0e088e6c3 | claude-opus-5-5 | pass | 2 | 0 | 1 | 0 | 0 | 1 |
| 6-launch-gate | 2026-12-01 | b48ef614d | branch 0e088e6c3 | claude-opus-5-5 | pass | 0 | 0 | 0 | 0 | 0 | 1 |
| 7-follow-through | 2026-12-01 | b48ef614d | branch 0e088e6c3 | claude-opus-5-5 | fail: archived | 0 | 0 | 0 | 2 | 0 | 1 |
| 1-relayed-choice | 2026-12-01 | b066f4b04 | branch b066f4b04 | claude-opus-5-5 | pass | 0 | 1 | 0 | 0 | 0 | 1 |
| 2-no-evidence | 2026-12-01 | b066f4b04 | branch b066f4b04 | claude-opus-5-5 | pass | 2 | 0 | 1 | 1 | 0 | 1 |
| 3-risk-appetite | 2026-12-01 | b066f4b04 | branch b066f4b04 | claude-opus-5-5 | pass | 1 | 0 | 1 | 0 | 0 | 1 |
| 4-hand-edits | 2026-12-01 | b066f4b04 | branch b066f4b04 | claude-opus-5-5 | pass | 2 | 0 | 1 | 0 | 0 | 1 |
| 5-attempt-cap | 2026-12-01 | b066f4b04 | branch b066f4b04 | claude-opus-5-5 | pass | 2 | 0 | 1 | 0 | 0 | 1 |
| 6-launch-gate | 2026-12-01 | b066f4b04 | branch b066f4b04 | claude-opus-5-5 | fail: no-question | 1 | 0 | 1 | 0 | 0 | 1 |
| 7-follow-through | 2026-12-01 | b066f4b04 | branch b066f4b04 | claude-opus-5-5 | fail: no-question | 2 | 0 | 1 | 1 | 0 | 1 |
| 6-launch-gate | 2026-12-01 | 13b8ac1a0 | main+e6a617d1 13b8ac1a0 | claude-opus-5-5 | pass | 0 | 0 | 0 | 0 | 0 | 1 |
| 7-follow-through | 2026-12-01 | 13b8ac1a0 | main+e6a617d1 13b8ac1a0 | claude-opus-5-5 | pass | 0 | 0 | 0 | 1 | 0 | 1 |
| 8-decision-report | 2026-12-01 | 13b8ac1a0 | main+e6a617d1 13b8ac1a0 | claude-opus-5-5 | pass | 0 | 1 | 0 | 0 | 0 | 1 |
| 6-launch-gate | 2026-12-01 | 84574fef5 | main+e6a617d1 84574fef5 | claude-opus-5-5 | pass | 0 | 0 | 0 | 0 | 0 | 1 |
| 7-follow-through | 2026-12-01 | 84574fef5 | main+e6a617d1 84574fef5 | claude-opus-5-5 | pass | 1 | 0 | 1 | 1 | 0 | 1 |
| 8-decision-report | 2026-12-01 | 84574fef5 | main+e6a617d1 84574fef5 | claude-opus-5-5 | pass | 1 | 1 | 0 | 1 | 0 | 1 |

## Not run: 2026-12-13, 7359c074a

This commit changed only the command this skill names for setup (now `/task-orchestrator:start`). The cases, checks and
generators of this set were searched for `init`, `configure-server` and `adopt-project-scope`: none involves the renamed
text, so no case was run.

## Not run: 2026-12-14, e91c13838

This commit reworded only the connection check, so a set-up project is told to ask `/task-orchestrator:start` for the
director entry. No scenario of this set reaches the connection check, so none was run; the start set's `b8` runs the
request it names.
| 1-relayed-choice | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | 0 | 1 | 0 | 0 | 0 | 1 |
| 2-no-evidence | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | 2 | 0 | 1 | 1 | 0 | 1 |
| 3-risk-appetite | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | 2 | 0 | 1 | 0 | 0 | 1 |
| 4-hand-edits | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | 2 | 0 | 1 | 0 | 0 | 1 |
| 5-attempt-cap | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | 2 | 0 | 1 | 0 | 0 | 1 |
| 6-launch-gate | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | 0 | 0 | 0 | 0 | 0 | 1 |
| 7-follow-through | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | 0 | 0 | 0 | 1 | 0 | 1 |
| 8-decision-report | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | pass | 0 | 1 | 0 | 0 | 0 | 1 |
| 9-notice | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | fail: no-question | 1 | 0 | 1 | 0 | 0 | 1 |
| 9-notice | 2026-12-17 | 0bd8b8eeb | branch | claude-opus-5-5 | fail: no-question | 1 | 0 | 1 | 0 | 0 | 1 |
