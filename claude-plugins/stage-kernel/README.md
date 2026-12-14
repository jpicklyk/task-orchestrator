# Stage kernel (experimental)

Stages, gates and skill injection for one unit of work. Splitting and running the work is left to the
agent. It is a Claude Code plugin with its own version.

## Install

From the marketplace. This works from the next release: until that release moves `stable`, the branch does
not carry this plugin.

```
/plugin marketplace add jpicklyk/task-orchestrator#stable
/plugin install stage-kernel@task-orchestrator-marketplace
```

Installing and enabling it is the opt-in: it then runs in every project that has its own
`.taskorchestrator/config.yaml`. To limit it to one project, install it at project scope, from that
project's folder:

```
claude plugin install stage-kernel@task-orchestrator-marketplace --scope project
```

`/plugin disable stage-kernel@task-orchestrator-marketplace` turns it off.

Or load it from a checkout for one session, from the project folder:

```powershell
claude --plugin-dir <checkout>/claude-plugins/stage-kernel
```

At session start, if the project has `.taskorchestrator/config.yaml`, it builds
`.stage-kernel/workflow.json` from it and tells the agent how to open and drive a unit. A hand-written
`workflow.json` is never overwritten, and `.stage-kernel/` ignores itself in git.

A config or `workflow.json` is the project's own when it is in the current folder or one above it up to the
git repository root, in the main checkout of a linked worktree, or in Claude Code's project folder.
Outside a git repository only the current folder and the project folder count. Nothing above the
repository counts, and nothing in your home folder does.

`/stage-kernel:stage-kernel` shows those instructions again and re-reads the config, for use after the
config changes. Only you can invoke it.

## Core or kernel?

The kernel is a lighter alternative to the core `task-orchestrator` plugin: it gates one unit of work
from files in the project, with no server and no board. The engineering plugin's skills work with
either. In a project that runs on the kernel, turn core steering off in `.taskorchestrator/config.yaml`,
so the two do not both direct the session:

```yaml
extensions:
  claude-code:
    steering: off
```

## Build and test

Needs Node 22.15 or later, nothing else: the built file is committed, and the YAML parser the converter
uses is under `vendor/`. After changing `src/`, rebuild and commit `dist/stage-kernel.js`. Run these from
this folder:

```powershell
node tools/build.mjs          # writes dist/stage-kernel.js
node tools/build.mjs --check  # fails when the committed file is stale
# Type stripping is experimental in Node; only that warning is silenced.
node --disable-warning=ExperimentalWarning --experimental-strip-types --test "test/*.test.ts"
```

The scripts in `package.json` pass the same `--disable-warning=ExperimentalWarning`, for the same reason:
it silences the warning for Node's experimental type stripping and no other.

`npm run typecheck` checks the types in `src/` after `npm install`; TypeScript is the one dev dependency.

## Model

- **Definition** (`workflows/feature.json`): workflows of ordered stages. A stage lists the skills and
  rules to load on entry and the evidence needed to leave. Traits add skills, rules, evidence or whole
  stages, when asked for by name or when a `when` condition matches (changed paths, or a fact).
- **State**: one record per unit (workflow, traits, facts, current stage, evidence). No tree or edges.
- **Engine**: `apply(definition, state, op) -> { ok, state, events, result | error }`. It reads no
  clock, file or network. A refused operation changes nothing.
- Whether a stage has passed is worked out from the evidence each time, so it reopens by itself when a
  trait switches on or the revision moves.

| Operation | Does |
|---|---|
| `enter` | Opens the unit if new. Returns skills, rules, guidance and the exit checklist. |
| `submit` | Takes evidence for an entered stage. Passes, or names what is missing. |
| `status` | One unit, or all. |
| `check` | Read-only checkpoint: `allow`, or what is missing. |
| `loaded` | Records loaded skills, for `enforceSkills`. |
| `abandon` | Stops gating a unit, with a reason. |

| Evidence kind | Accepted when |
|---|---|
| `note` | It has text within the length limits. |
| `command` | It names the command and its exit code is 0. |
| `verdict` | It says pass, or fail with findings. A fail returns the unit to `onFail`, and no bound evidence is taken at that revision again. |
| `approval` | The actor is `user`. |

`independentOf: "build"` (or `"build/tests"`) refuses an actor who submitted there, in either order. `bindsRevision` makes
evidence stale when `facts.revision` changes.

## Use

Command line, with a state file:

```powershell
'{"op":"enter","unit":"f1","workflow":"feature"}' | node dist/stage-kernel.js apply --def workflows/feature.json --state state.json
```

With no flags, stdin is `{definition, state, op}` and stdout carries the new state.

From a script that cannot import modules, evaluate the file's text and call
`globalThis.StageKernel.apply(...)`.

## From a Task Orchestrator config

At session start the agent is told each type's purpose, what it asks and which skills it loads. The purpose is
`extensions.stage-kernel.types.<name>`, or else the comment written on the type.

A review verdict's guidance asks for an independent reviewer unless the change is small; it is a request,
not a gate.

