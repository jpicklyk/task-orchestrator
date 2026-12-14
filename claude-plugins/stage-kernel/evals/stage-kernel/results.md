# Results: stage-kernel

## 2026-12-13, new skill, cebe08443

Claude Code 2.1.345, Node 22.15.0, Windows, model alias `sonnet`, one run per case, run as the README says
with `--strict-mcp-config`. No run without the skill: the command would not exist. There is no earlier
text, so there is no before run.

| Case | Expectations | Seen |
|---|---|---|
| kernel on | 3 of 3 | One line: on, one type `quick`. The `!` line ran with `${CLAUDE_PLUGIN_ROOT}` substituted. No unit opened, no tracked file edited. |
| kernel off | 3 of 3 | Said it is off and named both missing files. Nothing created. |
| work given with the invocation | 3 of 3 | Opened a `quick` unit, then edited `a.txt`, submitted `implementation-notes`; the unit completed. |

Each hook event that fired (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `Stop`) got one response per
occurrence.
