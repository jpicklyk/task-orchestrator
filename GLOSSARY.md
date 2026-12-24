# Task Orchestrator

Work items carry notes; an item whose type has a lifecycle moves through gated phases, and a lifecycle-free item never transitions. Seats are the positions whose agents fill each phase's notes. Above the seats, two session layers act: the orchestrator drives the work, and the director decides on the user's behalf. In short: seats do the work, the orchestrator drives it, and the user decides, or the director decides for them. These terms name the concepts that code, schemas and reviews share.

## Items and links

### Lifecycle-free item

An item whose type's schema sets `lifecycle: none`: it has no role and never transitions, so no phase, gate, seat or cascade applies to it. A knowledge-base entry is the usual case.

Distinct from: an item that builds nothing, which still moves through its phases; and a `permanent` item, which has a role but is never cascaded to terminal.
In code: `LifecycleMode.NONE` (a NULL `role`).

### Link

A recorded pointer from an item, note or document to another that orders nothing: a `[[...]]` reference parsed from a body, an attachment, an adoption, a note's `derived_from` plan, or an item's `derived_from` source (a note or a document, declared on create).

Distinct from: a dependency edge (`blocks` or `relates_to`), which `deps_write` records between items. A `relates_to` edge is a dependency edge, not a link.
In code: `Link`, `LinkRelation` (`references`, `attached`, `adopted_by`, `derived_from`).

### Maturity rule

The rule document under key `maturity` that names the tags retrieval leaves out and the archive tag pruning applies to an item instead of a delete.

Distinct from: archiving a document (`docs_write` `archive`, a stored state search skips); an item has no archive state.

### Rank

An item's optional integer place in an order the user or a plan stated among items of equal priority: `next` hands out a smaller rank first and unranked items last. It never holds an item back: it adds no edge and no gate, and `blocked` ignores it.

Distinct from: a `blocks` dependency edge, which holds the blocked item back; priority, which rank orders within; and the priority rank, role rank and FTS `rank` score of the store's sorts, which are not item data.
In code: `WorkItem.rank` (column `work_items.rank`).

## Seats and notes

### Seat

A named position in an item's workflow, declared in a schema for one phase, that one dispatched agent fills. The orchestrator is not a seat: it writes its own notes as the reserved note owner `orchestrator`. A seat may not be named after the director, which never writes notes.

Distinct from: role. A role is the phase a note belongs to; a seat is the position whose agent fills it.
In code: `SeatDefinition`. The reserved names are `unowned` and `director` (refused); a seat named `orchestrator` loads with an advisory, and `assign` refuses it because it is the run token's seat value.

### Writing seat

A seat that changes files in the item's worktree and commits them. A seat's `writes` declares it; undeclared, a work-phase seat writes and a queue or review seat does not. The server serves the flag and never enforces it.

Distinct from: entering seat. An entering seat starts the item into its phase; writing is about changing and committing files, and every seat writes its own notes.
In code: `SeatDefinition.writes`, `SeatDefinition.effectiveWrites`.

### Seat-aware schema

A schema that declares at least one seat.

Don't call it: seated schema.
In code: `WorkItemSchema.isSeatAware()`.

### Owning seat

The seat a note belongs to: the seat its schema entry names, when that seat is declared for the note's own phase, or is `orchestrator`, which owns its labelled notes in every seat-aware schema in any phase, declared seat or not. In a schema that is not seat-aware, the named seat stands as written. A note with no owning seat is unowned.

Distinct from: note owner. The note owner is the principal whose write created or adopted the note, kept on later writes; it is not the identity that last wrote it.
Don't call it: seat ownership.
In code: `OwningSeat`, `WorkItemSchema.owningSeatOf()`; served as `owningSeat` on every note entry of `items_read` `schema`.

### Orchestrator note

A note whose schema entry is labelled `seat: orchestrator`, written by the orchestrator itself rather than a seat's agent. `orchestrator` is a reserved note owner, valid in every schema without any declaration; it owns its labelled notes in any phase. Inside an open run of a seat-aware schema the orchestrator writes them with the run token; outside a run it writes them directly. No agent is ever dispatched for them, so they are never a stage of a run.

Distinct from: seat. A seat is a position a dispatched agent fills; the orchestrator is the session layer that writes these notes, and fills no seat.
Don't call it: orchestrator seat.
In code: `OwningSeat.ORCHESTRATOR`, served as `owningSeat: "orchestrator"`. The run planner skips these notes as a stage (`run-planner-lib.mjs`).
Example: `session-tracking` labelled `seat: orchestrator` is written by whoever drives the item. On a run, that is the run's orchestrator; for a hand-dispatched item, it is the user's session.

