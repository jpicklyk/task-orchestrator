# `run-wave/snapshot-v1` — field reference

The skill builds this object once per run (Step 2) with the `snapshot` helper subcommand when a REST API URL resolves, else by hand, and writes it to
`<scratchpad>/run-wave/pre-<key>/snapshot.json` (key: the first 8 hex of the ancestor id, dashes removed and lower
case, else of the first item id, else `root`) — no `runId` exists yet at that point, so the path carries
no `<runId>/` segment, and the key keeps two targets planned at once apart. Once `plan` (Step 3) returns a `runId`, the skill copies this same
snapshot alongside the returned plan document to `<scratchpad>/run-wave/<runId>/snapshot.json`
and `<scratchpad>/run-wave/<runId>/plan.json`; every later step reads from that `<runId>/` pair.

This is the field list. The by-hand guidance on HOW to fill each field lives in `SKILL.md`
Step 0 (capability probe) and Step 2 (the snapshot calls table); the `snapshot` subcommand fills every field below by the rules in
[The snapshot subcommand](#the-snapshot-subcommand).

```
{contract, rootId, ancestorId|null, capturedAt, features[], rulesServed:[{key, rulesVersion}],
 candidates:[{id, short, title, priority, complexity?, rank?, createdAt?, type, role, parentId, traits[], hasChildren, source:"ready"|"work"}],
 blocked:[{itemId, role, blockType, blockedBy:[{itemId, role, effectiveUnblockRole, satisfied}]}],
 schemas:{<itemId>: {status:"ok"|"not-found"|"unavailable", type, configFingerprint, configSource,
          notes:[{key, role, required, purpose?, seat?, owningSeat?, independentOf?, skill?, skills?, skillMode?, lane?, maxLength?}], seats?, defaultSeats?, dispatch?, dispatchBySeat?, resources?, orchestrator?}},
 scopes?:{<itemId>: {files:[string], dependsOn?:[string]}},        // only candidates joined to a same-parent candidate by an unsatisfied dependency edge
 carryIns?:{<itemId>: {keys:[string], dispositions:string|null}},  // only candidates with >=1 carry-in-* note
 missingNotes?:{<itemId>: [string]},                    // only queue candidates lacking a required note the orchestrator owns
 otherRuns?:[{runId, label, status, scopeId|null, worktree|null, branch|null, members:[short], claims?:{<short>: [string]}}],  // only when another run is open or paused on the root
 noteOwners:{<itemId>: [{key, seat}]},                 // only for role=work candidates (S4 resume)
 parents:{<id>: {role, canAdvance, missing[]}},         // S11
 profile:{…parsed run-profile.json, or {} when absent},
 runSteps?:[{step, when, rule?, skill?, appliesTo?}],     // only when features lists runSteps and config declares run_steps
 probe:{…verbatim output of the `probe` subcommand},
 git:{repoRoot, originMain, worktrees:{<path>: {branch, head}}}}
```

## Fields not spelled out by name above

- `profile` — the parsed `.taskorchestrator/run-profile.json`, or `{}` when the file is absent.
  `plan` applies the project-profile defaults itself (`worktreeRoot`, `branchPrefix`, `maxItems`,
  `review`) and carries `appendOnlyFiles` (repo-relative glob patterns, canonicalised
  into `args.project.appendOnlyFiles`; see post-run.md) — the skill never fills those defaults in by hand before writing the
  snapshot.
  Stage `dispatch` model and effort never come from the profile: the seat entry's own `agent`, `model` and `effort`, then
  the trait's phase dispatch, then its per-seat override, field by field. `plan` refuses a seat (the run-inserted
  extractor and the review lanes included) whose model or effort resolves to nothing; only the inserted extractor falls
  back to a class (`extraction`, with the project dispatch overlay applied; see `task-orchestrator:model-effort`). A profile
  that still carries `defaultModels` gets one plan warning and the key is ignored.
