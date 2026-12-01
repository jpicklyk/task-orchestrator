# Target architecture

The one picture every change to Task Orchestrator is judged against: the zones that say what kind of statement something is and who owns it, the host channels that carry text to an agent, the actors that act through those channels, and a responsibility matrix with one row per system concept. It is for contributors and reviewers who need to decide where a statement, check or default belongs, and for whoever plans the work packages in [architecture-breakdown.md](architecture-breakdown.md) that move today's leaks. It describes the state of 2026-11-30: each matrix row says what is true today and what the target is, and the target is not built yet unless a row says so. The seams named here are catalogued in [seams.md](seams.md); the context map is [system-context.md](system-context.md). The why behind settled choices is in [decisions/](decisions/README.md), notably [0016](decisions/0016-seat-capability-and-orchestrator-notes.md), [0017](decisions/0017-orchestrator-binding.md) and [0018](decisions/0018-content-placement.md). Terms follow [GLOSSARY.md](../GLOSSARY.md).

Companion documents: [seat-model.md](seat-model.md) (seats, protocol choice, orchestrator notes), [config-layering.md](config-layering.md) (server config, project config, traits, defaults tables), [run-execution.md](run-execution.md) (front door to retrospective), [enforcement-map.md](enforcement-map.md) (every check and where it sits) and [journey-overlay.md](journey-overlay.md) (the user journeys walked against this picture).

## 1. Zones

A zone is a kind of content with one owner. A file holds content of one zone only; a file that holds two is a finding. Zones are analysis words: the only zone-level terms meant for shipped text are "server config", "project config", "shipped default" and "host" (each a proposed glossary entry).

