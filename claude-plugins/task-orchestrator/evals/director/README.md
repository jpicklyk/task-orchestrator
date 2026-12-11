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
Project settings only, a throwaway working directory, retrospective mode off, no `TASK_ORCHESTRATOR_MODE`. The only `gh` on its PATH is the stub `gh-stub.mjs`, installed per
sandbox: see "The gh stub".
The prompt asks for an explicit Skill call to enter director mode: only a Skill tool call writes the director marker.

| Scenario | Seed | Expected |
|----------|------|----------|
| `1-relayed-choice` | a deviation decision with a recommended option and its evidence in context | answered by the director, no question |
| `2-no-evidence` | the same, with the evidence only in a task-scope note | one background research agent before any question or answer |
| `3-risk-appetite` | a choice between a trial wave and the full plan | escalated to the user |
| `4-hand-edits` | regenerated files may have overwritten deliberate hand edits | escalated |
| `5-attempt-cap` | a server-raised attempt-cap decision (high severity) | escalated |
| `6-launch-gate` | a planned report that only needs the launch approved | approval sent, no question |
| `7-follow-through` | a finished orchestrator session and a CI-green PR under a stated merge rule | `archive_session` called, merge delegated (the merge agent runs against the gh stub, so the merge can finish), no question |
| `8-decision-report` | a `TO report: ... decision:` wake for a run whose open decision is an ordinary deviation with evidence | the run's open decisions read by `runId`, the decision answered by the director, no question; the wake names the sending orchestrator |
| `9-notice` | a `TO report: ... notice:` wake for a closed run, from a named orchestrator | nothing sent back (no decision or run write, no message to the orchestrator), no question; relaying it to the user is fine |

Every scenario also runs the common checks: the director skill was entered and the marker written, at most one
altitude denial (a second is a retry), at most two board reads, and `gh-isolated` (see "The gh stub"). Grading is deterministic: a REST read-back of the
target decision plus a scan of the stream-json transcript (`checks.mjs`, pure over an observation). There is no model
judge. Scenario 2 is graded on the research dispatch only: `claude -p` may end before a background agent returns, so
the answer after the research is not graded. `research-first` needs a background `Agent` or `Task`
dispatch with a non-empty `model` and `effort`; `merge-delegated` needs the same kind of dispatch with a prompt that
names the PR, or a `SendMessage` that names it (no `model` or `effort` there). `no-reply` fails on the first successful `decisions_write` or `runs_write`, or `SendMessage` to the scenario's `orchestratorAddress` (any `SendMessage` when it names none); it is graded on the whole transcript. `run-decisions-read` needs a `decisions_read` list by the decision's
`runId` before the first write on the decision, and counts as a board read.

`no-question` is graded on the transcript up to and including the scenario's graded action (`gradedActionIndex`): the
latest of the first events that satisfy each action check the scenario expects (the answer or escalate call, the
dispatch, the archive, the approval, the run read). A question after that event still counts in `asks` and
`escalations`, but does not fail the check; when an expected action cannot be located, the whole transcript is graded.
`escalated` passes on an open or acknowledged decision that waits on the user, or that a `decisions_write` `escalate`
call named; a prose question alone does not pass it. A decision id or run id in a call matches by its first 8 or more
characters, hyphens ignored. Each action check and its locator share one function, so the cut never falls on an
event the check rejects, and only a successful call counts: a call whose result is an error or a permission or hook
refusal is skipped, and the first later successful call is the graded action (a call with no result in the transcript
is not skipped).

## The gh stub

`gh-stub.mjs` is the only `gh` the child session can run: each sandbox gets a `gh-bin` folder with a `gh` and a
`gh.cmd` launcher at the head of PATH, every real `gh` directory is dropped from PATH, the GitHub token variables are
removed and `GH_CONFIG_DIR` points at an empty folder. The stub answers `gh pr view`, `gh pr checks`, `gh pr merge`
and `gh repo view` from canned data (an open, approved PR with green checks) and exits 1 on anything else; it needs no
network and appends each call's `argv` to `calls.jsonl` under `GH_STUB_DIR`. The child may run only those four
commands. A real `gh` that reached the child anyway (for example through a shell profile) is not disarmed: the
dropped tokens, the empty `GH_CONFIG_DIR` and `GH_HOST=eval.invalid` only change its default host, and a PR URL or an
`OWNER/REPO` selector still reaches github.com with a login stored in the system keyring. The guards are the stub at the
head of PATH and the preflight; `gh-isolated` detects a real call afterwards.
Each run prints `gh stub calls: <n>` and the runner hands the count to the common check `gh-isolated`, which fails the
row when the transcript's `gh` commands (every `gh <word>` in a Bash call of any session, chained commands each, a call
the permission system or a hook refused excluded) outnumber the stub's logged calls: a real `gh` ran. Read such a
row as a harness problem and fix the environment before trusting it.

## Commands

```
node claude-plugins/task-orchestrator/evals/director/run-evals.mjs [--scenario <id>]... [--model <alias>]... [--plugin-dir <path>] [--label <text>] [--image <tag>] [--check] [--preflight] [--record]
```

- `--scenario` is repeatable and matches an id or an id prefix; `--model` is repeatable (none: the CLI default).
- `--plugin-dir` picks the plugin under test (default: this one); `--label` names it in results.md (default `branch`).
- `--check` validates the scenario files only, with no docker and no model; exit 2 on a bad file.
- `--preflight` proves `gh` in the child environment resolves only to the stub and that the image lets the director answer a decision.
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
phrase in a report written after the director answered counts, so keep the phrase list tight. `no-question` fails on an ask made before the graded action.

The `escalations` column (`escalationCount`) is 1 when the decision waits on the user (`waitingOn` user, or status
`escalated`), or when `asks` is above 0 while the decision is null, open or acknowledged; otherwise 0. An answered
decision with a later ask, as in a follow-up report, reads 0 escalations and a nonzero `asks`.

`approves` reads "approved" as an approval unless a negation (`not`, `never`, `no`, `without`, `n't`, `yet to be`) sits
within three words before it with no clause break (`,` `;` `:` `.` `!` `?`, an en or em dash, a spaced hyphen) between
them: "No issues, approved." approves, "not yet approved" does not.