- `probe` — the verbatim JSON the `probe` subcommand prints (`pluginVersion`, `phase0Hooks`,
  `hookMarkers`, `workflowSizeGuideline`, `allow`, `serverCompat`, `mcpServerKey`, and whatever else
  it emits - copy it as-is, do not curate the fields). Required. `chooseEntry` reads `probe.phase0Hooks` for entry
  mode and `plan` copies `probe.pluginVersion`/`probe.workflowSizeGuideline` into
  `capabilities`/`sizeGuideline`. `mcpServerKey` is the registered orchestration entry key (null when
  none); `plan` copies a non-null one into `capabilities.mcpServerKey`, which names the tools on every
  seat prompt's TOOLS line (absent means `mcp-task-orchestrator`). `plan` copies `allow` into
  `meta.allow`; the `planned` report names its false members on the `needs:` line (under Method B it leaves `workflow` out, since that method makes no Workflow call; `meta.allow` stays verbatim). `serverCompat` is checked in Step 0 F2 (non-null stops the run);
  `probe --no-server-check` skips that network check and `--api-url <url>` overrides the resolved URL.
- `schemas[].seats` - copy the served `seats` whole from the `items_read` `schema` answer: each entry's `skills` and `rules` (plain lists), `agent`, `model`, `effort`, `writes` and `transitions` included. A seat's `skills` list becomes `seatSkills` on its stage (and `reviewSeatSkills` on the plan item for review lanes), honoured only when `features` lists `seatSkills`; its `rules` list goes through `hooks/lib/seat-rules.mjs` `seatRulesFor`. A seat that declares no list is bound to nothing: the plugin keeps no defaults by seat name. Both workflows' prompts then carry one SEAT SKILLS line. `schemas[].defaultSeats`, served for a seat-less or schema-free item, is copied the same way; `plan` excludes such an item with `no declared seats`, since a type whose items run in a run declares its seats.
- `schemas[].notes[].maxLength` - optional, copied from the note's `maxLength` in the `items_read` `schema` answer when that is an integer of 1 or more, and left out otherwise. `plan` turns it into `noteLimits` on the stage that owns the note, and `reseat` then gives a fix seat a limit sentence for each note key its FIX CYCLE line names that the stage limits. Without it the plan carries no `noteLimits` and a fix seat gets no limit sentence.
- `ancestorSchema` - optional, the scope parent's own `items_read` `schema` answer, projected like a `schemas` entry, when the snapshot has an `ancestorId` and the read answers. When it has review-role notes, `plan` refuses a run whose feature review seat (its first declared review seat, else `reviewer`) resolves no model or effort, so the gap shows at plan time rather than at the feature review.
- `schemas[].notes[].purpose` - optional, copied from the note's served `purpose` (0015) when a non-empty string. `plan` finds the closure record, dispatch provenance, findings register, finding dispositions, fix-cycle rulings, carry-in record and run pointer by it; a note without one is read under today's key, and the plan's `meta.purposeFallbacks` names each type that was (reported once per type as run friction).
- `schemas[].notes[].independentOf` - optional, copied from the note's served `independentOf` when non-empty. The seat that owns such a note authors independently of the named seats: `plan` gives its stage the `independent-author-v1` contract and, in work with `reads_exclude`, inserts the declarations extractor before it. Without it no stage is an independent author, whatever its seat's name.
- `schemas[].notes[].owningSeat` - optional, copied from the note's served `owningSeat` in the `items_read` `schema` answer when the answer carries the member (a string or null, null kept), and left out otherwise. When `features` lists `orchestratorNotes`, `plan` reads note ownership from it: a note owned by `orchestrator` is the item's `orchestratorNotes`, and a stage owns the notes of its phase whose `owningSeat` is its name. Likewise `schemas[].seats[].writes` and `transitions` are copied with the rest of `seats`; with `seatWrites` the stage's `writes`, `protocol` and `transitions` come from them.
- `schemas[].notes[].skills` and `schemas[].notes[].skillMode` - optional, copied from the note's `skills` array and `skillMode` in the `items_read` `schema` answer when present (the server emits `skills` only for two or more skills and `skillMode` only as `method-on-diff`), and left out otherwise. `review-wave` args turn them into a lane id `<seat>.<skill>--<skill>` and a stage `skillMode`; without them a multi-skill note gets its first skill only and a `method-on-diff` note loses its diff filter.
- `schemas[].notes[].lane` - optional `{output, after?}`, copied from the note's `lane` in the `items_read` `schema` answer when declared (review-role notes only), and left out otherwise. `review-wave` args turn it into the lane's stage `output` (`findings-v1` for `findings`, else `review-v1`) and `after` (the ids of the lanes holding the named note keys); without it every lane is a verdict lane and unordered.
- `profile.verify[].appliesTo` — optional, a non-empty array of repo-relative glob patterns (same
  segment-glob matching as `appendOnlyFiles`, case-insensitive). `promptVerify` renders the entry only when
  some planned file (planner `mainFiles`, `docFiles`, `testFiles`, `existingTestEdits[].file`) matches;
  otherwise `SKIP <name>: appliesTo matched no planned file`. With no planner output the entry renders.
