# System context

The context map of Task Orchestrator: the zones and actors of [target-architecture.md](target-architecture.md) as nodes, and the edges between them labelled with what crosses and what kind of edge it is, drawn once as it is today and once as the target. It is for contributors and reviewers who need to see at a glance which way a dependency runs and which edges no contract declares. The "today" diagram describes the state of 2026-11-30; the "target" diagram is not built. Both diagrams use the same node names, so only edges and labels move. Edge ids such as S05 are seams in [seams.md](seams.md).

## Edge legend

| Kind | Drawn as | Meaning |
|---|---|---|
| **served fact** | solid, label starts `served:` | The server serves a fact and the reader acts on it without deriving it again |
| **declared list** | solid, label starts `declared:` | A project or operator declares config through a published seam; the reader takes it as written |
| **override** | solid, label starts `override:` | A shipped default reaches the platform through the same seam a project uses to replace it |
| **conformist** | dotted | One side adopts the other's model with no contract declaring it: reading another zone's names, prose or layout. Every dotted edge is a leak |

Edges with no kind prefix only deliver (tool calls, context injection): they carry content and decide nothing.

## Today

```mermaid
flowchart TB
  Host[Host: Claude Code]
  UserZ[User stance: style, memory]
  Instr[Instruction files]
  Server[Server: state, gates, contract]
  SrvCfg[Server config: process types]
  Mech[Plugin mechanics: hooks, mechanics skills, agents, workflows, scripts]
  Defaults[Shipped defaults: engineering skills, conduct rules, tables, dispatch policy]
  ProjCfg[Project config: schemas, traits, seats]
  ProjRules[Project rules]
  RunProf[Run profile]
  ProjSkills[Project skills and toolchain]
  Orch[Orchestrator]
  Seats[Seat agents]
  Dir[Director]
  SrvCfg -->|declared: boot import| Server
  ProjCfg -->|declared: per-root push| Server
  Mech -->|tool calls| Server
  Orch -->|tool calls with the run token| Server
  Dir -->|answer, ack and escalate served on the director profile only| Server
  Seats -->|tool calls with a seat token| Server
  ProjCfg -->|override: seat rules and skills replace defaults| Defaults
  Mech -->|context and guards| Host
  UserZ -->|always on| Host
  Instr -->|always on| Host
  Defaults -.->|defaults by a role derived from name and phase| Mech
  RunProf -.->|read by the planner, contract only in code| Mech
  Mech -.->|implements live-checks policy| ProjRules
  Mech -.->|approval sets the pipeline in motion| ProjCfg
  Defaults -.->|note shapes inside rules| ProjCfg
  ProjRules -.->|parity test: bundled text authored here| Defaults
  ProjSkills -.->|orchestrator rules bound in prose| ProjRules
  RunProf -.->|review.step names a prose heading| ProjSkills
  Instr -.->|design records and git workflow| ProjRules
  Mech -.->|links to repo-only files| Instr
```

## Target

```mermaid
flowchart TB
  Host[Host: Claude Code]
  UserZ[User stance: style, memory]
  Instr[Instruction files]
  Server[Server: state, gates, contract]
  SrvCfg[Server config: process types]
  Mech[Plugin mechanics: hooks, mechanics skills, agents, workflows, scripts]
  Proto[Protocol rules]
  Defaults[Shipped defaults: engineering skills, conduct rules, tables, dispatch policy]
  ProjCfg[Project config: schemas, traits, seats]
  ProjRules[Project rules]
  RunProf[Run profile]
  ProjSkills[Project skills and toolchain]
  Orch[Orchestrator]
  Seats[Seat agents]
  Dir[Director]
  SrvCfg -->|declared: boot import of process types and purpose-marked mechanism traits| Server
  Defaults -->|override: templates and mechanism traits, through the seams a project uses| SrvCfg
  ProjCfg -->|declared: per-root push of purpose, writes, orchestrator binding, approval routing| Server
  Server -->|served: seat facts, note owners, purposes, orchestrator binding| Mech
  Mech -->|tool calls| Server
  Orch -->|tool calls with the run token: orchestrator notes, any trigger on a member| Server
  Seats -->|tool calls with a seat token| Server
  Dir -->|decisions_*: authority from class and the decide capability| Server
  Defaults -->|override: bound rules and skills a declared list names, no defaults by seat name (0024)| Mech
  Proto -->|served: chosen from enters and writes| Mech
  ProjRules -->|declared: on seat lists and the orchestrator binding| ProjCfg
  Defaults -->|override: bundled rule sync, sole source| Server
  RunProf -->|declared: documented fields verify, review.skill, postRun rule and skill| Mech
  Mech -->|declared: hands off to the bound skill| ProjSkills
  Mech -->|resolved RULES and SKILLS line of the orchestrator binding| Orch
  Mech -->|dispatch: protocol from enters and writes, effective transitions| Seats
  Mech -->|context, resolved binding lines, guards| Host
  UserZ -->|override: stance and presentation| Host
  Instr -->|repo facts and pointers to records| Host
  classDef moved stroke:#e8590c,stroke-width:3px
  class SrvCfg,ProjCfg,Defaults,ProjRules,RunProf,Instr,Mech,Orch,Seats,Dir moved
```

## What moves

- **The plugin stops reading the project.** Every dotted edge from plugin mechanics becomes a served fact or a declared list: note jobs come from note `purpose` (S05), note owners from the served owner (S64), seat capability from `writes` (S09), stage order from `after` (S08), post-run procedures from `postRun[].skill` (S30), a rule's hold list from `ruleOutputs.hold` (S41), what plan approval sets in motion from approval routing (S22).
- **Decision ops leave the director profile.** `answer`, `ack` and `escalate` are still served on the director profile only; the target serves `decisions_*` on every profile that needs them. Authority from the decision class and the credential is built ([0003](decisions/0003-role-neutral-decisions-surface.md)).
- **The server config gains the mechanism traits**, and the bundled rules become the only source of their own text: dogfood copies go ([config-layering.md](config-layering.md)).
- **The instruction file keeps facts and pointers.** Design records and process move to decision records, project rules and the skills that own them ([0018](decisions/0018-content-placement.md)).
- **Seats are explicit.** The plugin's defaults by seat name go; a declared list states the whole binding and a setup template writes the recommended lists ([0024](decisions/0024-seats-are-explicit.md)).
- **The user's stance overrides presentation** through the output style instead of the core hook carrying a presentation of its own (S46, S48).