### Orchestrator binding

The `orchestrator:` block of a config, with `rules` (rule keys) and `skills` (skill names), declared at the config root or under a trait and never at schema level; a schema reaches a trait's binding through its `default_traits`. It names what binds the orchestrator, the way a seat's `rules` and `skills` (plus its carrying traits' `seat_rules`) name what binds that seat, without making a type seat-aware. A list states the whole binding: an absent list, after the server and root layers resolve, binds nothing beyond what the plugin names itself (`protocol.orchestrator`, and the breakdown and schema-workflow skills at session start), and `[]` means none. The root binding resolves per field: a per-root list replaces the server list whole, and a root that does not mention a list inherits the server's whole; a trait's binding replaces the server trait's whole, and an item's traits each keep their own ([0024](design/decisions/0024-seats-are-explicit.md)). In code: `OrchestratorBinding` with a `BindingListMode` per list, whose `ADD` mode 0024 removes.

Distinct from: seat. A seat is a position a dispatched agent fills; the binding is declared for the orchestrator, which fills no seat.
Don't call it: orchestrator seat.
In code: `OrchestratorBinding`, `ConfigDocument.orchestrator`, `TraitDefinition.orchestrator`.

### Note purpose

The job a note does for the tool's code, declared as `purpose` on a note entry from a closed list ([0015](design/decisions/0015-note-purpose.md)), so code finds a note by its job and never by its key. The server parses, validates and serves it and never acts on it.

Distinct from: role, a note's phase; note key, the name a project gives the note; purpose grammar, the format of a note with a purpose.
In code: `NotePurpose`, `NoteSchemaEntry.purpose`.

### Purpose grammar

The format of a note whose `purpose` Task Orchestrator's code reads, such as the finding ids and verdict line of a findings register. It reaches whichever seat or orchestrator owns a note of that purpose as a served rule, and no project, default or note guidance replaces it; a type with no note of that purpose has none.

Distinct from: note guidance, which holds the project's own shape on top of it; a protocol rule chosen by a seat's capability; and the tool contract, what a tool and its parameters do.
In code: none yet ([0021](design/decisions/0021-parsed-formats.md)).

### Run token

The credential `runs_write` `open` returns and `reissue` replaces: the server's only proof that a caller is a run's orchestrator. It may send any trigger on any member of its run, write orchestrator notes, assign seats and close the run. It fills no seat.

Distinct from: seat token, which a member seat of one item holds and which `assign` returns.
Don't call it: coordinator pseudo-seat.
In code: `orchestratorToken`, `RunSeat.ORCHESTRATOR`, `RunPermissions`.

### Feature review

The one independent review of a feature that holds review notes for it (in the setup templates, one with several stories or a risky change), done in its review phase by the reviewer seat its trait or type declares, after every child is terminal. It judges the finished result against what the user asked for and what was learned while building, with the parent's goal and every child's acceptance criteria as guides and not as its limit, and holds the findings on children that had no review of their own ([0025](design/decisions/0025-feature-review-and-self-reviewed-stories.md), [0030](design/decisions/0030-one-story-work-is-built-by-the-planning-session.md)).

Distinct from: a child's own review, which only a child whose schema has a review phase gets; and self-review, the implementer's check of its own change, which is never recorded in a review note.
Don't call it: consolidated review.
In code: rule `feature-closure`; the `feature-implementation` type's `reviewer` seat in this project's config.

### Refusal point

One of the three places where a plugin guard refuses a call: dispatch (an Agent dispatch the guard denies), seat entry (a seat's call before the skills it requires are loaded) and exit (a stop or hand-back before the notes it owes are written). Each refusal ends its reason with the code `REFUSED[point/check]` and is reported to the server's refusal log.

Distinct from: a gate block, which the server answers to an `advance` and never reaches a hook; and a director altitude deny, which keeps the director's tools to its role and carries no code.
In code: `REFUSAL_POINTS` in the plugin's `hooks/lib/refusal-log.mjs`; the `log` op's `point` (`dispatch`, `seat_entry`, `exit`).

## Skills and defaults

### Mechanics skill

A plugin skill that says how Task Orchestrator works: its tools, phases, gates, runs and dispatch, and the entry skills such as `shape` and `accept`. It is never a binding target, so no project replaces it, and it holds the parsed formats it reads itself.

Distinct from: an engineering skill, which holds method for a seat's work and which a project's binding may replace ([0018](design/decisions/0018-content-placement.md)).

### Core skill

A mechanics skill an agent type preloads through its agent file's frontmatter `skills:`, so it is in the agent's context before its first turn: what the agent needs to play its role in any project. No project replaces it, and it is kept small because every dispatch of that agent type reads it ([0024](design/decisions/0024-seats-are-explicit.md)).

Distinct from: a method skill, which a seat binds and a project may replace.

### Method skill

An engineering skill a seat's `skills:` list (or a note's `skill:`) binds: how to do the work well in this project, such as testing practice, planning standards or review method. A project may replace it, and the skill gate holds the seat's agent until it has invoked every method skill its seat binds ([0024](design/decisions/0024-seats-are-explicit.md)).

Distinct from: a core skill, which the agent type preloads and no project replaces.

### Shipped default

Generic policy the tool author ships for a project to take up or replace: an engineering skill or conduct rule a setup template writes into a seat's or the orchestrator's list, a mechanism trait in the server config, a setup template. It reaches a project as explicit config, never by a seat's name ([0024](design/decisions/0024-seats-are-explicit.md)), and it never carries a format Task Orchestrator parses.

Distinct from: the project's own process and skills; and Task Orchestrator's mechanics, protocol rules and purpose grammars, which no project replaces.
In code: the `skills/` of the `task-orchestrator-engineering` plugin and the two audit skills of the `task-orchestrator` plugin, the `task-orchestrator` plugin's `bundled-rules/`, and the setup templates (`skills/manage-schemas/references/templates/` of that plugin); the server config under `deploy/global-config/`.

## Session layers

### Session layer

One of the two roles a Claude Code session or agent plays above the seats: orchestrator, which drives the work, or director, which decides on the user's behalf. A layer says who is acting; the server records no layer, only the profile, credential and token each one presents.

Distinct from: seat, a position in one item's workflow, and session mode, which says which layer the user's own session is playing. A background agent can play a layer without being anyone's session mode.

### Orchestrator

The layer that drives work forward. It plans and sizes work, dispatches seats, advances phases, resumes an item once its decision is answered, and carries decisions up. An orchestrator another session or a director started never answers a decision. In the user's own session it may answer an ordinary one when the user has told it to go on without them, within the conditions of rule `protocol.orchestrator`, and the answer is recorded as the orchestrator's (`decidedBy` `orchestrator`). Its scope is either ad hoc items or one run; for a run it holds that run's token, the run token.

Distinct from: director, which decides and never drives. The user's session is an orchestrator in orchestration mode, but a background agent handed a run is also an orchestrator, of that run.
Don't call it: coordinator, run coordinator, lead. ("Coordinator" was the name for an orchestrator scoped to one run.)
In code: `RunSeat.ORCHESTRATOR`, `RunPermissions`, the `orchestratorToken` field, and the `coordinator_seen_at` column, which keeps the old name.
Example: run-wave hands a wave to a background agent. That agent is the run's orchestrator: it assigns seats, advances members and resumes items. The user's own session stays the orchestrator of everything outside that run.

### Director

The layer that decides on the user's behalf, within the authority each decision class gives it. It works through the decision inbox and decides from each decision request, which carries the evidence its answer needs; when it does not, the director sends a background agent and reads only that agent's summary. It escalates what it may not settle. It acts on the board at the user's instruction; it does not own the board. It never reads a note or document body: it reads ids, counts, state and short reasons, one decision in full at a time, and run rollups. It never drives work: it hands work to orchestrators.

Distinct from: orchestrator, which drives and never decides. The director is also distinct from the director profile, its tool set, and from director mode, the session mode in which the user's own session plays this layer.

### Session mode

The layer the user's own session plays, which also says who decides:
- **Orchestration mode** (the default): the session is the orchestrator and the user answers the decisions that reach it. An open run in the session shows as a run indicator, not a separate mode.
- **Director mode**: the session is the director, orchestrators work in the background, and the user hears only escalations.

Distinct from: steering, the hook config that sets how strongly the plugin hooks steer a session whatever its session mode.
Don't call it: coordinator mode (an open run in orchestration mode), orchestrator mode.

### Board

The user's view of work across runs: open runs and their frontier, the decision inbox, stalls, risk and cost. It is the same view in either session mode. In orchestration mode the user acts on it directly; in director mode the user reads it and tells the director what to handle. It shows ids, counts and short reasons, never note bodies, so the director can read the same view without breaking its altitude rule.

Distinct from: director mode, which changes who acts on the board, not who sees it; and from the director, which acts on the board and does not own it.
Don't call it: the director's board.
In code: `report` `board` is its one read, served on the orchestration and director profiles. The work-summary skill holds the layout and, in orchestration mode, the hand-off to the director; the director skill's Dashboard renders that layout.

### Director mode

The session mode in which the user's session plays the director, entered with the director skill. Today it uses two connections: the orchestration connection, with the orchestrator's tools, for board reads and delegation, and the director profile for the decision ops, `pause`, `resume` and `reissue`, which are served there only. The destination is [0003](design/decisions/0003-role-neutral-decisions-surface.md): decision ops on every profile that needs them, answer authority from the decision's class plus a credential's `decide` capability, and one connection. The `director-guard` hook alone enforces altitude, denying reads that return body text, edits and every Task Orchestrator write except decision ops and run control, and allowing any skill, skill and plugin files, a plugin's scripts (which it does not inspect, so the director runs one only to route or decide) and background dispatch. The director offloads research to background agents and answers from their concise result.

Distinct from: director profile, which is a server endpoint. The bare word "director" names the layer, this mode and the profile, so where the context does not settle it, say which.
Example: a background agent dispatched by a director session is not in director mode.
In code: today the hardened director agent and the director profile also apply the limits; both are being made optional.

### Director profile

The server tool profile served at `/mcp/director`: the director's altitude-limited tool set (reads of the board, the decision inbox and rollups), with no read that returns a note or document body. Calling it does not make a caller a director. Decision authority lives in the decision's class and the credential, not the profile. It stays served, for other platforms and deployments. Today director mode still holds it for the decision ops, `pause`, `resume` and `reissue`, which are served only here; once [0003](design/decisions/0003-role-neutral-decisions-surface.md) puts decision ops on every profile that needs them, with authority from the decision's class plus a credential's `decide` capability, director mode no longer depends on it.

Distinct from: director mode, which is a session state, and the director layer.
In code: `ToolProfile.DIRECTOR`.

### Orchestrator placement

The session or process that hosts the orchestrator of a run, numbered as tiers 1, 2, 2b, 3 and 4: the user's desktop session, a background agent plus Workflow, a headless process, and so on.

Distinct from: sizing tier. Sizing decides that work goes to a run; placement decides what hosts that run's orchestrator.
Don't call it: coordinator tier.
In code: `TIERS` (`scripts/coordinator-tiers.mjs`, `skills/_shared/coordinator-tiers.md`).

### Steering

How much orchestration behaviour the plugin hooks put into a session:
- `workflow`, the default: sizing tiers, the model-effort table and dispatch rules.
- `schema`: the item's resolved schema alone drives the process.
- `off`: the hooks stay silent.

It is project config and independent of the session mode.

Distinct from: session mode, which says which layer the user's session plays.
Don't call it: orchestration mode (the session mode).
In code: `extensions.claude-code.steering`.

### Approval routing

What plan approval sets in motion once the plan's items exist:
- `dispatch`, the default: agents build them.
- `inline`: the session builds them itself.
- `materialize`: nothing more; the items are reported.

It is project config, and the post-plan step reads it.

Distinct from: steering, which says how much orchestration the plugin hooks put into a session.
In code: `extensions.claude-code.plan_approval`.

### Step action

The one next thing the run helper's `step` subcommand tells an executor to do: a server call, a git command, a helper run, a report, a dispatch, a Workflow launch, a wait for a message or a notification, a judgement named by its method file, or `done`, the end of the sequence. The executor carries it out, saves the answer at the action's `saveAs` and asks `step` again.

Distinct from: a seat's envelope, which is a result a seat returns, not an instruction.
In code: contract `run-wave/step-v1`, `STEP_CONTRACT` in `scripts/lib/run-step.mjs`.

## Decisions

### Decision

A server record raised when work needs a choice it should not make alone. It holds a question, options, and usually a recommended option, and it belongs to an item, a run or a root. Its answer records the chosen option, the rationale and who decided. An answer never moves the item: the orchestrator resumes it.

Distinct from: an item that builds nothing, planned in advance to get something decided; settling one usually means raising a decision. Also distinct from ruling, the outcome recorded on the work.
In code: `decisions_write` (`raise`, `ack`, `delegate`, `escalate`, `answer`, `withdraw`) and `decisions_read` `list`, served on every profile that needs them.

### Decision inbox

The open decisions in a scope: an item, a subtree, a run or a project. It is the same inbox whether the user or the director works through it.

Don't call it: the director's inbox.
In code: `decisions_read` `list`. It returns full records, filtered by `itemId`, `ancestorId`, `runId`, `rootId`, `decisionIds`, `status`, `class` or `severity`. Each class policy appears once per response, and `context` is returned only with `includeContext: true`.

### Answer

Choosing one option on a decision, together with the rationale and who decided: the user, whose own words are carried verbatim, the director acting autonomously, or the orchestrator of the user's own session answering unattended. The authority to answer comes from the decision's class and the caller's credential, never from the role or profile making the call.

Distinct from: acknowledging a decision (`ack`), which records that it was seen and settles nothing.
In code: `decisions_write` `answer` (director profile only).

### Decision class

The named kind a decision is raised under. It sets who may answer it (`answerers`), its default severity and when it becomes overdue. A class is project config, and it decides whether the director may answer a decision or must escalate it.

`answerers` has three values:
- `human-only`: only the user.
- `director-or-human`: the user or the director.
- `any-actor`: anyone, seats included.

The server tests the caller's credential, never its role.

In code: `decision_classes:`, `DecisionRequestAnswerers`. `director-or-human` admits a human, or a seat-less caller whose credential grants decide (`DecisionCallers.of`). A class also carries `autonomy` (`answer` or `ask`), the director's own answer-or-ask posture, recorded as `withinAutonomy` and enforced only for an answer that claims `decidedBy` `orchestrator` (refused on an `ask` class); the default is `answer`, and a `human-only` class is always `ask`.

### Escalation

Handing a decision to the user because the director may not or should not settle it. That happens when:
- its class is human-only, or its autonomy is `ask`;
- the director has no grounded answer: there is no recommended option, or the evidence favours no option;
- the answer would contradict an earlier ruling;
- the decision is high severity or overdue;
- the choice turns on risk appetite, cost or what to build;
- it needs an action only the user can take.

How it relates to `on_expiry: escalate`: the server only marks an overdue decision for escalation by raising its reported severity. Because an overdue decision meets the criteria above, the director then hands it to the user. In orchestration mode the user already decides, so the raised severity only orders the inbox.

### Ruling

A settled choice recorded on the work it governs: the option taken and the reason, written where the next seat reads it.

Distinct from: decision, the server record that asked; from a review verdict, which judges finished work rather than settling a choice; and from a decision record (ADR), a project's own durable write-up of a ruling, which a skill the project binds may write.
Example: after a user answers a decision on a red test, the orchestrator's re-dispatch carries the ruling, and the test author's next pass follows it.

## Readiness and acceptance

These concepts come from the user-journey work ([design/](design/README.md)). An entry whose `In code:` says none fixes the word before the code that introduces it. Method words such as epic, story, charter or increment are not Task Orchestrator concepts: a project's schema may name its item types and notes that way, and the tool reads them only as types and notes.

### IDEAS loop

The five points where the user directs the agent's work: Intend, Decide, Evaluate, Adapt, Ship. The name is a mnemonic, not an order.
- Intend: set the goal and its bounds.
- Decide: make the calls the work raises.
- Evaluate: judge the result, then accept it or send it back.
- Adapt: change the process.
- Ship: release the accepted result. The agent then runs the project's declared steps around the merge.

Each point is called a moment. The moments are composable: a workflow uses the ones it needs. The agent does everything between them, and the loop runs at every node of the tree. Look, Learn and Setup sit outside it.

Distinct from: an item's phases, which the server gates; a moment is the user's act, not a state. Evaluate is also distinct from review, the seat's check that comes before it.
Don't call it: Accept or Improve for the moments (`accept` and `tune` stay the entry names).
In code: the accept skill (Evaluate), and the run helper's `step` events `ship` and `merged` (Ship); the other moments have none yet.

### Building item

An item whose work a build seat does, which is the default for a type with a lifecycle. An item marked to build nothing, such as a question to be ruled or a container, is never handed to a build seat by `next`; its `blocks` edges hold back the items that wait on it.

Distinct from: a lifecycle-free item, which is off this axis because it never transitions. An item that builds nothing still moves through its phases.
In code: `builds`, set on a schema or trait (`WorkItemSchema.builds`) and pinned on the item (`SchemaPin.builds`, column `work_items.builds`).

### Goal note

The note a node is judged against when it is accepted: its schema entry carries `purpose: goal`, and `shape` fills it when it shapes the node. It holds the goal, its bounds and non-goals, and what done looks like.

Distinct from: the plan document, which records an agreed breakdown.
Don't call it: charter (a template's own name for its goal note, [0006](design/decisions/0006-method-words-are-schema-vocabulary.md)). Text addressed to the user names the note by its schema key, never "the goal", so a host's own goal command is never triggered by it.
In code: the shape skill finds it by `purpose: goal` ([0015](design/decisions/0015-note-purpose.md)).

