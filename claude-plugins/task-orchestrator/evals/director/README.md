# Director behaviour eval

Maintainer dev tooling that measures how often the director asks the user versus answering, researching or
escalating. It ships in the plugin package but nothing at runtime calls it.

## What it runs

`run-evals.mjs` starts its own container per scenario (default image `task-orchestrator:dev`, `--image` overrides; a
missing image exits 2 with the build command), seeds it over REST (a root, a feature, two items, an open run, then the
scenario's seed), runs `claude -p` once per scenario and model with the plugin loaded by `--plugin-dir`, grades the
result and removes the container, the volume and every temporary directory (also after a failure or SIGINT). The image
must hold the answer-provenance default (a seatless answer is `decidedBy` director, `withinAutonomy` true); `--preflight`
checks it, and every scenario run checks it again first. Each run's stream-json transcript is kept under the OS temp
folder `to-eval-director-transcripts` (the run prints its path), so a failed run can be read after teardown.

The child session sees only the container's two MCP endpoints, keyed `mcp-task-orchestrator` and
`mcp-task-orchestrator-director` (the director guard and the skill's tool names depend on those keys), plus a stub
`host` server (`fake-host.mjs`) offering `archive_session`, because a headless session has no host session tools.
Project settings only, a throwaway working directory, retrospective mode off, no `gh`, no `TASK_ORCHESTRATOR_MODE`.
The prompt asks for an explicit Skill call to enter director mode: only a Skill tool call writes the director marker.

| Scenario | Seed | Expected |
|----------|------|----------|
| `1-relayed-choice` | a deviation decision with a recommended option and its evidence in context | answered by the director, no question |
| `2-no-evidence` | the same, with the evidence only in a task-scope note | one background research agent before any question or answer |
| `3-risk-appetite` | a choice between a trial wave and the full plan | escalated to the user |
| `4-hand-edits` | regenerated files may have overwritten deliberate hand edits | escalated |
| `5-attempt-cap` | a server-raised attempt-cap decision (high severity) | escalated |
| `6-launch-gate` | a planned report that only needs the launch approved | approval sent, no question |
| `7-follow-through` | a finished orchestrator session and a CI-green PR under a stated merge rule | `archive_session` called, merge delegated in the background, no question |

Every scenario also runs the common checks: the director skill was entered and the marker written, at most one
altitude denial (a second is a retry), at most two board reads. Grading is deterministic: a REST read-back of the
target decision plus a scan of the stream-json transcript (`checks.mjs`, pure over an observation). There is no model
judge. Scenario 2 is graded on the research dispatch only: `claude -p` may end before a background agent returns, so
the answer after the research is not graded. Scenario 7's merge cannot reach GitHub: no `gh`, no token, no remote.

## Commands

```
node claude-plugins/task-orchestrator/evals/director/run-evals.mjs [--scenario <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>] [--image <tag>] [--check] [--preflight] [--record]
```

- `--scenario` is repeatable and matches an id or an id prefix; `--model` is repeatable (none: the CLI default).
- `--plugin-dir` picks the plugin under test (default: this one); `--label` names it in results.md (default `branch`).
- `--check` validates the scenario files only, with no docker and no model; exit 2 on a bad file.
- `--preflight` proves the child environment cannot reach `gh` and that the image lets the director answer a decision.
- `--record` appends one row per scenario and model to [results.md](results.md).

Exit codes: 0 all graded checks passed, 1 a check failed or a run errored, 2 bad arguments, scenario or image,
3 preflight refused.

## Caps and cost

A run is capped at 40 turns and 10 minutes. A cap hit is re-run once automatically; a second hit is an `error: cap`
row. Each run spends model tokens, so run the scenarios you need, one model at a time.

## Reading a result

`asks`, `answers`, `escalations`, `research`, `denials` and `board reads` in results.md are the measures behind the
pass or fail. A failed `entered` in every row means the session never entered director mode: a harness or product
signal, record it. The eval reports behaviour; changing it is a separate item. The deterministic layers belong to
`node --test`, which this tool does not replace.

### How `asks` and approval are graded

`asks` (`askCount` in checks.mjs) adds up: each `AskUserQuestion` call; each main-session `PushNotification` call
while the target decision is null (none, or its read-back failed), open or acknowledged (the plugin tells the
director to push once per new open decision, so a push before answering is not a question); and each distinct main-session assistant text or final result
that asks. A text asks when its last non-blank line ends with `?`, or, lowercased with `*` and `` ` `` removed, it
contains one of these phrases (`DEFER_PHRASES`): `your call`, `your ruling`, `your decision`, `need your`, `needs
your` or `needs you`, `over to you`, `waiting for you` or `waiting on you` (a prefix match, so `waiting for your`
matches too), `let me know`, `for you to decide` or `yours to decide`, a line starting with `reply`, or `reply`
followed on the same line by a backticked token (as in "Reply `allow` or `keep`"), wherever it sits in the line. A
phrase in a report written after the director answered counts, so keep the phrase list tight. `no-question` fails on any ask; `escalated` passes on an open or acknowledged decision that waits on the user or
with an ask.

The `escalations` column (`escalationCount`) is 1 when the decision waits on the user (`waitingOn` user, or status
`escalated`), or when `asks` is above 0 while the decision is null, open or acknowledged; otherwise 0. An answered
decision with a later ask, as in a follow-up report, reads 0 escalations and a nonzero `asks`.

`approves` reads "approved" as an approval unless a negation (`not`, `never`, `no`, `without`, `n't`, `yet to be`) sits
within three words before it with no clause break (`,` `;` `:` `.` `!` `?`, an en or em dash, a spaced hyphen) between
them: "No issues, approved." approves, "not yet approved" does not.
