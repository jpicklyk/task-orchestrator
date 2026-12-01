# Config layering

How configuration reaches Task Orchestrator: the server config (global floor) and each root's project config, traits and their replace rule, the plugin's tables, the client files only the plugin reads, the paths each one travels, and which document owns which half of the contract. It is for contributors changing config handling, the plugin's config readers or the shipped defaults, and for agents deciding where a process change belongs. It describes origin/main at `ce75ca2a8` on 2026-11-26, updated on 2026-12-01 for P12 (the two rule classes, the dispatch overlay, bundled rules without repo copies); each section marks what is true **today** and what is **target**. Owner decisions cited as "boundary decision N" come from the boundary analysis owner answers of 2026-11-26 (`plans/boundaries/README.md`, not tracked); where one has a record, the record is linked. Zones are those of [target-architecture.md](target-architecture.md); seams are catalogued in [seams.md](seams.md).

## The invariants

- **Runtime config is stored, never read from a file.** The server reads the stored head per call. The server config file is imported at every boot; a project config is pushed per root. Editing either file changes nothing until it is imported or pushed ([repo-architecture](../.claude/skills/repo-architecture/SKILL.md) project skill, "Config traps").
- **One precedence rule.** A specific declaration beats a generic one, and the root beats the server at the same level. The per-facet table is in [config-format.md, "How the layers combine"](../claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md#how-the-layers-combine); this document does not copy it.
- **Every field is inherited whole or replaced whole.** A root inherits a field from the server config or replaces it whole; no list composes across layers, and a seat's or the orchestrator binding's list states the whole binding ([0024](decisions/0024-seats-are-explicit.md)).
- **A trait is replaced whole.** When a root's `traits:` map names a trait, every dimension of it (notes, seats, resources, dispatch, `builds`) comes from the root's entry, and a dimension it omits is empty. So a project that overrides a server-config trait to add one line must restate the rest. This is what lets the server config ship mechanism traits safely: a project replaces one by name and never merges into it.
- **The server stores what it does not act on.** `skill`, `skill_mode`, seat `rules` and `skills`, `extensions`, seat `writes` and the orchestrator binding (and, in the target, note `purpose`) are parsed, validated and served, never enforced by the server. The plugin is their reader.
- **Client files never reach the server.** `run-profile.json`, `tier-policy.json` and the project dispatch overlay hold local paths and client choices; the plugin reads them from the checkout.

## The two server-side layers

### Server config (global floor)

The file `deploy/global-config/.taskorchestrator/config.yaml`, mounted as `AGENT_CONFIG_DIR` and shared by every root on the server.

**Today** it holds only the process types every project gets for free (`agent-observation`, `improvement-proposal`, `session-retrospective`, `container`, `project`, `retrospective-trend`), declares no seats, and its header forbids traits. Two results:

- The traits that plugin mechanics read (`session-tracked`, `delegated`, `reviewed`, `has-carry-ins`) exist only in the dogfood config, so a project that uses only the server config has none of them. The plugin still reads their note keys by literal, and the retrospective triage then counts every scope as unclean (see [run-execution.md](run-execution.md), "Retrospective").
- `container` is `lifecycle: manual` here and `permanent` in the dogfood config, for a reason that holds for any project.

**Target** (boundary decision 19):

- The server config ships the seat-less mechanism traits, each note carrying its `purpose` ([0015](decisions/0015-note-purpose.md)): `session-tracked` (`closure-record`, an orchestrator note), `delegated` (`dispatch-provenance`, `required: false`, guidance pointing at the provenance grammar, and the agent routing for the plugin's seat agents), `reviewed` (`findings-register`, `finding-dispositions`, `fix-cycle-rulings`, without any project's skill or arbitration lines) and `has-carry-ins` (`carry-in-dispositions` for the planner's record and the orchestrator's late record). They are inert until a type names them.
- `container` becomes `permanent`.
- The header rule becomes: the server config holds the process types and the seat-less traits plugin mechanics read; project traits stay per root.
- Process-type guidance speaks of closure records and dispatch provenance, never of a project's note keys, and the retrospective method is bound to its note with `skill:` instead of described in guidance.
- `delegation-metadata` stays optional by default. On a run, the orchestrator fills it from transcripts after the seats finish; on a hand dispatch, where no generator exists, prose is the sanctioned form.

**Why only seat-less traits.** The structural checks F1-F5 run per document ([config-format.md, "Structural errors (F1-F5)"](../claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md#structural-errors-f1-f5---reject-the-push-and-fail-the-boot-import)). A server-config trait that added a seat to a project's seats would never be checked as a union with them. A trait that only labels notes with an existing seat name, or with the orchestrator note owner, carries no such risk. Seat-adding traits such as `needs-test-author` stay shipped examples and setup templates ([0009](decisions/0009-setup-applies-tested-templates.md)).

### Project config

One root's `.taskorchestrator/config.yaml`, pushed per root and layered over the server config for that root's items. It holds the project's workflow decisions (zone Z4 Project process): its types, phases, notes and guidance, seats, traits, decision classes and `extensions.claude-code`.

**Fields** parsed and served by the server, read only by the plugin (`purpose` and approval routing are not built):

| Field | Where | Record or document |
|---|---|---|
| `purpose` on a note entry | Schema and trait notes | [0015](decisions/0015-note-purpose.md) |
| `writes` on a seat entry (optional; default from phase; built) | Schema and trait seats | [0016](decisions/0016-seat-capability-and-orchestrator-notes.md), [seat-model.md](seat-model.md) |
| The orchestrator binding (`orchestrator:` with `rules`, `skills`; built) | Config root and traits only; a schema reaches a trait's binding through `default_traits` | [0017](decisions/0017-orchestrator-binding.md) |
| Approval routing: what plan approval sets in motion | An `extensions.claude-code` key (name set when it lands); default today's behaviour; each setup template sets it | [run-execution.md](run-execution.md), "Front door" (boundary decision 16) |

A seat named `orchestrator` or `coordinator` already warns and is refused one release later; `seat: orchestrator` on a note entry is unchanged and marks an orchestrator note ([0016](decisions/0016-seat-capability-and-orchestrator-notes.md)).

**The dogfood config in the target** (this repository's `.taskorchestrator/`): its phased `orchestrator` seat entries go; it inherits `container` and `has-carry-ins` from the server config and keeps overrides of `session-tracked`, `delegated` and `reviewed` only where it adds project lines, each override restating the `purpose` markers (a trait is replaced whole); `quick-fix` names the `session-tracked` trait instead of declaring a second closure record; its byte-identical copies of bundled rules in `.taskorchestrator/rules/` are removed (boundary decision 21), so it receives rule updates the way every other project does.

## Plugin tables

Data the plugin ships (zone Z3 Shipped defaults). Under [0024](decisions/0024-seats-are-explicit.md) no table binds rules or skills by seat name; a project binds them in its own lists, and a setup template writes the recommended lists once.

| Table | Holds | Today | Target |
|---|---|---|---|
| `claude-plugins/task-orchestrator/hooks/lib/seat-rules.json` | Rule keys per seat | Two rule classes ([0018](decisions/0018-content-placement.md)): the protocol rule, chosen from the served `enters` and `writes` (`capabilities` block), and defaults rows keyed by seat name, which a declared `rules` list replaces and an `{add: [...]}` form extends (#854); an `orchestrator` row holds the defaults of the orchestrator binding. The role derived from name and phase remains for a server without `seatWrites`. See [seat-model.md](seat-model.md) | The capability table and `protocol.orchestrator` stay; the defaults rows and the `orchestrator` defaults row go ([0024](decisions/0024-seats-are-explicit.md)) |
| `claude-plugins/task-orchestrator/hooks/lib/seat-skill-defaults.json` | Skill names per seat | Keyed by seat name; a declared `skills` list replaces it and an `{add: [...]}` form extends it (#854) | Removed ([0024](decisions/0024-seats-are-explicit.md)) |
| `claude-plugins/task-orchestrator/dispatch-policy.json` | `models` (host), `classes` (model and effort per class of work that is not a seat, [0024](decisions/0024-seats-are-explicit.md)), `tiers` (sizing), `escalation` | The class is named `orchestrator`, the old name `coordinator` accepted for one release (`CLASS_ALIASES`); the project dispatch overlay `.taskorchestrator/dispatch-policy.json` replaces a class's `model` and `effort` and merges `tiers` (below) | The alias is removed in the next release; a seat's `agent`, `model` and `effort` are declared on the seat, not chosen by class ([0024](decisions/0024-seats-are-explicit.md)) |
| `claude-plugins/task-orchestrator/bundled-rules/` with its `manifest.json` | Rule text for protocol rules and bound rules | The sole source; the parity test refuses a project copy under a bundled key unless it is a declared override (boundary decision 21). A project copy under a bundled key still replaces it and stops receiving updates | Unchanged |

**Binding** is the project's declared list and nothing else: a list states the whole binding, a seat that declares no list is bound to nothing, and no list removes a protocol rule. The layer and concept tables are in [0018](decisions/0018-content-placement.md) and [0024](decisions/0024-seats-are-explicit.md).

## Client file seams

Files the plugin reads from the checkout beside the project config. The server never sees them.

### `run-profile.json`

One file with one reader (the run-wave snapshot), so it is split by section, not by file: its contract names the zone of every field. **Today** the contract exists only as the validator in `claude-plugins/task-orchestrator/scripts/run-planner-lib.mjs` (`validateSnapshot`, the `profile.*` checks); **target**, it is a "Run profile" section of `config-format.md`, and the code keeps validating it.

| Field | Zone | Note |
|---|---|---|
| `shell`, `verify[]` (`name`, `command`, `appliesTo`, `ownedTestsPattern`, the `<worktree>` and `<ownedTests>` placeholders), `searchScope`, `worktreeRoot`, `appendOnlyFiles`, `knownRed[]` | Z5 Project toolchain | What the project's work runs on |
| `verify[].seats` | Z4 Project process | A process binding inside a toolchain entry, documented as such |
| `redProofShapesWithoutOrchestrator` | Z4 Project process | Which red-proof shapes the project's process leaves the orchestrator nothing to run for |
| `branchPrefix`, `maxItems` | Z4 Project process | |
| `review.{mode, skill, onFail}` | Z4 Project process | **Target**: `review.step` is removed. Today it names a heading in project prose (`"wave.md Step 5"` in this repository), which breaks on any edit and no check sees; the named skill declares its own hand-off entry. See [run-execution.md](run-execution.md), "Review hand-off" |
| `postRun[].{step, when, rule, command, appliesTo}` | Z4 Project process | **Target** adds `skill` (the step's procedure) beside `rule` (its must-dos), at least one of the two; `step` names also become meter label classes. See [run-execution.md](run-execution.md), "Post-run steps" |

### Project dispatch overlay and `tier-policy.json`

**Today** `.taskorchestrator/dispatch-policy.json` carries `classes` (`model`, `effort` per class) and `tiers` over the plugin's file, read by `claude-plugins/task-orchestrator/scripts/lib/dispatch-overlay.mjs` from beside a project-scope config only, and documented in `config-format.md` under "Dispatch overlay". `.taskorchestrator/tier-policy.json` is a deprecated alias for `tiers`, used with a warning only when the overlay has none.

**Target**: unchanged (boundary decision 22); the alias keys and `tier-policy.json` go in the next release. A seat's own `agent`, `model` and `effort` are declared on the seat, and a trait's `dispatch.<phase>.seats.<seat>` entry still overrides them for items carrying the trait ([0024](decisions/0024-seats-are-explicit.md)); neither is this file.

## Delivery paths

| Path | Carries | Takes effect | Today | Target |
|---|---|---|---|---|
| **Boot import** (`server-config-import` data step, `ServerConfigImportStep`) | The server config file under `AGENT_CONFIG_DIR` | At every boot; a restart reloads it | Process types only | Also the purpose-marked mechanism traits |
| **Per-root push by `config-sync`** (`claude-plugins/task-orchestrator/hooks/config-sync.mjs`, on SessionStart and on a change to `config.yaml`) | The located project config (or the user-level config of a personal root); the project's `rules/*.md`; on SessionStart, the bundled rules by manifest hash | Immediately; a push hot-reloads | Over the REST API (`validate`, then `push` with `expectedVersion`); a no-op when no REST URL is configured; a lifecycle-free root gets no bundled rules | Unchanged path; the bundled rules are the only source of their text |
| **`config` `push` by hand** (`config` tool or `POST /api/v1/ops/config`) | Any per-root document | Immediately | Strict: a document with any error is refused whole | Unchanged |
| **Knowledge profile off Claude Code** | Would carry a knowledge root's config | n/a | No path: the `config` tool's ops are on the orchestration profile only (for example `ConfigPushOp.kt:41`), and only the Claude Code hook pushes over REST | Held, kept free of `config` by the knowledge-profile guard rails. Reopen when a knowledge-profile connection whose MCP `initialize` client name is not Claude Code shows in server logs or a user report (pass 10 decision G11); meanwhile a REST push, documented by configure-server, is the workaround |
| **Client files** | `run-profile.json`, the dispatch overlay (and the deprecated `tier-policy.json`) | On the next plugin read | Read from the checkout | Unchanged |

```mermaid
flowchart LR
  SrvFile[Server config file: process types and mechanism traits]
  ProjFile[Project config file: types, overrides, orchestrator binding]
  ProjRules[Project rules]
  BRules[Bundled rules]
  Import[Boot import]
  Sync[config-sync hook]
  Store[(Stored config and rules)]
  Resolver[Server resolver]
  Tables[Plugin defaults tables]
  Overlay[Project dispatch overlay]
  RunProf[Run profile]
  Readers[Plugin readers]
  KClient[Knowledge client off Claude Code]
  SrvFile -->|every boot, from AGENT_CONFIG_DIR| Import
  Import --> Store
  ProjFile -->|SessionStart and file change, REST push per root| Sync
  ProjRules -->|rule documents| Sync
  BRules -->|by manifest hash, sole source| Sync
  Sync --> Store
  Store -->|stored head, read per call| Resolver
  Resolver -->|schema, seats with writes, orchestrator binding| Readers
  Tables -->|protocol from enters and writes, protocol rules from enters and writes| Readers
  Overlay -->|classes and tiers over dispatch-policy.json| Readers
  RunProf -->|read from the checkout, never delivered| Readers
  KClient -.->|no delivery path, held| Store
```

The diagram shows the target. The server config's mechanism traits and the `purpose` field are not built yet; the remaining nodes and edges are today's.

## Who owns the contract

Two documents claim the config contract today: [current/docs/config-reference.md](../current/docs/config-reference.md) opens as "the canonical description of a Task Orchestrator config document", and [config-format.md](../claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md) covers the same keys from the plugin side. The real authority is the parity-tested key catalog plus `config.schema.json`. The target split (boundary decision 24):

| Document | Owns |
|---|---|
| `current/docs/config-reference.md` | What the server parses, validates and serves: key ownership by layer, strict validation and parse modes, the published values of `purpose`, the served shape of `writes` and the orchestrator binding |
| `config-format.md` | How the plugin reads config: what each `purpose` value's consumer does and what happens when no note carries it, the plugin tables and how a seat's rule keys resolve (the seat's protocol rules first, then its declared list), authoring guidance, and the client-file sections (run profile, dispatch overlay with the `tier-policy.json` alias) |

**Today's overlap to cut:** the "Seat rules" section of `config-reference.md` restates the plugin's rule classes; it becomes a pointer to `config-format.md`.

## Traps

- **A trait override drops what it does not restate.** A project override of a server-config mechanism trait that omits the `purpose` marker turns that mechanism off for its types (after the one-release fallback, see [0015](decisions/0015-note-purpose.md)).
- **No server config mounted.** `configure-server` allows running without the mount. Then no mechanism trait exists unless the project declares one, and every purpose-driven mechanism reports itself off rather than guessing.
- **The dogfood config is not the server config.** This repository's `.taskorchestrator/config.yaml` is pushed per root by `config-sync` and never mounted; the server config is `deploy/global-config/.taskorchestrator/`.