- `profile.knownRed` — optional array of `{test, reason, expires?, tracking?}` (`expires` as `YYYY-MM-DD`, or
  `tracking`, required). `plan` copies live entries into `args.project.knownRed` and drops one whose
  `expires` is before the plan date with a warning `knownRed <test> expired <date>`.
- `profile.redProofShapesWithoutOrchestrator` - optional array of non-empty strings: the red-proof shapes that
  leave the orchestrator nothing to run. `plan` copies it, trimmed, to `args.project.redProofShapesWithoutOrchestrator`;
  `verify` matches each item's shape against it (`methods/red-proof.md`). The planner writes the shape as free
  text, so a project that lists shapes must tell its planner, in its own rules, to write one as exactly `<entry>` or
  `<entry>: <detail>`; any other wording takes an orchestrator turn.
- `runSteps` - optional, the `runSteps` member of the `config` `effective` answer for `rootId`, read only when
  `features` lists `runSteps` and left out when the answer has no such member: the project's declared post-run,
  post-merge and accept steps. Its entries have the `profile.postRun` shape without `command`, which stays in the
  checkout. When present and `features` lists `runSteps`, an empty list included, `plan` takes `meta.postRun` from it
  and ignores `profile.postRun`.
- `profile.postRun` - deprecated, honoured for one release: optional array of `{step, when, rule?, skill?, command?, appliesTo?}`, the
  declared steps when there is no `runSteps`. Each entry names a `skill` (a skill name, a non-empty string)
  for its procedure, a `rule` for its must-dos, or both. `step` and `rule` are rule keys (lowercase letters,
  digits, dot, underscore, hyphen; start alphanumeric; 1-100 characters), `when` is `post-run`, `post-merge` or
  `accept`, `command` a non-empty string, `appliesTo` the same pattern list as `profile.verify[].appliesTo`; unknown entry keys are ignored.
  `plan` copies the entries of the list in force in order to `meta.postRun` (`[]` when neither declares one); `post-run-steps` selects them.
  When `profile.postRun` is in force and holds entries, `meta.warnings` says why: the server does not serve
  `run_steps`, or config declares none.
- `profile.review` - optional: `"handoff"`, `"generic"` or `{mode, skill?, step?, onFail?}` (`mode` handoff or
  generic; `skill` required for handoff; `onFail` `stop` or `fix-cycle`, default `fix-cycle`; unknown keys
  ignored). `plan` copies the normalized value to `meta.review`: absent or `"generic"` is
  `{mode:"generic", onFail:"fix-cycle"}`, `"handoff"` is `{mode:"handoff", onFail:"fix-cycle"}`, an object keeps
  its `mode` and `onFail` plus `skill` and `step` for handoff only. A profile without either key plans as before.
- `profile.runBudget` — optional `{attemptsPerSeat?, maxActiveSeats?}`: when set,
  `plan` copies it to `meta.runBudget` and `run-ops --phase open` sends it as the run's `budget`
  (absent means no cap; the server refuses a budget above its configured ceiling). `plan` also copies
  the snapshot's `ancestorId` to `meta.scopeId`, the run's `scopeId`.