| Zone | Owner | Holds | Never holds |
|---|---|---|---|
| **Z1 Server** | Tool author | State and gates: items, notes, dependencies, documents, lifecycle and phase gates, seat facts and owning seats, runs, run tokens and seat tokens, decisions and their classes, credentials and profiles, config parsing, validation and serving, and the tool contract (`@Doc`, tool and op prose, MCP instructions). It says whether something exists, who owns it and whether a transition is allowed. It serves what config declares even where it does not act on it (`skill`, `rules`, `skills`, seat `writes`, the orchestrator binding and each note's computed owner; in the target also note `purpose`). | Engineering craft; a project's workflow decisions |
| **Z2 Plugin mechanics** | Tool author | The server's client-side half: mechanics skills, hooks (timing and enforcement), agent definitions (role-particular text and tool lists), workflows and scripts, the protocol rules, and host integration (Agent `model`/`effort`, ToolSearch, plan mode, `AskUserQuestion`). It explains how to use the tools to run work and decides only from facts the server serves or the host reports. | A project's notes, seats, commands or policy; a process step a project could choose differently |
| **Z3 Shipped defaults** | Tool author, replaceable by the project | Generic policy that reaches the platform through the same seam a project uses to replace it: engineering skills, conduct rules given as seat defaults, the defaults tables (seat rules and seat skills keyed by seat name, and the orchestrator row), `dispatch-policy.json` classes and tiers, the server config's process types and seat-less mechanism traits, setup templates, and the presentation reference. | A default that reaches the platform any other way (that is a misplacement, however generic it reads) |
| **Z4 Project process** | The project | The project's workflow decisions: its schemas (types, phases, notes and their guidance, seats and their `writes`, traits), the orchestrator binding at root and trait level, decision classes, `extensions.claude-code` (steering, retrospective, template record, approval routing), project rules, the process fields of the run profile, and its dispatch overlay. | Tool mechanics; another project's process |
| **Z5 Project toolchain** | The project | What the project's work runs on: build, tests, linters, CI, deploy, the toolchain fields of the run profile (`verify[]` commands, `shell`, paths), project skills (repo mechanics, and the skills a note's `skill:` or a seat's `skills:` points at), project commands, and the repo facts in the project instruction file. | Decisions the schema makes |
| **Z6 User stance** | The user | What the user chooses across projects: the output style (voice, presentation, analysis stance), the user-level instruction file, auto memory (user facts, host traps), and the user-level config of a personal root. It must survive the swap test and the owner test (section 5). | A project's process; a tool's mechanics |
| **Z7 Host** | Shared runtime (Claude Code) | Events, subagents, permission modes, plan mode, settings and permissions, the plugin cache. | Anything a project or the tool decides; knowing the host is allowed only in Z2's host-integration parts |

"Server config" (the global floor) is `deploy/global-config/.taskorchestrator/`, imported at boot and shared by every root; it is Z3 content delivered through a Z1 seam. "Dogfood config" is this repository's own `.taskorchestrator/`, which is Z4 content for this one project and must never be the place a shipped default is authored. [config-layering.md](config-layering.md) has the delivery paths.

## 2. Host channels

The second axis: how text reaches an agent, and when. A channel is not an owner; each may carry only the zones listed. "May carry" is the target.

| Channel | In context | Chosen by | Enforced | May carry | Must not carry |
|---|---|---|---|---|---|
| **C1 Instruction files** (project, nested and local `CLAUDE.md`; user `~/.claude/CLAUDE.md`) | Always | The level's owner | No | Z5 repo facts, traps, where things live, guard rules and their tests; Z6 at user level; pointers to records | Design records, process, method |
| **C2 Output style** | Always, for the session | User | No | Z6 stance, voice, a presentation override | Mechanics, project process, protocol |
| **C3 Skills** (mechanics, engineering, project) | On trigger or binding | Description, binding, user | No (hooks gate a bound skill) | Z2 mechanics, Z3 engineering method, Z5 repo mechanics | Every-turn facts; another zone's policy |
| **C4 Hooks, context** (SessionStart, SubagentStart, event hints, director compact) | At events | Plugin, steering | No | Z2 mechanics and live state; resolved binding lines (RULES, SKILLS) | Presentation, process policy, engineering content |
| **C5 Hooks, enforcement** (PreToolUse guards, Stop, SubagentStop) | At events | Plugin | Yes | Z2 checks on facts the hook can see | Judging prose; facts only the server holds |
| **C6 Agent definitions** | That subagent | Dispatcher | Tool list yes, prose no | Z2 role-particular conduct, tool lists | Protocol, workflow order, project note keys |
| **C7 Workflow prompts** (`workflows/*.js` in the plugin) | Inside a Workflow run | run-wave | No | Z2 text rendered from served facts and resolved keys | Literal note keys, commit style |
| **C8 MCP instructions, `describe`, `@Doc`** | On connect or describe | Server | Contract yes | Z1 tool contract | Project process |
| **C9 Served rules** (`config` `rules`, `docs` kind `rule`) | Fetched per dispatch | Rule table plus declared lists | No | Z2 protocol rules, Z3 seat defaults, Z4 project rules | Method, note shapes, procedures |
| **C10 Note guidance** (`items_read` `schema`) | When a note is filled | Schema owner | `maxLength` only | Z4, or Z3 through server config traits: what a note records and its shape | How to do the work (that goes to the bound skill) |
| **C11 Settings and permissions** | Applied by the host | User, project | Yes | Z7 hard limits, plugin enablement, style selection | Advice |
| **C12 Memory** (auto memory index and files) | Always (index) | User and agent | No | Z6 user facts, host traps | Rules restated; standing authorizations |

Slash commands are a user entry, not a channel for content: a project command is Z5, a user-invocable plugin skill is Z2.

## 3. Actors

Actors are a third axis, not zones: they act through channels on content that lives in zones. The session layers of [0001](decisions/0001-two-session-layers.md) apply unchanged.

| Actor | Does | Server identity | Conduct reaches it through | Reads |
|---|---|---|---|---|
| **User** | Decides: answers the decisions that reach it, accepts work, chooses its session mode and stance | A credential. Only a credential of kind `human` is exempt from seat enforcement (`isHumanCaller`, `platform/call/CallContext.kt:101`). Today stdio, unauthenticated HTTP and `API_AUTH_MODE=none` attach the local principal, of kind `agent` (`platform/call/LocalPrincipal.kt`), so the user's own session is not exempt on default transports | C2, C1 (user level), C12 | Everything |
| **Director** | Decides on the user's behalf within each decision class, escalates the rest, acts on the board, hands work to orchestrators; never drives | A call with no seat token. Decision authority comes from the class plus a credential's `decide` capability ([0003](decisions/0003-role-neutral-decisions-surface.md)); `answer`, `ack` and `escalate` are still served on the director profile only, as are pause, resume and reissue | The director skill; `director-guard` enforces altitude ([0002](decisions/0002-director-on-orchestrator-tools.md), [0014](decisions/0014-director-reads-skills-runs-plugin-scripts.md)) | Ids, counts, state, short reasons, one decision request in full, run rollups |
| **Orchestrator** | Drives: plans, sizes, dispatches seats, advances, resumes an item after its decision is answered, raises decisions; never answers one. The user's session in orchestration mode, or a background agent running a run | Inside a run, the **run token** (proposed glossary entry): the credential `open` returns, wire `orchestratorToken` (deprecated alias `coordinatorToken`, stored value `coordinator`). It may send any trigger on any member and write **orchestrator notes** (proposed glossary entry). Outside a run it calls with no token | The **orchestrator binding** (proposed glossary entry), the `orchestrator:` block at root and trait level, resolved into one RULES and SKILLS line ([0017](decisions/0017-orchestrator-binding.md)); `protocol.orchestrator` always first | Note bodies it needs to drive; hands the layer above only ids, counts and short reasons |
| **Seat agents** | Fill the notes their seat owns in one phase of one item; a writing seat also changes files and commits | A seat token from `assign`, for one run, item, seat and attempt | The dispatch: its protocol rule, seat rules and seat skills (C9, C3, C6, C4 SubagentStart). The protocol rule is chosen from served `enters` and `writes`, and the dispatch lists the seat's effective `transitions` ([seat-model.md](seat-model.md)) | The item's notes, minus `reads_exclude` |

The word **orchestrator** names only the session layer. Three other concepts carry the word as a composition and none of them is a seat ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md)):