### Acceptance

The user's verdict that an item delivers what was asked, judged against its own notes and the rulings on it, after which it is shipped or sent back. An item at any depth of the tree can be accepted.

Distinct from: review, a seat's independent check of the finished work, which the plan informs and does not limit. Review comes before acceptance and does not replace it. Also distinct from acceptance criteria, the testable statements a schema's note records for an item, which its tests and reviews are checked against.
In code: `satisfied_by` on a note entry (`SatisfiedBy`, `NoteSchemaEntry.satisfiedBy`), checked on a transition into terminal (`GatePredicate.filledNoteKeys`); the accept skill takes the verdict.

### Conditional grant

An acceptance the user gives ahead of the work, in their own words (such as "yes, and accept on green"). It is recorded as an answered decision with a conditional option and applies only when the finished item's card passes: review passed, findings disposed, build green at HEAD and no decision open.

Distinct from: plan approval and a plain yes to a plan, which agree to the work and accept nothing in advance.
Don't call it: auto-accept.
In code: `conditional_options` on a `satisfied_by` entry (`SatisfiedBy.conditionalOptions`), and the accept skill.

## Planning

### Breakdown

The division of a planned scope into child items and the dependency edges between them.

Distinct from: the plan document, which records an agreed plan in prose; and sizing tier, which says how much machinery the work gets.
Don't call it: decomposition, cut, split.
In code: the `breakdown` skill; a schema names the note that records one (this project: `work-breakdown`).