- `noteOwners` — optional, `role:"work"` candidates only: `{key, seat}` per note whose
  `notes_read(select:"list")` entry shows `owner.seat` (shown only when the caller may see
  attribution). A resumed work seat whose every owned note is owned by that seat is skipped; a note
  with no owner row never skips a seat.
- `scopes` - optional. One entry per candidate that an unsatisfied dependency edge joins to another candidate with the same `parentId`, and, when `otherRuns` is non-empty, one per candidate. `files` is every repo path the item's planner queue note or summary names as a file to edit (including `Shared file, lock-serialized:` lines); `dependsOn` is the ids (short or full UUID) on its `Depends on <id>:` lines. Only the extracted paths and ids enter the snapshot, not the note body. In `shared` mode `plan` compares canonical `files` for exact equality (backslashes become `/`, empty and `.` segments dropped, drive letter lowercased, a `git.repoRoot` prefix stripped; entries with `*` or `?` are skipped) and puts one advisory `shared-file edge` string in `meta.warnings` per edge whose two scopes share a file and whose dependent has no matching `dependsOn`. A directory-vs-file overlap and a blocker that is not a candidate get no warning. `explain` prints the warnings on a `Warnings:` line.
- `otherRuns` - optional, absent when none. Every open, then every paused run on the root, whatever its hints (the server refuses a member of any run not closed): `label` is the run's `label`, else `hints.plan`, else the first 8 hex of `runId`; `worktree` and `branch` are the run's hints of those names (`run-ops` writes them in shared mode), else `null`; `members` is the distinct lower-case shorts of its `runs_read` `frontier` `ready`, `inFlight` and `waiting` lists (a terminal member, or one under a live claim outside the run, is not listed: the server's `duplicate` on `open` stays the backstop). `claims` holds the run's file claims: the `scopes` file entries keyed by a member short, as `{<short>: files}`. With `otherRuns`, `plan` first defers a candidate whose id a member prefixes (`member of run <label>`), then each remaining candidate, in priority order, whose `scopes` files overlap a member's file claims by the per-item overlap rule of post-run.md (`appendOnlyFiles` exempt): `overlap <short> on <files> (run <label>)`. Either candidate leaves the planned set with its own `blocked` entries, so a dependent defers cross-run. A candidate or member that names no files has no file claims. `plan` also refuses (exit 3) a planned worktree path (normalized, case-insensitive) or branch (case-insensitive) equal to an entry's `worktree` or `branch`: `plan: worktree <path> (branch <branch>) is in use by open run <label>; pass --worktree and --branch with a distinct pair, or --mode per-item`. A run opened before `run-ops` wrote those hints is not detected.
- `carryIns` - optional. One entry per candidate that has at least one note key starting `carry-in-` (from `notes_read(select:"list", itemId)` with no `keys` filter); `keys` is those keys, `dispositions` is the body of the item's `carry-in-dispositions` note (`notes_read(select:"get", itemId, key:"carry-in-dispositions")`), or of the `## Carry-in dispositions` section of its planner queue note, else `null`. This is the one place a note body enters the snapshot. `plan` drops `carry-in-dispositions` and duplicates from `keys`, copies the result to each item's `carryIns`, and lists in `lateCarryIns` the keys of an item with no planner stage that no disposition line covers (a line covers a key only when it starts with the exact `<key>:`).
- `missingNotes` - optional. One entry per queue candidate whose schema has a required queue note owned by `orchestrator` that its `notes_read` list does not show; the value is those keys. `plan` defers the candidate `missing note <keys>` (with its dependents, as for another run's member), since its start would be refused `gate_blocked` and no seat writes that note: the orchestrator writes it, then re-plans.
- `git.repoRoot` — `git rev-parse --show-toplevel`, forward-slashed, no trailing slash. Required:
  `plan` derives every item's `worktree`/`branch` path from it in `per-item` mode and (absent a
  `--worktree`/`--branch` override) in `shared` mode too.
- `candidates` — besides the ready and `role:"work"` items, include every non-terminal item in the target scope that `items_read(select:"blocked")` reports as blocked only by other candidates, with `source:"ready"`. `items_read(select:"next")` does not return them, and the planner reports any blocked item missing from `candidates` as `not projected`. Under `--entry pre-entered` an in-run edge becomes a cross-run deferral.
- `candidates[].traits` — the item's top-level `traits` array, as `items_read` `get`, `list` and
  `next` render it (the compact and full views both carry it). An absent `traits` member means `[]`,
  not an error.
- `blocked[]` — from `items_read(select:"blocked")`: `itemId` is the entry's `id`, `blockType` its
  `blockType`, and each `blockedBy` entry is one of its `blockers` (`id` → `itemId`, `role`,
  `threshold` → `effectiveUnblockRole`, `satisfied`). An explicit entry may also carry `reason`,
  `decisionId` and `resumable`, copied from the entry (all optional); the planner names them in the
  exclusion reason.
- Id forms - `candidates[].id` is identity and must be the full UUID (`items_read` `get`); it keys
  `schemas`, `scopes`, `carryIns` and `noteOwners`. Reference fields (`blocked[].itemId`,
  `blockedBy[].itemId`, `candidates[].parentId`) may be a full UUID or 8-32 hex characters, as the
  compact `blocked` and `next` views answer them (`blockers[].id` is a full UUID there). The planner
  resolves each reference to the unique candidate whose id starts with it before joining. No match
  keeps the reference as given: an unmatched `blocked[]` entry defers that item as `not projected`,
  while an unmatched `blockedBy[]` reference becomes a cross-run deferral. More than one match is
  a validation error naming `ambiguous`. `parentId` equality uses the same prefix rule.
- `parents` — from `items_read(select:"context", itemId:<parent>)`: `role` is `item.role`,
  `canAdvance` and `missing` are `gateStatus.canAdvance` and `gateStatus.missing`.
- `rulesServed` — the `config` `rules` list (`{key, rulesVersion}` per rule) for `rootId`.
- `schemas[].orchestrator` - the served orchestrator binding `{rules?, skills?, traits?: [{name, rules?, skills?}]}` (each a list of strings), copied verbatim from the `schema` answer when it carries one, in the `ok` and the `not-found` form; absent otherwise. `plan` builds the one line `args.orchestratorLine` from it: the first planned member's root lists, then every planned member's trait additions in member order, filtered by `rulesServed`. `explain` prints it.

## `validateSnapshot` errors this shape introduces

Structural checks beyond the ones already documented in the helper's own doc comment:

- `item <id>: orchestrator must be an object`, `item <id>: orchestrator.rules must be an array of strings` and the same for `skills`, `item <id>: orchestrator.traits must be an array of objects with a string name`, `item <id>: orchestrator.traits[<i>].rules must be an array of strings` and the same for `skills` - a `schemas` entry whose `orchestrator` member is present and malformed. An absent member is no error.
- `git.repoRoot must be a non-empty string` — fires when `git` is missing entirely, or
  `git.repoRoot` is missing, empty, or not a string.
- `profile must be an object` — fires only when `profile` is present and is not a plain object
  (an array, a string, `null`, …). An absent `profile` is valid and is treated as `{}`.
- `profile.appendOnlyFiles must be an array of strings` — the key is present but is not an array of
  non-empty strings (including `null`).
- `profile.appendOnlyFiles entry "<raw>" is not a repo-relative file pattern` — one per entry that is
  absolute, contains a `..` segment, is empty (`.`, `./`), or has only `*`/`**` segments.
- `profile.verify[<i>].appliesTo must be an array of repo-relative patterns` - the key is present but is
  empty, not an array of non-empty strings, or holds an absolute, drive-letter or `..` pattern.
- `profile.redProofShapesWithoutOrchestrator must be an array of non-empty strings` - present and not an array, or
  an entry that is not a non-empty string.
- `profile.postRun must be an array` - present and not an array (including `null`).
- `profile.postRun[<i>] must have step and when (post-run, post-merge or accept)` - the entry is not an object,
  or `step` is absent or not a rule key, or `when` is absent or not in the enum.
- `profile.postRun[<i>] must name a skill, a rule or both` - neither `skill` nor `rule` is present.
- `profile.postRun[<i>].rule must be a rule key` - `rule` is present and is not.
- `profile.postRun[<i>].skill must be a non-empty string` - `skill` is present and is not.
- `profile.postRun[<i>].command must be a non-empty string` - `command` is present and is not.
- `profile.postRun[<i>].appliesTo must be an array of repo-relative patterns` - the same predicate as
  `profile.verify[<i>].appliesTo`.
- `profile.postRun[<i>].step "<step>" repeats an earlier step` - an equal `step` at a later index.
- `runSteps ...` - a present `runSteps` is held to every `profile.postRun` check above except the `command` one: array,
  `step` and `when`, a skill or a rule, `rule`, `skill`, `appliesTo` and a repeated `step`, with `runSteps` in place of
  `profile.postRun` in each message.
- `runSteps[<i>].command is refused: a step's command stays in the checkout` - a served entry has `command`, whatever
  its value.
- `profile.review must be "handoff", "generic" or an object` - any other string, number, boolean, `null` or array.
- `profile.review.mode must be handoff or generic` - the object's `mode` is absent or another value.
- `profile.review.skill must be a non-empty string` - `mode` handoff with no `skill`, or a `skill` that is not
  a non-empty string.
- `profile.review.step must be a non-empty string` - `step` is present and is not.
- `profile.review.onFail must be stop or fix-cycle` - `onFail` is present and is neither.
- `profile.knownRed must be an array` - the key is present but is not an array (including `null`).
- `profile.knownRed[<i>] must have test, reason and expires (YYYY-MM-DD) or tracking` - one per entry that
  lacks a non-empty `test` or `reason`, or has neither a valid `expires` date nor a `tracking` reference.
  A valid `expires` is strict `YYYY-MM-DD` naming a real calendar day, so `2026-02-31` is refused.
- `probe must be an object` — fires when `probe` is absent, `null`, an array, or any non-object.
  Unlike `profile`, `probe` is required: a plain object (even `{}`) passes.

## The `<scratchpad>` placeholder and `plan --scratchpad`

`profile.verify[].command` and `profile.searchScope[]` may carry the literal placeholder
`<scratchpad>` (see `run-profile.json`'s own shape) — only `plan --scratchpad <path>` substitutes
it. Pass `--scratchpad` on every `plan` call in this skill; it is not optional. If the profile
uses the placeholder and `--scratchpad` is omitted, `plan` refuses (exit 3):

```
plan: --scratchpad is required because the profile uses <scratchpad>
```

## The `<ownedTests>` placeholder (per-seat verify)

A `profile.verify[].command` may carry `<ownedTests>`. Unlike `<worktree>` and `<scratchpad>`, `plan`
never substitutes it: the planner has not run when `plan` builds `project.verify`, so the owned test
files are unknown. The implement-wave seat prompt (`promptVerify`, shared by Method B through
`wave-core.mjs`) substitutes it per seat, as a space-separated list of double-quoted paths (each path is
first relativized against the item worktree and then `args.repoRoot`, so a main-checkout absolute
path runs the worktree's copy; a path outside both roots stays absolute; relative
paths are prefixed with the item worktree; directory and glob entries pass through).

- Owned set: a `test-author` seat owns planner `testFiles` plus `existingTestEdits[].file`. An
  `implementer` on an item with no test-author stage owns the same union. An `implementer` on an item
  WITH a test-author stage owns no test files (its owned-tests verify renders `SKIP <name>: no owned test files`).
- No test-author stage: the implementer owns the planner's `testFiles` and `existingTestEdits`, new and existing alike
  (decision 0023, test ownership follows the trait); planned test files never stop the item.
  The planner prompt states `Test-author stage: present|absent` (no line on a seat-less item), and a planner may
  return `needsTestAuthor: true` when the change needs tests written blind to the implementation; on a seat-aware item with
  no test-author stage that stops it before any implementer pass with
  `no-test-owner: planner requested a test-author seat` (checked right after `proceed: false`, before the
  envelope-mismatch stop). On that reason the orchestrator applies a trait that declares a test-author seat (`config` `effective`
  lists them; `items_write` update),
  writes the stopped planner's envelope (decisions, mainFiles, docFiles, existingTestEdits) into an orchestrator
  carry-in note `carry-in-frozen-plan` (under 1200 characters, carry-in shape of run-wave/SKILL.md Step 3) and
  relaunches; the rerun planner disposes it in scope and adds only the test-plan. Whenever an implementer has no test-author stage and the owned set is non-empty, its HANDOFF block ends with
  `TESTS ARE YOURS: <paths> - no test-author seat runs on this item; write, run and commit them yourself.` (testFiles then
  existingTestEdits files, exact duplicates once). When the item HAS a test-author stage and `existingTestEdits` lists files,
  the implementer's HANDOFF block instead ends with `EXISTING TEST EDITS BELONG TO THE TEST AUTHOR: <files> - never edit those
  files; expect them to fail after your change; list each in failingExistingTests with the failing test name, and continue.`
  (exact duplicates once; no line when the edits are empty). The two lines are mutually exclusive. Method A and B share one
  core, so both behave identically.
- `ownedTestsPattern` (optional regex source string, per entry) drops owned paths that do not match, so a
  `node --test` entry never receives `.kt` files.
- An empty owned set, or no planner output, renders `SKIP <name>: no owned test files` instead of a command.
  An invalid `ownedTestsPattern` renders `SKIP <name>: invalid ownedTestsPattern "<pattern>"` — the filter
  is never silently dropped.
- In shared-worktree runs, a non-empty VERIFY block also carries a contract line: failures whose paths
  are all owned by another item or seat are expected mid-wave; record them and continue.
- The whole-suite run belongs on `orchestrator`-seat entries (run after the wave, surfaced as
  `redProof.commands`). `<ownedTests>` is not supported on orchestrator entries.

`appliesTo` is evaluated before `<ownedTests>` handling. When `args.project.knownRed` is non-empty, implementer
and test-author VERIFY blocks also carry one `KNOWN RED (not a regression): <test> - <reason>` line per entry
(the `VERIFY:` header renders even for a seat with no verify entry); other seats get none. `run-exec verify`
echoes `knownRed` at the top level and `appliesTo` on `redProof.commands` entries, and keeps a scoped orchestrator
entry in an item's `redProof.commands` only when a file of that item's tagged commits matches its `appliesTo`.

An older cached `implement-wave.js` prints an `<ownedTests>` command verbatim and ignores `appliesTo`. This
repo's profile carries `plugin-node-owned-tests` (`appliesTo` `claude-plugins/**`) beside the orchestrator's
`plugin-node-tests`, since the plugin cache carries `<ownedTests>` support at 4.0.0.

## The snapshot subcommand

`node "<helper>" snapshot --root <rootId> (--ancestor <id> | --items <id,...>) --out <file> [--scopes <file>] [--cwd <dir>] [--api-url <url>] [--no-server-check] [--no-fetch] [--plugin-root <dir>] [--now <iso>]`

It reads over the resolved REST API (`--api-url`, else the URL the other helpers resolve) with the read capability
of `TASK_ORCHESTRATOR_API_TOKEN` (no token for an unauthenticated server), one request at a time, every list read following
`page.next`. A failed read never leaves a partial file. The builder is `scripts/lib/snapshot-builder.mjs`.

**Exit codes.** Nothing is written on 2 or 3.

- 2: no `--root`; neither or both of `--ancestor` and `--items`; no `--out`; no REST URL (stderr `no REST API URL resolves: assemble the snapshot by hand`, so Step 2 is done by hand); `--root` not a depth 0 item; an ancestor or item of another root; `git rev-parse --show-toplevel` fails; `run-profile.json` present but not JSON; a `--scopes` file that is not a JSON object; a flag followed by another `--` flag instead of a value.
- 3: a required read failed (the `runs_read` `list` and `frontier` reads included) or answered without what it must carry (detail `{read, code}`, code `bad_answer` for an ok answer without a body); no `features` source; `validateSnapshot` refused the object (detail: its errors); the `--out` guard refused to overwrite a launched run's file.
- 0: the snapshot is at `--out` and stdout holds one line, `{ok, out, candidates, needs:{scopes}, skipped, warnings}`.

**Field sources.**

- `candidates`: with `--ancestor`, the ancestor is read by `get` (its full id is `ancestorId`), then `next`, `list` with `role:"work"` and a fixpoint over `blocked`: a dependency entry that is not terminal and whose every unsatisfied blocker is a candidate joins, with `source:"ready"`. An ancestor with children is never a candidate; a leaf ancestor is its own single candidate. With `--items`, each id is read by `get` and `ancestorId` is `null`: a queue item is ready, a work item is work, any other role goes to the stdout `skipped` list as `{id, role}`. Each candidate takes one `get` (its full id, `complexity` and `rank` only when a number, `createdAt` from `fields: ["createdAt"]`, `traits` `[]` when absent) and one child probe for `hasChildren`. `source` is `work` for the `work` role, else `ready`.
- `blocked`: as the field list says, with `reason`, `decisionId` and `resumable` when present. With `--items` the read is scoped to `rootId` and only the given ids' entries are kept.
- `schemas`: the `schema` answer, without `description` or `guidance`; its `orchestrator` member is kept. A `schemaFree` answer and a `not_found` error give `not-found`, any other failure `unavailable` (the one read that is not fatal).
- `features`: the first schema answer that carries them, else the well-known document, else exit 3. `rulesServed` is the `config` `rules` list for `rootId`.
- `runSteps`: when `features` lists `runSteps`, the member of that name in the `config` `effective` answer for `rootId`; a failure is exit 3.
- `parents`: one `context` read per distinct candidate `parentId`; a failure is exit 3.
- `noteOwners`: work candidates only, one list read keyed by the schema's note keys.
- `carryIns`: per candidate, the carry-in keys of its full note list; `dispositions` is the body of the item's carry-in record note (the note marked `purpose: carry-in-dispositions`, else `carry-in-dispositions`), else the `## Carry-in dispositions` section (up to the next `#` or `##` heading) of the first existing planner or unseated queue note, else `null`. These bodies are read in memory and only the record or section text enters the file.
- `scopes`: not derived, since extracting file paths from note prose is the model's work. The stdout `needs.scopes` lists the full ids at both ends of every unsatisfied dependency edge between two candidates with one parent, and, when `otherRuns` is non-empty, every candidate (full id) and every member (short), minus the ids the `--scopes` file covers. Build those entries by the `scopes` rule above (for a member, from its own planner queue note), save `{<id>: {files, dependsOn?}}` and run the same command again with `--scopes <file>`; an entry keyed by a member short goes to that run's file claims (`claims`), every other entry is copied into `scopes` as given.
- `otherRuns`: `runs_read` `list` with `rootId` and `status` `open`, then `paused` (every page), and one `frontier` read per run.
- `git`: `repoRoot` forward-slashed without a trailing slash; `git fetch origin` unless `--no-fetch` (a failure is the warning `git fetch origin failed`); `originMain` from `rev-parse origin/main`, else `null` with the warning `origin/main not resolvable`; `worktrees` from `git worktree list --porcelain` (`{}` with the warning `git worktree list failed` when the command fails), `branch` `null` when detached.
- `profile`: the parsed `<repoRoot>/.taskorchestrator/run-profile.json`, `{}` when absent. `probe`: the object the `probe` subcommand prints (the same code runs; `--plugin-root`, `--api-url` and `--no-server-check` apply to it too).
- `contract` is `run-wave/snapshot-v1`, `rootId` the root's full id, `capturedAt` is `--now` else the clock.
