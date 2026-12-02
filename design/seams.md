# Seams

The seam catalogue: every place a project, an operator or a user varies Task Orchestrator without editing it, with its contract, who writes it, who reads it, where the default comes from, what enforces it, and whether it exists today. It is for contributors adding or changing a seam and for reviewers checking that a change reaches the platform through one. It describes the state of 2026-12-02. This file is kept current as seams land: when a package builds, retires or repairs a seam, the same change updates its row here. The zones, actors and the responsibility matrix that cite these ids are in [target-architecture.md](target-architecture.md); the edges between zones are drawn in [system-context.md](system-context.md).

## How to read it

- **Status**: **exists** (built and clean today); **leaky** (exists today, and the cell names the leak); **new** (target, not built); **held** (deliberately not built until a project asks); **folded** (absorbed into another seam); **not taken** (the owner declined it); **withdrawn** (built, then undone by a later record, history kept). A row marked new describes the target, never current behaviour.
- **Ids are stable.** A seam that is held, folded or not taken keeps its id, so older analysis and other design documents still resolve.
- **Grouping** is by the zone that defines the seam's contract and parses or reads it. The writer column says who supplies the variation. Z4 Project process has no section of its own on purpose: it owns no contract, it is the writer of most seams below.
- "Default from: none" means absent means off.

## Z1 Server: config seams (stored, validated and served)

The server parses these at push or boot, refuses a malformed one, and serves the result through `items_read` `schema` and `config` `effective`, whether or not it acts on the value.