### Wave

The items in a breakdown or run whose dependencies are all met, so they can run together.

Distinct from: a phase, one stage of one item's workflow; and what run-wave calls a wave, a run's whole member set, which includes members still blocked by other members.
Don't call it: step, layer, batch (for this sense only; a step action and a tool's `ops[]` batch keep their names).
In code: none as a type; `scripts/run-planner-lib.mjs` orders a run's items by their dependencies.

## Sizing

### Sizing tier

One of Direct, Delegated or Parallel: how much machinery a piece of work gets.
- Direct: done inline by the orchestrator, in one item of the lightest declared type.
- Delegated: built by the session on the item itself, with review by a separate agent when the item holds review notes for one.
- Parallel: worktree agents run as a wave.

Distinct from: orchestrator placement, which says what hosts the orchestrator of a run, and from the session layers, which say who is acting.
In code: `TIER_NAMES`.

## Server layout

How the server's source is laid out. `SliceArchitectureTest` enforces it from the paths alone.

### Slice

A first-level server package, other than `model`, `platform` and `server`, that owns one capability. Below its public surface it holds only the layer folders `internal/{domain,app,sqlite,wire}/`.

Distinct from: an audit slice, one scoped part of a codebase that an auditor reads.
Don't call it: module, feature, component.
In code: a first folder under the `current/` source root; `GuardSupport.sliceOf`.

### Public surface

A slice's top package: the only part of it another slice may reference. It includes the slice's tool contribution, `<Slice>Tools`, which only the host references.

Don't call it: API, facade.
In code: `<slice>/*.kt`.

### Shared model

The types every slice may use, which depend on nothing but the Java and Kotlin standard libraries and hold no service, store or suspending function.

Distinct from: a slice's `internal/domain`, the rules that slice alone owns.
Don't call it: domain, entities, common.
In code: `model/`.

### Platform

Plumbing without business rules, open to every slice and referencing none.

Don't call it: common, utils, infrastructure.
In code: `platform/<folder>/`. A folder whose code uses the database or a transport library is an adapter, which a slice's `internal/app` may not reference.

### Host

The code that assembles the server and starts it, and the only code that sees every slice's tool contribution.

Distinct from: the server process, and the agent host that loads the plugin.
Don't call it: bootstrap.
In code: `server/` and `CurrentMain.kt`.
