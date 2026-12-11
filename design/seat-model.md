# Seat model

What a seat is in Task Orchestrator, where each seat attribute comes from, how a seat's protocol rule is chosen, and how the orchestrator stays apart from the seats it drives. It is for whoever changes the server's seat contract, the plugin's seat resolver, run planner or rule tables, or a project's `seats:` config, and for a reviewer judging such a change. It describes the state of 2026-12-02 and the agreed target; the reasons are in [0016](decisions/0016-seat-capability-and-orchestrator-notes.md), [0017](decisions/0017-orchestrator-binding.md) and [0024](decisions/0024-seats-are-explicit.md). Terms follow [GLOSSARY.md](../GLOSSARY.md).

Path prefixes: `KT/` is `current/src/main/kotlin/io/github/jpicklyk/mcptask/current/`; `PLUG/` is `claude-plugins/task-orchestrator/`; `CFG` is the dogfood config, `.taskorchestrator/config.yaml`.

## What a seat is

A seat is a declared position in one phase of one type's workflow, filled by one dispatched agent, which holds one seat token inside a run. The server holds the facts it can check (name, phase, entry, triggers, which notes the seat owns) and serves every declared attribute, including those it never acts on. The plugin chooses a seat's protocol rule from served facts. The project declares the rest: a seat's lists state the whole binding ([0024](decisions/0024-seats-are-explicit.md)).

Invariants that hold today and stay in the target:

- A schema is seat-aware when it declares at least one seat (`WorkItemSchema.isSeatAware`). Seat enforcement applies only to a member of a run that is not closed, and a human caller is exempt (`StandardGates.SEAT`, `NoteSeatRule.check`). Outside an open run, seats are a signal to the orchestrator.
- One rule decides which seat owns a note, and every caller goes through it (`OwningSeat`).
- The structural checks at load and push stay as they are: reserved names, unique names, one entering seat per phase, no `complete` or `cancel` on an entering seat, no `after` cycle (`SeatParser.validateSeatScope`).
- `rules` and `skills` are served as declared and never enforced by the server (`SeatDefinition.rules`, `SeatDefinition.skills`).
- A seat-less item can still be assigned the server's default seats (`KT/model/run/RunSeat.kt`), which its schema read serves as `defaultSeats` (`declared: false`); a run never dispatches them, and the run planner excludes a seat-less item with `no declared seats` (#868, #870).

The orchestrator is never a seat in the target. What today is called the orchestrator seat becomes the orchestrator note, the run's identity is the run token, and the orchestrator's own rules and skills attach through the orchestrator binding. Each has its own section below.

## Declared, served, derived

"Declared" means the project writes it in a seat entry or note entry. "Served" means the server returns it in `items_read` `schema` or `config` `effective`. "Derived" means plugin code works it out from something else; a derivation from a name, a phase or a position is what the target removes.