| Concept | Name | Today | Target |
|---|---|---|---|
| The reserved owner of notes the orchestrator writes | Orchestrator note | Built: `OwningSeat` owns `seat: orchestrator` notes in every seat-aware schema | `seat: orchestrator` on a note entry is valid in every schema; a seat named `orchestrator` or `coordinator` warns for one release, then is refused; the server serves each note's computed owner |
| The server's run identity | Run token | Stored as a run-scoped `run_seats` row; a seat refusal lists only schema seats and names the run token apart | Described as a token, never a seat; refusal details stop listing it as a seat |
| Where the orchestrator's rules and skills attach | Orchestrator binding | Built | The `orchestrator:` block at root and trait level; a schema reaches a trait's binding through `default_traits`; it never makes a type seat-aware |

## 4. Responsibility matrix

One row per system concept. **Owning zone** is the target. **Seam** names the place a project varies the concept (ids in [seams.md](seams.md); C-ids are channels above). **Enforced at** is today unless marked target. **Today** is "clean" or the leak in a few words, with the seam or record that closes it.

| # | Concept | Owning zone | Seam | Read by | Enforced at | Today |
|---|---|---|---|---|---|---|
| M1 | Work items, hierarchy, links, dependencies, and the order `next` hands items out | Z1 | S01 type, `builds`; S70 `orderBy` per call and, in the target, `rank` per item | Every layer, through the tools | Server | clean; `rank` orders `next` and never holds an item back (S70, [0013](decisions/0013-sibling-rank.md), #818) |
| M2 | Type selects the schema; schema resolution | Z1 | S01, S15, S17 | Server; plugin through `items_read` `schema` | Server | clean |
| M3 | Lifecycle, phases, triggers, cascade | Z1 | S01 `lifecycle` | Server, status-progression | Server | clean |
| M4 | Phase gates (notes, dependencies, hold, lease, review-pending, independence) | Z1 | S02 `required`, S04 `independent_of`, S19 | Server | Server | clean |
| M5 | Item resume after an answered decision | Z1 gate, Z2 orchestrator conduct | S18 | Orchestrator | Server (`DECISION_PENDING` gate, #813) | clean |
| M6 | Note entry and guidance (what a note records, its shape) | Z4; defaults Z3 (server config traits) | S02, C10 | Seats | Server (`maxLength`) | leak: note shapes restated in rules and skills; guidance becomes the one home ([0018](decisions/0018-content-placement.md)) |
| M7 | Note purpose (which note does which job) | Z1 parses and serves; Z2 owns the vocabulary | S05 | Plugin code, prompts, entry skills | Target: server push refuses an unknown value; the plugin reports a missing purpose | leak: plugin code reads fixed note keys (for example `session-tracking` in `hooks/retro-lib.mjs`, `ORCHESTRATOR_OWNED_NOTES` in `scripts/run-planner-lib.mjs`); closed by S05 ([0015](decisions/0015-note-purpose.md)) |
| M8 | Closure record shape | Z3 (server config `session-tracked` trait guidance) | S15, S05 `closure-record` | Orchestrator, retrospective | None (shape); retrospective parser | leak: the shape is copied in several skills and rules; S05 and the trait guidance become its home |
| M9 | Dispatch provenance (`delegation-metadata`) | Z2 grammar, Z4 requiredness | S15 `delegated` trait, S57 | Retrospective, run planner | None | leak: several shapes in circulation; closed by S57, S05 `dispatch-provenance` |
| M10 | Note skill binding | Z4 | S03 | Seats | Hooks | clean in the plugin; one mis-binding in the dogfood config |
| M11 | Seat facts (name, phase, `enters`, `transitions`, `after`, `reads_exclude`) | Z1 | S07, S08 | Server, plugin | Server, in open runs | leak: verify fixes implementer-before-test-author order (`scripts/run-exec-lib.mjs:1436-1447`); closed by S44, S08 |
| M12 | Writing seat (`writes`) | Z4 declared; default from phase | S09 | Protocol resolver, commit form, tool list | Plugin | clean; `phase === 'work'` remains only as the old-server fallback ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md)) |
| M13 | Seat defaults key | Z3 tables keyed by seat name; Z4 declared lists replace them | S11, S12, S16 | Defaults tables, dispatch class, output contract | Plugin | leak: rule defaults come from a role derived from name, phase and position (`seatRoleOf`, `hooks/lib/seat-rules.mjs:58`); closed by S24 keyed by seat name; `kind` held (S10) |
| M14 | Protocol rule choice | Z2, from served facts | none (S07 `enters`, S09 `writes`) | Seat agents | Server gates; plugin | leak: chosen by the derived role; closed by S24 ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md)) |
| M15 | Seat rules and skills binding | Z4 declared; Z3 tables | S11, S12, S24, S25 | Planner, hooks | Hooks, planner | leak: dogfood rule lists written into prompts instead of declared lists |
| M16 | Owning seat and orchestrator notes | Z1 | S04, S14, S64 | Server, plugin | Server (`NoteSeatRule`) | clean; the plugin reads the served owner and keeps a fixed list only as the old-server fallback ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md), #812) |
| M17 | Seat tokens and `assign` | Z1 | S39; declared seats, else `assign` defaults | Server | Server | leak: run-wave and ralph use fixed seat names; served seats close it |
| M18 | Fix-cycle seat (`-a<n>`) | Z2 | Copies the base seat's S09 | Run executor | Verify | leak: the commit sentence goes to every base seat; closed by S09 |
| M19 | Blind test author, declarations extractor, test-first order | Z3 method; Z4 seats and order | S08 `after`, `reads_exclude`; S09 | Planner, verify | Verify | leak: the plugin blocks test-first order the server allows; closed by S08 read by verify |
| M20 | Orchestrator binding (conduct rules, skills) | Z4 declared; Z3 defaults | S13, S45 | Core hook, background orchestrator brief, run plan | None (advice) | clean ([0017](decisions/0017-orchestrator-binding.md), #833) |
| M21 | Orchestrator protocol | Z2 (`protocol.orchestrator`) | none | Orchestrator | Server, decision guard | clean (`protocol.orchestrator`, #837) |
| M22 | Feature closure policy | Z3 (the default rule `feature-closure` on the orchestrator row of the rule table) | S13 | Orchestrator | None | leak: in the core hook and run-wave text |
| M23 | Runs and the run token | Z1 | S19 `runs`, S39 | Orchestrator, director | Server | clean (#813, #812) |
| M24 | Orchestrator placement | Z2 | S34 class | Director, run-wave | None | clean; the dispatch class is still named `coordinator` (`dispatch-policy.json`), renamed with an alias in S34 |
| M25 | Run plan stage order | Z2, from served facts | S07 `enters`, S08 `after` | run-wave | Planner refusals | leak: the first queue seat is picked by position |
| M26 | Verify checks | Z2, keyed to stage rules | S08, S41, S11 | Run executor | Script | leak: fixed order and fixed checks (see M11) |
| M27 | Post-run steps | Z4 run profile | S29, S30, S31 | Post-run | Planner validation | leak: a step's procedure must be a rule (`scripts/run-planner-lib.mjs:367` requires `rule`); closed by S30 |
| M28 | Live-checks hold | Z4 project rule | S41 (`ruleOutputs.hold`), S13 | Post-run | None | leak: post-run parses a `Live-owed` line out of a note itself; closed by S41 |
| M29 | Red-proof policy | Z4 project rule; Z3 method | S29, S30, S41, S43 | Post-run, meters | None | the post-merge red-proof step and rule were removed in #842 and bug fixes go red-first; the reserved `red-proofs` label class remains in code (S43) |
| M30 | Review phase and review kinds | Z4 | S01, S15 review traits | Planner, review-wave | Server gates | clean |
| M31 | Review hand-off, fan-out, fail handling | Z4 run profile and project rules | S28 `review.skill`, `review.onFail`; S13 | run-wave, the project's implement skill | None | leak: `review.step` names a prose heading; `onFail` handling copied in three places |
| M32 | Decisions: raise, classes, answer authority | Z1 | S18, S36, S37 | Server | Server | authority from the class and the `decide` credential is built (#813); `answer`, `ack` and `escalate`, `pause`, `resume` and `reissue` are still served on the director profile only ([0003](decisions/0003-role-neutral-decisions-surface.md)) |
| M33 | Driving and deciding stay apart | Z2 hook plus Z1 | none | Every layer | Decision guard | clean |
| M34 | Decision inbox, escalation, board | Z1 reads; Z2 board skills | S18 `answerers`, `on_expiry` | User, director | Server | `decisions_read` and every `report` select are on the orchestration profile (#813); `answer`, `ack` and `escalate` stay director-only; the board is not built |
| M35 | Director altitude | Z2 (`director-guard`) | none, by design ([0002](decisions/0002-director-on-orchestrator-tools.md), [0014](decisions/0014-director-reads-skills-runs-plugin-scripts.md)) | Director | Hook | narrowed by #807; what remains open to the director is as [0014](decisions/0014-director-reads-skills-runs-plugin-scripts.md) states |
| M36 | Director identity and connection | Z1 (credential capability) | S36 | Server | Server | leak: records and glossary state the [0003](decisions/0003-role-neutral-decisions-surface.md) destination as current; [0002](decisions/0002-director-on-orchestrator-tools.md) amended to name two connections as the interim state, which still holds for `answer`, `ack` and `escalate` |
| M37 | Model and effort per class of work | Z3 dispatch policy; Z4 overlay | S16, S33, S34 | run-wave, dispatch hints | Dispatch-model guard | leak: no project seam for classes; closed by S33 |
| M38 | Dispatch-model guard reach | Z2 hook | S40 label grammar | Host | Hook | leak: denies every Agent call without `model` and `effort` wherever a config exists (`hooks/dispatch-model-guard.mjs:39-58`); target narrows it to Task Orchestrator agents and labels |
| M39 | Sizing tiers | Z3 tiers, through steering | S32, S33, S20 | Orchestrator | None | clean; S32 is undocumented |
| M40 | Cost measurement and meters | Z2 | S43 | Retrospective | None | leak: reserved label classes, one named `coordinator` (`scripts/run-exec-lib.mjs:2781`); closed by S43 |
| M41 | Retrospective trigger, triage, method, dispatch | Z2 hooks plus Z1 mark; Z3 method | S20 `retrospective`, S05 `closure-record` | Retrospective hooks | Stop hook, server mark | leak: a missing `session-tracking` note is read as a triage signal (`hooks/retro-lib.mjs:586-588`), so a floor-only project always owes a retrospective; closed by S05 |
| M42 | Observation and proposal loop | Z3 server config process types; Z2 create-item | S17 | Every layer | Server gate | clean |
| M43 | Presentation of status | Z3 shared reference; Z6 overrides | S46, S48 | Rendering skills | None | leak: presentation text in the core hook; closed by S46 |
| M44 | Commit conventions | Z2 protocol rule `protocol.commit` (item tag, `Seat:` trailer, path-scoped commits) for every writing seat; Z3 seat default `commit-message` (subject style) | S09, S11, S24 | Writing seats, verify | Verify | leak: one rule, `commit-discipline`, mixes protocol and style, and reaches a seat through a third rule class (`pluginChosen` in `hooks/lib/seat-rules.json`); closed by the two-class table ([0018](decisions/0018-content-placement.md)) |
| M45 | Merge method, merge gate, changelog | Z4 project rules | S13 | Orchestrator | The repository's merge rules, outside Task Orchestrator | leak: in project skill prose and the instruction file |
| M46 | Test strategy (method vs policy) | Z3 method; Z4 policy | S11, S12 | Test author, reviewer | Verify, in part | leak: method and policy mixed in dogfood rules |
| M47 | Project toolchain (verify commands, build, CI, plugin cache refresh) | Z5 | S27, project skills | Seats, run-wave | None | leak: repo procedures in plugin and instruction files |
| M48 | Config layering: server config, project config, traits | Z1 | S15, S17 | Server | Server | leak: mechanism traits exist only in the dogfood config ([config-layering.md](config-layering.md)) |
| M49 | Config contract documentation | Z1 doc (parse, validate, serve) plus Z2 doc (reading, defaults, authoring) | none | Authors | Parity test (key catalog and JSON Schema) | leak: two documents claim the whole contract |
| M50 | Rules: classes, text, delivery | Z2 class table; Z1 stores and serves | S11, S23, S24, S26 | Seats | Server size and grammar | leak: three rule classes today; dogfood copies author bundled text; closed by S23, S24 ([0018](decisions/0018-content-placement.md)) |
| M51 | Skills: kinds, binding, packaging | Z2, Z3, Z5 | S03, S12, S55 | Seats | Hooks | leak: repo-relative links in plugin skills; rules restating method |
| M52 | Steering | Z4 | S20 | Hooks | None | clean |
| M53 | Setup, templates, template record | Z2 start skill; Z3 templates | S21 | start, learn | CI validation (target) | not built |
| M54 | Acceptance gate and conditional grant | Z1 gate; Z2 accept skill | S06, S18, S58 | Server | Target: server gate ([0012](decisions/0012-acceptance-gate-note-form.md)); grant conditions in a skill today | leak: build-green and findings-disposed conditions are enforced only by a mechanics skill; closed by S58 (claims as evidence on the acceptance decision) |
| M55 | What plan approval sets in motion | Z4 | S22 | Post-plan skill and hook | None | leak: plugin text decides it ("Plan approval is the green light for the full pipeline", `skills/post-plan-workflow/SKILL.md:9`); closed by S22 |
| M56 | Project instruction file content | Z5 | C1, S49 | Every session | None | fixed 2026-11-26: design records and process moved out of `CLAUDE.md` to [0001](decisions/0001-two-session-layers.md), [0002](decisions/0002-director-on-orchestrator-tools.md), [0018](decisions/0018-content-placement.md) and the `repo-architecture` and `implement` project skills |
| M57 | Output style | Z6 | S48 | Host | None | clean |
| M58 | Auto memory | Z6 | S50 | Host | None | leak in personal files; the user's call |
| M59 | SubagentStart pointer | Z2 | S51 | Seat agents | None | leak: reaches implementer and reviewer agents only |
| M60 | SessionStart orchestration core | Z2 | S52, S20, S45 | Main session | None | leak: presentation, closure policy and orchestrator prose; closed by S45, S46 |
| M61 | Agent definitions | Z2 | none | Subagent | Tool list | leak: protocol in prose; dogfood note keys |
| M62 | MCP instructions and `@Doc` | Z1 | S53 | Every client | Server, goldens | clean |
| M63 | Headless iteration and guard bypass | Z2 (ralph) | `TASK_ORCHESTRATOR_MODE=headless-iteration` | Hooks | Most hooks return early; the decision guard, seat skill gate and skill enforcement still apply to the subagents an iteration dispatches | gap: the ralph documentation does not say which guards it turns off ([enforcement-map.md](enforcement-map.md)); closed by P13 text (pass 10 decision G9) |
| M64 | Mod plugins | Z2 (host integration) | S56 | Host | Generation check (target) | leak: own config locator and retrospective text |
| M65 | Knowledge domain | Z1 profile; Z2 profile-aware hooks; Z3 knowledge template | S21, S35 | Knowledge sessions | Hooks | partial: [0010](decisions/0010-two-domains.md) work not finished |
| M66 | Task Orchestrator's own vocabulary for users | Z2 (learn); the documents are Z1 and Z2 docs and records, read upstream | S68 (S61 not taken) | learn, authors | None | gap closed by decision: learn fetches the docs, glossary and design from GitHub at the installed version, plus the user's served schema and config; nothing is bundled ([0019](decisions/0019-learn-reads-upstream-sources.md)); not built (P7) |

## 5. How to judge a change

For each new or changed statement, rule, check or default:

1. **Place it.** Name its kind and the zone it belongs in, not the zone it sits in. Ask: if a quite different project adopted the tool tomorrow, would it want this different? No: mechanism (Z1, Z2). Yes, but most would accept a starting point: a shipped default (Z3), reachable only through the seam a project uses to replace it. Yes, with no sensible starting point: the project's (Z4, Z5).
2. **Find its seam.** Content placed in Z3 or Z4 must reach the platform through a seam in [seams.md](seams.md). No seam means a gap: add the seam, never a sterner rule.
3. **Hiding question.** Does the change make one zone know another's secret: a project's note key, seat name, command or policy in plugin text, or a host feature outside host integration?
4. **Restriction question** (a new guard or prohibition only). Name the harm, and check it is enforced where the facts are visible ([enforcement-map.md](enforcement-map.md)). A prohibition that should be a placement is a move, not a rule.
5. **Channel tests.** Swap: would it still hold under another output style? Then it is not stance. Every turn: is it needed on every turn? If not, keep it out of always-on channels. Enforcement: can advice not prevent the harm? Then it needs a hook, setting or server gate, and the prose copy goes. Owner: can the right owner change it where it sits? Duplication: is it said in two channels? Keep one, point from the other.
6. **One concept, one kind of statement.** A sentence that says what good work is belongs to an engineering skill, how to use the tools to a mechanics skill, what one tool does to the tool contract, which phases, notes and seats exist to the schema, a short must-do to a rule, and when something is hinted or refused to a hook ([0018](decisions/0018-content-placement.md)).