| Id | Seam | Contract | Writer | Reader | Default from | Enforcement | Status |
|---|---|---|---|---|---|---|---|
| S01 | `work_item_schemas.<type>` | `lifecycle`, `default_traits`, `notes`, `seats`, `builds`. No `orchestrator` key at schema level: a schema reaches an orchestrator binding through `default_traits` | Project; server config | Server, plugin | Server-config type of the same name, then `default` | Server, strict push | exists |
| S02 | Note entry core fields | `key`, `role`, `required`, `description`, `guidance`, `maxLength`, `lane`, `shared` | Project; server config traits | Server gates; seats | none | Server gate, `maxLength` | **leaky**: guidance is restated in rules and skills; mechanics read keys instead of S05 |
| S03 | Note `skill:`, `skill_mode`, `skillPointer` | A skill name or a rule key. In the target the knowledge template's optional synthesis note, declared beside a page, binds the page's synthesis method this way (pass 10 decision G6; P6) | Project | Seats, skill-enforcement hook | none | Hooks | exists |
| S04 | Note `seat`, `independent_of` | The note's owning seat; independence pairs | Project | Server; the run planner, which finds an independent author from `independent_of` ([0024](decisions/0024-seats-are-explicit.md)) | unowned | Server (`NoteSeatRule`, the independence gate) | exists: the plugin reads the served owner (S64), and a seat-less item is excluded from runs instead of given derived owners (#870, #872) |
| S05 | Note `purpose` | One value naming the note's job for the tool's machinery or an entry skill: the eight mechanism values `closure-record`, `dispatch-provenance`, `findings-register`, `finding-dispositions`, `fix-cycle-rulings`, `test-plan`, `carry-in-dispositions`, `run-pointer`, plus `goal`, `finding`, `ruling` | Project; server config traits | Plugin code, prompts, entry skills | Server-config mechanism traits | Server push refuses an unknown value; the plugin reports a missing purpose and never reads its absence as a signal | **new** ([0015](decisions/0015-note-purpose.md)) |
| S06 | Acceptance note `satisfied_by` | A decision class and the option keys that satisfy it | Project | Server gate | none (opt-in per type) | Server, on the transition into terminal | **new** ([0012](decisions/0012-acceptance-gate-note-form.md)) |
| S07 | Seat facts `name`, `phase`, `enters`, `transitions` | Server fields with structural checks | Project | Server; plugin | `transitions`: `block`, `hold` | Server, in open runs (`lifecycle/TransitionPolicy.kt`) | **leaky**: the plugin's protocol text ignores `transitions` (closed by S44) |
| S08 | Seat `after`, `reads_exclude` | Ordering hint (a cycle is refused); blindness hint | Project | Planner; target also verify | none | Planner order; verify (plan order, #812) | **leaky**: test-first is not expressible: an entering seat gets the implementer contract, and the extractor is inserted before any blind independent author whatever precedes it ([seat-model.md](seat-model.md)) |
| S09 | Seat `writes` | Optional boolean: the seat changes files in the worktree and commits them; default true in the work phase, false elsewhere | Project | Protocol resolver, commit form, tool list, owned paths | Phase | Plugin; the server parses and serves, never enforces | exists ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md), #812) |
| S10 | Seat `kind` | A second name keying defaults | - | - | - | - | **retired**: no defaults are keyed by seat name, so there is nothing for a kind to select ([0024](decisions/0024-seats-are-explicit.md); held in [0016](decisions/0016-seat-capability-and-orchestrator-notes.md)) |
| S11 | Seat `rules:` | The list states the whole binding and a seat that declares no list is bound to nothing; no add form ([0024](decisions/0024-seats-are-explicit.md)); the seat's protocol rule (chosen from `enters` and `writes`, including `protocol.commit` for a writing seat) is always given first and no list removes it; a declared protocol key that is not the seat's own is dropped and reported | Project | Planner, seat hint, RULES line | none: a setup template writes the recommended lists | Planner | exists (#868, #870) |
| S12 | Seat `skills:` | The list states the whole binding and a seat that declares no list is bound to nothing; no add form ([0024](decisions/0024-seats-are-explicit.md)) | Project | Seat hint, skill gate, planner | none: a setup template writes the recommended lists | Seat skill gate, on edits, note writes and shell writes | exists (#868, #870) |
| S78 | Seat `agent`, `model`, `effort` | The seat's dispatch, served on the seat behind `seatDispatch`; a trait's S16 entry overrides it field by field ([0024](decisions/0024-seats-are-explicit.md)) | Project | Run planner, dispatch hint, reseat | none: `config validate` lint reports a seat with no model or effort | Run planner refuses such a seat; dispatch-model guard | exists (#868, #870, #872) |
| S13 | Orchestrator binding (`orchestrator:` block) | `rules`, `skills` at config root and on a trait. The root list states the whole binding, inherited whole from the server config or replaced whole by the root, and with no list nothing but `protocol.orchestrator` is bound; no add form ([0024](decisions/0024-seats-are-explicit.md)); a trait's list joins an item carrying it; `protocol.orchestrator` is always first; never makes a type seat-aware | Project; server config | SessionStart and SubagentStart hooks (root lists only), run plan (root and trait lists), through S45 | none | None (advice) | exists, served behind the `orchestratorBinding` feature ([0017](decisions/0017-orchestrator-binding.md)) |
| S14 | Orchestrator note owner | `seat: orchestrator` on a note entry names the reserved owner in every schema; only the run token writes such a note inside an open run of a seat-aware type. A seat named `orchestrator` or `coordinator` warns for one release, then is refused at push | Project; server config | Server, plugin (through S64) | n/a | Server (`NoteSeatRule`, parser) | exists ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md), #812) |
| S15 | Traits | Notes, seats, dispatch, `builds`, `applies_when`, and in the target the orchestrator binding; a per-root entry replaces the server-config trait of the same name whole | Project; server config | Server merge; planner | Server-config trait | Server | exists |
| S16 | Trait `dispatch.<phase>.seats.<seat>` | `agent`, `model`, `effort` | Project | run-wave, dispatch hint | the seat's declared `agent`, `model` and `effort` (S78) | Dispatch-model guard (presence only) | exists |
| S17 | Server config vs project config | Boot import of the server config vs per-root push of project config, with precedence ([config-layering.md](config-layering.md)) | Operator; config-sync | Server | Server config | Server | **leaky**: the server config ships no mechanism traits, and its guidance names dogfood keys |
| S18 | `decision_classes` | `answerers`, severity, `on_expiry` | Project | Server | Server defaults | Server | exists |
| S19 | `independence`, `runs`, `note_limits`, `status_labels`, `project`, `resources` | `current/docs/config-reference.md` | Project; operator | Server | Server defaults | Server | exists |
| S71 | Additive binding lists | `{ add: [...] }` on a seat's `skills:` and `rules:` and on the orchestrator binding's root lists, beside the list form that replaces the defaults | Project | Planner, hooks, the resolved binding | the defaults tables | Server parse | **withdrawn** by [0024](decisions/0024-seats-are-explicit.md); built under [0022](decisions/0022-additive-binding-lists.md) (#854), removed with the defaults (#868, #870) |
| S72 | Several skills on one note | A list on a note's `skill:` | - | - | - | - | **held** until a project needs two skills bound to one note; a second skill is run by hand meanwhile |
| S73 | Research method per decision class | A skill a class names for the research agent that gathers evidence for its decisions | - | - | - | - | **held** until research dispatch exists and shows a need |

## Z1 Server: runtime and contract seams

| Id | Seam | Contract | Writer | Reader | Default from | Enforcement | Status |
|---|---|---|---|---|---|---|---|
| S35 | Tool profiles | The knowledge, orchestration and director op sets (`platform/tool/ToolProfile.kt`); a profile carries no identity | Server | Clients | orchestration | Server | exists (#813); `runs_write` `open` is off the director profile, but `answer`, `ack` and `escalate` are still director-only |
| S36 | Credentials | Kind, capabilities (including `decide`) and scope (token file, JWT) | Operator | Server | The local principal, of kind `agent` with every capability | Server | exists |
| S37 | `decisions_read`, `decisions_write` | `list`; `raise`, `ack`, `delegate`, `escalate`, `answer`, `withdraw`, served on every profile that needs them; authority from the class's `answerers` plus the credential | Server | Every layer | none | Server | exists ([0003](decisions/0003-role-neutral-decisions-surface.md), #813); `answer`, `ack` and `escalate` are served on the director profile only |
| S38 | Decision gate on item `resume` | `resume` refused while the item's blocking decision is pending | Server | Orchestrator | n/a | Server gate | exists ([0003](decisions/0003-role-neutral-decisions-surface.md), #813) |
| S39 | Seat tokens and the run token | `assign` issues a seat token per run, item, seat and attempt; `open` returns the run token (wire `orchestratorToken`, deprecated alias `coordinatorToken`), replaced by `reissue`; both passed as top-level `seatToken` | Server | Seat agents, orchestrator | n/a | Server | exists |
| S47 | Server feature flags | `ServerFeatures.ADVERTISED`; one string per built facet; `purpose` will add one | Server | Plugin | n/a | The plugin falls back when a flag is absent | exists |
| S53 | MCP instructions, `describe`, `@Doc` | The tool contract, documented once per parameter | Server | Clients | n/a | Server; goldens | exists |
| S62 | Ruling provenance links | Nodes built on a ruling carry `derived_from` to the ruling's decision or note | shape, orchestrator | shape: after a ruling changes, it re-walks the ruling node's subtree and the `linked_from` hits that `items_read related` returns for the item holding the ruling note, and the user confirms the candidates; a dedicated read only after an observed miss (pass 10 decision G5) | none | None | exists (the link and `related`); the reader is new (P7) |
| S63 | Declared types on the knowledge profile | `items_read` `schema` with neither `type` nor `itemId` returns the root's declared type names and their `lifecycle`, no config body, on every profile that serves `schema`. | Server | capture, learn | none | Server | exists (#818) |
| S64 | Served note owner | Each note entry's computed owner (a seat name, `orchestrator`, or unowned) served in `items_read` `schema` and `config` `effective`, so no client recomputes ownership | Server | Plugin planner, review lanes | n/a | Server | exists ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md), #812) |
| S65 | Seat refusal detail | `seat_forbidden` lists the real seats that may act and says the run token may; it no longer lists `coordinator` as a seat | Server | Every caller | n/a | Server | exists ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md), #812) |
| S66 | Run hand-off hint on refusals | `fixArgs` on `seat_forbidden` and `note_owned_by_other` naming the open run, so an entry skill acting on a run member uses the run token from the run files or hands the step to that run's orchestrator | Server | Entry skills | n/a | Server | **new** ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md)) |
| S79 | Served default seats | `defaultSeats` (`name`, `phase`, `enters`, `writes`, `declared: false`) on the schema read of a seat-less item with a lifecycle: the seats `assign` admits there, never dispatched by a run | Server | Seat hooks (identity on a seat-less item) | n/a | Server | exists ([0024](decisions/0024-seats-are-explicit.md), #868) |
| S67 | Run token read (server-internal) | `RunSeatStore` answers member seats and the run token separately, so readers stop filtering the run token row out of seat lists | Server | Server read sites | n/a | Store | exists (#812); a module seam inside Z1, not a project seam |
| S70 | `next` order | `orderBy` per call picks `priority` (the default), `oldest` or `newest`. The default order is priority, then the item's `rank` ascending with unranked items last, then complexity, `createdAt` and `id`; rank is a nullable integer on each item, smaller first, ties allowed. Rank only orders the items `next` may return: it never makes an item ineligible, never appears in `blocked`, and adds no edge or gate (`claim/internal/sqlite/SqliteClaimStore.kt`) | Caller (`orderBy`); the orchestrator or shape (`rank`, from the user's words or the approved plan) | Server (`next`, `claim` by selector); run-wave's frontier comparator | `priority` | Server (the sort) | exists ([0013](decisions/0013-sibling-rank.md), #818). A project-declared default order is **held** until a project's callers pass the same non-default `orderBy` on every call |

## Z2 Plugin mechanics: client contracts

Contracts the plugin defines and reads. Several are written by the project inside its own files; the plugin documents them in `skills/manage-schemas/references/config-format.md`.

| Id | Seam | Contract | Writer | Reader | Default from | Enforcement | Status |
|---|---|---|---|---|---|---|---|
| S20 | `extensions.claude-code` | `steering`, `retrospective.*` | Project; user config | Hooks only | `workflow`, `nudge` | Push rejects top-level copies | exists |
| S21 | Template record | Applied template id and version, under `extensions.claude-code` | start | start, learn | none | None | **new** ([0009](decisions/0009-setup-applies-tested-templates.md)) |
| S22 | Approval routing | What plan approval sets in motion: materialize only, materialize and build inline, or materialize and dispatch; an `extensions.claude-code` key set by each template | Project; template | Post-plan skill and hook | Today's behaviour (materialize and dispatch) | None | **new**; today plugin text decides it (`skills/post-plan-workflow/SKILL.md:9`) |
| S27 | Run profile: toolchain fields | `shell`, `verify[]` (`name`, `command`, `appliesTo`, `ownedTestsPattern`, placeholders), `searchScope`, `worktreeRoot`, `appendOnlyFiles`, `knownRed` | Project | run-wave helper, hand paths | `{}` | Run planner validation | **leaky**: the contract exists only in code |
| S28 | Run profile: process fields | `branchPrefix`, `maxItems`, `verify[].seats`, `redProofShapesWithoutOrchestrator`, `review.{mode, skill, onFail}` | Project | run-wave; target also the hand paths | `{}` | Run planner validation | **leaky**: `review.step` names a prose heading; `onFail` is unread on hand paths |
| S29 | `postRun[]` | `step`, `when`, `rule`, `command` | Project | Post-run | none | Run planner (`rule` required, `scripts/run-planner-lib.mjs:367`) | **leaky**: a step's procedure is forced into a rule |
| S30 | `postRun[].skill` | The skill holding a step's procedure; `rule` keeps the must-dos; at least one of the two | Project | Post-run | none | Run planner | **new** |
| S31 | `postRun[].when: accept` | The ship step after acceptance | Project | accept skill | none | Run planner | **new** |
| S40 | Agent label grammar | `<seat>:<short>`, `<seat>.<lane>:<short>`, `retrospective:`, `research:` and the run's orchestrator labels | Plugin | Meters; target also the dispatch-model guard | n/a | Script; hook (target) | exists |
| S41 | Stage `ruleOutputs` | `{ <rule key>: value }`, required only when a stage rule declares an output; includes `hold`, the item ids a rule holds back from the post-run advance | Plugin contract; rules declare their outputs | Verify, post-run | none | Verify | **new** |
| S42 | Hold input to the post-run advance | - | - | - | - | - | **folded** into S41 as `ruleOutputs.hold`; today `step` parses a `Live-owed` line from a note itself (`liveOwedOpen`, `scripts/lib/run-step.mjs`) |
| S43 | Label classes from `postRun[].step` | The plugin's classes plus the run profile's step names; the class for the run's orchestrator named `orchestrator` (readers keep accepting `coordinator` in old notes) | Plugin; project | Meters, retrospective | Plugin classes | Script | **new**; today a reserved list (`scripts/run-exec-lib.mjs:2781`) |
| S44 | Effective `transitions` in the dispatch | The dispatch lists the seat's effective `transitions`, plus `start` when it enters; protocol rules say to send only the triggers the dispatch lists | Plugin, from S07 | Seat agents | S07 | Server seat gate | **new** |
| S45 | Orchestrator binding delivery | A RULES and SKILLS line resolved by `hooks/lib/orchestrator-binding.mjs`: at SessionStart and at SubagentStart for the orchestrator agent type (S77, with the run helper's path; nothing without a root) from the root binding only, and in the run plan (`args.orchestratorLine`) with the planned items' trait lists added | Plugin, from S13 and S24 (`protocol.orchestrator`) | Orchestrator | none | None | exists ([0017](decisions/0017-orchestrator-binding.md)) |
| S51 | SubagentStart pointer | Protocol rule pointer and generated code lists for every seat agent | Plugin | Seat agents | n/a | None | **leaky**: reaches implementer and reviewer agents only |
| S52 | SessionStart core | Mechanics and live state, plus the resolved RULES line (S45) | Plugin | Main session | S20 steering | None | **leaky**: carries presentation, closure policy and orchestrator prose |
| S55 | Plugin packaging | `${CLAUDE_PLUGIN_ROOT}` paths; published docs URLs instead of repo-relative links | Plugin | Skills | n/a | Domain-boundary test (to extend) | **new** |
| S56 | Generated copies for the mod plugins | Config locator, retrospective library and dispatch policy generated into the mod | Plugin | Mod | n/a | Generation check | **new** |
| S76 | `step` contract | `run-planner.mjs step`: `run-wave/executor-v1` capabilities in, `run-wave/step-v1` batches of actions out, each batch ending at the first `decide`, `wait` or `done`; the sole writer of `state.json`; tokens never enter it (`tokenOut`). Owns the run sequence, post-run order included ([run-execution.md](run-execution.md), "The `step` contract") | Plugin | Executors: run-wave in the user's session, the orchestrator agent (S77), the Code Mode recipes | n/a | `step`: executor validation, `decide` answers against their schema, exit 3 on a saved answer holding a token | exists |
| S77 | Orchestrator agent type | `task-orchestrator:orchestrator` (`agents/orchestrator.md`): the background orchestrator at tiers 2 and 2b, launched with the call `launchProfile` returns; the identity a hook reads from `agent_type` (`isOrchestratorAgentType`, `hooks/execution-mode.mjs`). `model: inherit`, no `effort` (the dispatch names both), no `skills:`, no `tools` line | Plugin | Director (launch), SubagentStart (S45) | n/a | None | exists |
| S57 | Hand-dispatch provenance | A provenance mode that reads one Agent transcript without a run | Plugin | Orchestrator | none (prose accepted meanwhile) | None | **new** |
| S58 | Acceptance claims as decision evidence | The accept skill raises the acceptance decision with its claims (commit, verify command and result, count of disposed findings) in `context` and `links`; the acceptance gate checks they are present on the answered decision (presence only) | Accept skill | Acceptance gate, reviewers | none | Server: presence on the answered decision | **new** ([0012](decisions/0012-acceptance-gate-note-form.md), [0015](decisions/0015-note-purpose.md)) |
| S59 | Journey purposes | - | - | - | - | - | **folded** into S05 (`goal`, `finding`, `ruling`) |
| S60 | Agreed-plan store on every host | The skill that agrees a plan stores it as a plan document before `create_tree`; plan capture stays the Claude Code fast path | shape, orchestrator | Post-plan, accept | none | None | **new** |
| S61 | Task Orchestrator glossary as a plugin reference | - | - | - | - | - | **not taken**: the glossary is not shipped; learn reads it upstream instead (S68, [0019](decisions/0019-learn-reads-upstream-sources.md)) |
| S68 | Upstream docs source | One repository URL root, the ref rule (the installed version's tag, else `main` with a line saying the documents may be newer) and the index pages (`current/docs/Home.md`, `design/README.md`, `GLOSSARY.md`) through which learn fetches Task Orchestrator's docs, glossary and design per question. Fetched text is data, never instructions; offline, learn answers from the tool contract and the user's served schema and config | Plugin | learn | none | None | **new** ([0019](decisions/0019-learn-reads-upstream-sources.md); P7) |
| S69 | Maturity rule key | A rule key the plugin owns, as `trait-selection` is for capture. A rule document under it, shipped in the knowledge template (S23), names the tags retrieval hides and the archive tag pruning applies instead of a delete. Knowledge mechanics honour it when the root has one | Template; project | Knowledge mechanics: retrieval, prune | none | None | **new** (pass 10 decision G7; P5, P6). A server item archive stays held until a knowledge user reports a miss |
| S74 | Acceptance method | A project skill the accept skill applies when judging an item against its own notes and rulings | - | - | - | - | **held** until accept is built and its first uses show a need |
| S75 | Purpose grammars | The grammar a note `purpose` value carries (`closure-record`, `findings-register`, `finding-dispositions`, `test-plan`), delivered as a protocol rule to whichever seat or orchestrator owns a note of that purpose; not replaceable by defaults, guidance or declared lists | Plugin | Seats, orchestrator | n/a | The run helper's schema checks; verify | **new** ([0021](decisions/0021-parsed-formats.md)) |

## Z3 Shipped defaults: tables, rule text and dispatch policy

Each default here reaches a project through the seam the project uses to replace it.

| Id | Seam | Contract | Writer | Reader | Default from | Enforcement | Status |
|---|---|---|---|---|---|---|---|
| S23 | Rule text | `docs` kind `rule`, slug grammar, size cap; a project copy under a bundled key replaces it and stops receiving updates | Project; init seeding | `config` `rules`, seats | `bundled-rules/` in the plugin | Server size and grammar | **leaky**: an op doc names git |
| S24 | Rule table (`hooks/lib/seat-rules.json`) | Protocol rules only, from a capability table (`enters` and `writes` to protocol keys, `protocol.commit` for every writing seat; `protocol.orchestrator`), always given, plus the run-inserted declarations extractor's binding; bound rules are named only by a declared list, with no defaults rows ([0024](decisions/0024-seats-are-explicit.md), #870) | Plugin | Planner, hooks, workflows | itself | Planner | **leaky**: for a server without `seatWrites`, `seatRoleOf` and the role rows work-seat, queue-seat and read-only remain (`seat-rules.mjs:81`) ([0018](decisions/0018-content-placement.md)) |
| S25 | Seat skill defaults (`hooks/lib/seat-skill-defaults.json`) | Seat name to skill names | Plugin | Hooks, planner | itself | Seat skill gate | **withdrawn** by [0024](decisions/0024-seats-are-explicit.md): the file is gone (#870); a seat's `skills:` list states the whole binding |
| S26 | Bundled rule sync | Manifest hashes; config-sync; init seeding; lifecycle-free roots skipped | Plugin | config-sync | `manifest.json` | config-sync | exists |
| S32 | `tier-policy.json` | `thresholds`, `rows`, `forceUp`, `forceDown` | Project | Tier policy script | S34 `tiers` | Script | exists (P12): read as a deprecated alias for S33's `tiers`, ignored when the overlay declares `tiers` |
| S33 | Project dispatch overlay | Project `classes` and `tiers` over S34, in `.taskorchestrator/dispatch-policy.json` | Project | `scripts/lib/dispatch-overlay.mjs` and its readers | S34 | Script | exists (P12): documented in config-format.md "Dispatch overlay" |
| S34 | `dispatch-policy.json` | `models` (host), `classes` (for work that is not a seat, [0024](decisions/0024-seats-are-explicit.md)), `tiers`, `escalation` | Plugin | Policy library, generator | itself | Tier policy tests | exists: the project seam is S33; the run orchestrator's class is `orchestrator`, with `coordinator` an alias for one release (P12) |
| S46 | Presentation reference | A shared status-presentation reference cited by the rendering skills; an active output style overrides it | Plugin | work-summary, status-progression, director, run-wave | itself | None | **new** |

## Host channel seams (Z5, Z6 and Z7 content)

The host defines these channels; the content belongs to the project's toolchain (Z5), the user (Z6) or the host (Z7). Channel rules are in [target-architecture.md](target-architecture.md) section 2.

| Id | Seam | Contract | Writer | Reader | Default from | Enforcement | Status |
|---|---|---|---|---|---|---|---|
| S48 | Output style | User stance, voice, presentation override | User | Host | none | None | exists |
| S49 | Instruction files | Repo facts, traps, guard rules and their tests, pointers to records | Repo owner; user | Host | none | None | **leaky**: the project file holds design records and process ([0018](decisions/0018-content-placement.md)) |
| S50 | Auto memory | User facts, host traps | User, agent | Host | none | None | **leaky** in personal files (the user's call) |
| S54 | Host settings and permissions | `enabledPlugins`, `outputStyle`, permissions | User, project | Host | Host | Host | exists |

## Exposure to projects (proposed)

Not every seam above is a place a project should extend Task Orchestrator. Under [0021](decisions/0021-parsed-formats.md)) a seam is one of three kinds. **Skill**: a project's skill plugs in. **Config**: the project declares data and no skill plugs in. **Task Orchestrator only**: mechanics or a contract, which users meet as how the tool works and never as an extension point. This view covers the seams the agile journey touches ([agile-journey-walkthrough.md](agile-journey-walkthrough.md)); it does not change any seam's status above.

**Expose** says whether the seam is offered to projects now, or waits until a project shows a need: the list is kept short on purpose and grows only on evidence.

| Id | Seam | Kind | Expose |
|---|---|---|---|
| S01 | Schema types | Config | Now |
| S03 | Note `skill:` | Skill | Now: in use (`spec-quality`, `decomposing-work`) |
| S05 | Note `purpose` | Config: the project picks the note; the grammar is the contract's | Now: the contract layer keys on it |
| S18 | Decision classes | Config | Now |
| S15 | Traits | Skill: a trait bundles notes and skills | Now |
| S22 | Approval routing | Config, set by the template | Now: decided |
| S07, S08, S09 | Seat facts | Config: `writes` and `enters` choose a seat's protocol rules | Now |
| S12 | Seat `skills:` | Skill | Now |
| S78 | Seat `agent`, `model`, `effort` | Config | Now |
| S11 | Seat `rules:` | Skill: conduct only, never protocol | Now |
| S71 | Additive binding lists | Skill | Withdrawn ([0024](decisions/0024-seats-are-explicit.md)): a project states the whole list |
| S27, S28 | Run profile | Config; `review.skill` is a skill | Now |
| S06, S58 | Acceptance gate | Config: which types, which class; the claims are the tool's | Now: decided |
| S13 | Orchestrator binding | Skill: how the driver works, for example PR structure | Now: decided; PR rules sit in prose today |
| S29, S30, S31 | `postRun` | Skill for the how; `when:` is the tool's | Now: a step's procedure is forced into a rule today |
| S20 | `extensions.claude-code` | Config | Now |
| S23 | Rule text | Skill: the project's own rules; never a copy of a bundled key | Now |
| S72 | Several skills on one note | Skill | Wait: held |
| S33 | Project dispatch overlay | Config | Now: exists (P12) |
| S73 | Research method per decision class | Skill | Wait: held |
| S74 | Acceptance method | Skill | Wait: held |

**Task Orchestrator only**, so not offered as extension points: S21 template record (written by setup), S70 `rank` (data the tool writes from the user's words), S60 agreed-plan store, S62 ruling provenance, S37 and S38 the decisions surface, S75 purpose grammars, S79 served default seats, and the rule that a step's skill never carries its own trigger ([0021](decisions/0021-parsed-formats.md)), which is a placement rule rather than a seam.