| Attribute | Today | Target |
|---|---|---|
| `name`, `phase` | Declared, required; a seat without a valid phase is skipped with a warning (`SeatParser.parseSeatEntries`); served | Unchanged. The seat name `orchestrator` loads with a warning, and `assign` refuses it because it is the run token's seat value; `unowned` and `director` are refused at load |
| `enters` | Declared, served; the server lets the entering seat `start` into its phase (`seatMayRun`); the plugin's protocol choice reads it for every seat (`PLUG/hooks/lib/seat-rules.mjs:122-127`) | Unchanged |
| `transitions` | Declared, served, enforced by the server (`seatMayRun`); the dispatch lists the seat's effective triggers (`PLUG/workflows/implement-wave.js:1417`) | Unchanged |
| `after` | Declared, served; the run planner orders stages by it, and verify checks every pair of writing stages' commits in that plan order (`PLUG/scripts/lib/run-verify.mjs`, #812) | Unchanged |
| `reads_exclude` | Declared, served, never enforced; the extractor stage is inserted before a work seat that declares it and owns a note whose `independent_of` names another seat (`PLUG/scripts/run-planner-lib.mjs`, #870) | Unchanged field; the extractor is inserted only when a writing seat precedes the blind seat |
| `writes` | Declared, optional; default true in the work phase, false elsewhere; parsed and served, never enforced (`SeatDefinition.effectiveWrites`) | Unchanged |
| Protocol rule | Chosen from served `enters` and `writes` (`seat-rules.mjs:122-127`); the role derived from name, phase and position (`seatRoleOf`) remains only for a server without `seatWrites` | Unchanged |
| Declared `rules`, `skills` | Declared, served; plain lists that state the whole binding, plus the carrying traits' `seat_rules`, so a seat that declares no list and is named by none is bound to nothing; no defaults by seat name and no add form ([0024](decisions/0024-seats-are-explicit.md), #868, #870) | Unchanged |
| Owned notes | The server serves each note entry's computed owner in `items_read` `schema` (`orchestratorNotes`); the plugin reads it (`run-planner-lib.mjs:908-909`) | Unchanged |
| Output contract | From served facts, never the seat's name (#870): the first queue seat gets the planner contract, an entering work seat the implementer contract, a seat owning a note whose `independent_of` names another seat the independent-author contract | Unchanged; the contract of a test-first author is not ruled (below) |
| Dispatch | Declared on the seat: `agent`, `model` and `effort`, served behind `seatDispatch`; a trait's `dispatch` overrides them field by field; the run planner refuses a seat that resolves no model or effort ([0024](decisions/0024-seats-are-explicit.md), #868, #870) | Unchanged |

Each facet of the server side of the target is advertised by its own feature string, and the plugin gates each behaviour on its own string. None of it needs a migration. The packages that carry it are P9, then P11 and P12, in [architecture-breakdown.md](architecture-breakdown.md); the config contract is in [config-layering.md](config-layering.md).

## `writes` and the protocol rule

A writing seat changes files in the item's worktree and commits them; every seat, writing or not, writes its own notes. `writes` is a capability fact beside `enters` and `transitions`, not a role.

The plugin chooses a seat's protocol rule with one function over served facts:

| Served facts | Protocol rule |
|---|---|
| `enters: true` | `protocol.entry-seat` |
| not entering, `writes: true` | `protocol.in-phase-seat` |
| not entering, `writes: false` | `protocol.read-only-agent` |
| `writes: true` (added to either rule above) | `protocol.commit` |

`protocol.commit` carries the mechanical half of the former `commit-discipline`, a key since retired (its manifest entry stays, its body is gone), (item tag, `Seat:` trailer, path-scoped commits), which verify reads. The style half becomes the bound rule `commit-message`. That leaves exactly two rule classes, protocol rules and bound rules; [0018](decisions/0018-content-placement.md) and [0024](decisions/0024-seats-are-explicit.md) record the classes, [0016](decisions/0016-seat-capability-and-orchestrator-notes.md) the choice from `enters` and `writes`.

Triggers follow the same idea. The dispatch lists the seat's effective `transitions` (plus `start` when the seat enters), and every protocol rule says "send only the triggers your dispatch lists". The server's seat gate stays the enforcement (`StandardGates.SEAT`); the protocol text stops contradicting it. Today an entering seat that is not the implementer is told never to start (`protocol.in-phase-seat.md:7-9`), and a declared `transitions: [complete]` is honoured by the server and denied by the prose.

## Seats are explicit

Built (#866-#870, #872, #875) as [0024](decisions/0024-seats-are-explicit.md) records it: a seat's lists, its carrying traits' `seat_rules` and its dispatch are its whole binding, protocol rules still arrive, the plugin names a seat from served facts, and there is no `kind` field. A setup template writes the recommended lists into a project's config once ([0009](decisions/0009-setup-applies-tested-templates.md)). Where the project's lists sit among the config layers is in [config-layering.md](config-layering.md).

## Stage order, verify and test-first

`after` is the one order: the run planner sorts stages by it inside a phase, and verify compares the item's commits against that plan order (#812). In the target, the declarations extractor is inserted before a blind seat (`reads_exclude`) only when a writing seat precedes it in that order, since before that there is no code to extract.

That makes test-first expressible. The server already allows it (`seatMayRun`); today the plugin gives any entering work seat the implementer's output contract, ahead of an `independent_of` it owns (`run-planner-lib.mjs` `deriveStages`). Target config:

```yaml
seats:
  - { name: test-author, phase: work, enters: true, writes: true, reads_exclude: [implementation-notes] }
  - { name: implementer, phase: work, after: [test-author], writes: true }
```

The test author gets `protocol.entry-seat` and `protocol.commit` and no extractor stage; which output contract it gets is open, since [0024](decisions/0024-seats-are-explicit.md)'s independent author commits after the seat its note names; the implementer gets `protocol.in-phase-seat`; verify passes because the commits follow `after`. Whether a new test must fail before the fix stays the project's rule, not a seat fact. How a run executes stages and verify is in [run-execution.md](run-execution.md).

## Fix seats

A fix cycle reseats a base seat under the plugin-only name `<seat>-a<n>`; the server knows only the base seat, and the fix stage uses the base seat's token. The reseat stage copies the base seat's `writes`, declared lists and dispatch, and the commit sentence is rendered only when the base seat writes (`run-exec-lib.mjs`, #812, #870); a cycle's fix seats are picked from the plan's stages, never by name (#872). A review phase that should fix what it finds declares its own writing seat, for example `{ name: fixer, phase: review, writes: true, transitions: [block, hold] }`.

## The orchestrator note

`orchestrator` is a reserved note owner, valid in every schema, and no seat is declared for it. A note naming it is an orchestrator note: the orchestrator writes it, with the run token inside an open run of a seat-aware schema (`NoteSeatRule` is unchanged), directly outside one. The wire form `seat: orchestrator` on the note entry is unchanged. The server serves the computed owner, so the plugin stops deriving it. Why it is not a seat: [0016](decisions/0016-seat-capability-and-orchestrator-notes.md).

## The run token

The run token is the credential `runs_write` `open` returns and `reissue` replaces: the server's only proof that a caller is a run's orchestrator (`RunPermissions.isOrchestrator`). It may send any trigger on any member of its run (`seatAllows`), write orchestrator notes, assign seats and close the run. It fills no seat.

It is stored as the one `run_seats` row with no item, whose `seat` value is `orchestrator` (`RunSeat.ORCHESTRATOR`, since migration V42). The wire key is `orchestratorToken`; the `coordinator_seen_at` column keeps its name under [0005](decisions/0005-renames-with-deprecated-aliases.md); the store reads member seats and the run token separately (`KT/run/RunSeatStore.kt`), and `allowedSeats` lists no `orchestrator`. An entry skill acting on an open-run member uses the run token from the run files or hands the step to that run's orchestrator; there is no new server rule ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md)). Where the token is checked is in [enforcement-map.md](enforcement-map.md).

## The orchestrator binding

The `orchestrator:` config block (`rules`, `skills`) at config root and on a trait binds the orchestrator's own conduct rules and skills; a schema reaches a trait's binding through `default_traits`. It is not a seat and never makes a type seat-aware. The server serves the block behind the `orchestratorBinding` feature and never enforces it. `protocol.orchestrator` is named first whenever the served rule set includes it (an unknown served set drops it from the line), and the orchestrator follows it first in any case; the root list states the whole binding, and with no root list nothing but `protocol.orchestrator` is bound; the rule table has no `orchestrator` defaults row, and `seat-rules.json` keeps `protocol.orchestrator` ([0024](decisions/0024-seats-are-explicit.md), #870).

Today the plugin resolves the root binding (`PLUG/hooks/lib/orchestrator-binding.mjs`) and delivers the text of the rules it names, in binding order and under a per-hook ceiling, at three places. SessionStart gives it to an orchestrator in the user's own session, on every source including compaction. SubagentStart gives it to the orchestrator agent type (`task-orchestrator:orchestrator`), together with the run helper's path and never the seat phase protocol; with no project or personal root it gives nothing. A rule that does not fit stays on a pointer line to fetch. The run plan's line (`args.orchestratorLine`, shown at Checkpoint 1) also adds the trait lists of the planned items. A background orchestrator launched as any other agent type gets no hook line. A seat's own rule text is delivered by a separate path ([0024](decisions/0024-seats-are-explicit.md)). Its levels, merge and the held knowledge-session question: [0017](decisions/0017-orchestrator-binding.md) and [config-layering.md](config-layering.md).

## Related documents

- [target-architecture.md](target-architecture.md): zones and the matrix rows this model closes (M11-M19); the packages that carry it are P9, P11 and P12 in [architecture-breakdown.md](architecture-breakdown.md).
- [seams.md](seams.md): the seat seams (seat facts, `writes`, rule and skill tables, served owner, effective transitions) with their writers and readers.
- [journey-overlay.md](journey-overlay.md): the journey steps that cross the seat model.
- [glossary-alignment.md](glossary-alignment.md): the earlier ruling to keep the orchestrator seat, superseded by 0016.