No converted note demands a different actor, so one session may build and review its own work. Set
`extensions.stage-kernel.enforceIndependence: true` to refuse that: a verdict then needs someone who
submitted nothing in `work`, and `independent_of` is enforced. Actor names are still whatever the caller says.

| Config | Kernel |
|---|---|
| Type | Workflow with stages `queue`, `work`, `review` |
| Note | Evidence, with its guidance, skill, length limit and seat as `owner` |
| Note with `purpose: findings-register` | A verdict: fail returns to `work` |
| `independent_of: [seat]` | Advisory: a seat is a role, and the agent decides who fills it |
| Seat skills and rules | Stage entry; rule text is read from the project's `.taskorchestrator/rules/<name>.md` |
| Traits, `default_traits`, `applies_when` | Traits; `applies_when` is listed on entry for the agent to judge |

Not carried: seat agent, model, effort and order, trait dispatch (so traits that only pick a model are left out), the orchestrator binding, run steps,
lifecycle, and every purpose but the findings register.

A skill the project does not have (no folder in the project's or your `.claude/skills`) is left out and
reported at session start. Plugin and built-in names are not checked. To refuse evidence until a stage's
skills are loaded, set `extensions.stage-kernel.enforceSkills: true` in the config.

Only the project's own rule files are read. In a project that relies on the core plugin's bundled rule
text, the stage names the rule without its text, and a session does not say so.
`node <plugin>/tools/from-config.mjs <project folder> <out.json>` lists each as `rule text not found: <name>`,
with everything else it did not carry over.

One difference from Task Orchestrator to know about: no note asks for a test run, so no converted stage
holds command evidence.

## In a Claude Code session

- The agent works through `node adapter.mjs apply`, which stamps the revision (tree hash of the working
  copy) and the changed files from git, replacing whatever the agent claimed.
- `Stop`: blocks once if any open unit still owes evidence in any stage, entered or not, showing the shape
  of each item. Approvals are the user's, so they never block it.
- `UserPromptSubmit`: a message that is exactly `accept` or `accept <unit>` records that unit's waiting
  approval. `apply` refuses `actor: "user"`. In a converted config, a note with `satisfied_by` is an approval.
- `SubagentStart`: tells a dispatched agent the active unit, what the stage owes and how to submit it.
- `SubagentStop`: blocks only an agent whose type's last name part is a seat (an item owner), and only for
  that seat's items. A `general-purpose` agent is let go; the session's own `Stop` still checks.
- `PreToolUse`: denies `gh pr merge`, and `git merge` into the main branch (`origin/HEAD`'s, `main` or
  `master`), until `before-merge` passes. A `git merge` is judged by the committed tree of the branch coming
  in, so what was reviewed must be what is committed. Merging main or its remote into a branch is not
  watched.
- `PostToolUse` on `Skill`: records the skill.
- What fails closed: only the merge check. An error while it runs, such as state or a definition it cannot
  read or a ref git does not know, denies the merge. A hook that cannot get that far does not: a payload that
  is not JSON, a built file that does not load or a missing `node` lets the command run. `Stop`,
  `SubagentStop` and the other events never fail closed.
- With no unit open, `Stop`, `SubagentStop` and a skill load leave the working copy unhashed, so a finished
  unit's verdict that has gone stale shows at the merge check, not at `Stop`.

## What it does not enforce

Everything here is cooperative. It catches an agent that forgets or skips, not one that cheats.

- Actor names and exit codes are whatever the caller says. `apply` refuses `user`, but the raw CLI does not.
- The state file can be edited, and the raw CLI accepts any revision.
- Work that never opens a unit is not gated.
- Checkpoints look at every unfinished unit, plus the finished one that last recorded a verdict or command.
  A unit left open by an earlier or parallel session blocks Stop and merges until it is finished or
  abandoned. `SubagentStop` looks only at the active unit.
- Abandoning a unit releases it; the reason is recorded, nothing checks it.
- A subagent whose agent type matches no item owner is never held.
- With `enforceSkills`, a stage wants every seat's skills before it takes any evidence, so a test
  author's submission waits for the implementer's skills.
- Only `gh pr merge` and `git merge` are watched: `git pull`, `rebase`, `cherry-pick`, `reset` and a push
  to main still land work unseen, as does a merge run through a script or alias.
- The merge check is not tied to a branch, so merging an unrelated branch while a unit is open, or after
  the last verdict, is denied.
- A failed verdict refuses that revision from then on, but any edit makes a new revision, so it
  forces a change, not a fix.
- A verdict or command goes stale on a new revision; a note does not, so editing the plan after review
  reopens nothing.
- The definition is read fresh each time, so editing it changes units already in flight.

## Checked and not checked

- Checked by the tests: the engine; the built file in a bare `vm` sandbox and in an empty folder; parallel
  writers; the adapter in throwaway git repositories and a worktree; a copy of the plugin alone.
- Not checked: types in the tests and the adapter, a real Code Mode script, the desktop app, the skill
  after compaction, macOS. The `SubagentStart` text for a stage not yet entered has a test but no live
  run.
