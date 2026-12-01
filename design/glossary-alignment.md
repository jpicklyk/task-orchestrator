# Glossary alignment backlog

Each row below is a place where code, skills, hooks or docs disagree with [GLOSSARY.md](../GLOSSARY.md) as revised on 2026-11-23. The source is the user-journey work ([user-journey-map.html](user-journey-map.html)) and the vocabulary discussion that followed it. Every row is a candidate item. Rows are removed as they land.

## The model these rows align to

- **Seats do the work, the orchestrator drives it, and the user decides, or the director decides for them.**
- **Two session layers:**
  - The **orchestrator** drives: it dispatches, advances, resumes and carries decisions up. It never answers. Its scope is ad hoc items or one run.
  - The **director** decides within class authority. It researches, answers and escalates, and never drives.
- **Two session modes:**
  - **Orchestration mode** is the default: the user's session is the orchestrator and the user decides.
  - **Director mode**: the user's session is the director.
  - An open run is an indicator, not a mode.
- **"Coordinator" is retired as a concept.** It was an orchestrator scoped to one run. The word stays in code symbols until a major version.
- **Decisions get a role-neutral surface, `decisions_read` and `decisions_write`.** Authority comes from the decision class and the credential, not from the profile.

## A. Decisions surface (server, tool contract)

Done: `decisions_read` and `decisions_write`, authority from the class and credential, provenance, class autonomy, the resume gate (#813). `answer`, `ack` and `escalate` are still served on the director profile only.

## A+. The board (decided 2026-11-23: the board is the user's view in both modes)

| # | Where | What disagrees | Fix shape | Kind |
|---|-------|----------------|-----------|------|
| A9 | `skills/work-summary`, `skills/director` | There are two renderings of the board, and nothing on the board hands work to the director. | One board rendering. In director mode, add a way to hand work to the director from it ("handle these", "decide this class from now on"). | plugin |

## A++. Director mode on the orchestrator's tools (option C, decided 2026-11-23)

| # | Where | What changes | Kind |
|---|-------|--------------|------|
| A11 | `agents/director.md`, `skills/director/SKILL.md`, `init` registration | The hardened `claude --agent director` entry stops being the default. Director mode runs in an ordinary session on the orchestration connection. | plugin |
| A12 | `hooks/director-guard.mjs` | This becomes the one place altitude is enforced: deny body reads (note and document bodies, diffs, test output) and edits; allow skill and plugin files, a plugin's scripts (decision record 0014) and background dispatch. Its coverage list must track every tool select that returns a body. | hook |
| A13 | GLOSSARY.md (Director mode, Director profile); the altitude rule, then in root `CLAUDE.md`, now in [0002](decisions/0002-director-on-orchestrator-tools.md) | Once implemented, both describe altitude as enforced by the guard. The director profile stays served (2026-11-15 ruling) but is optional. | prose |

## B. Session layers (prose, skills, hooks)

| # | Where | What disagrees | Fix shape | Kind |
|---|-------|----------------|-----------|------|
| B2 | "coordinator" in prose: still many mentions in the plugin, `current/docs` and the `orchestration-mode` mod | It names a concept the glossary has retired. | Sweep prose, skills, hook strings and docs to "the run's orchestrator" or "orchestrator". Leave code symbols, wire fields and the DB column alone (see C1). Skill text is pinned by the Node tests, so run the full node suite. | plugin + docs |
| B4 | `claude-plugins/task-orchestrator/skills/director/SKILL.md:192-193` | The director answers only when "they told you how to answer this class", a conversation instruction, and it never dispatches research. | An autonomous answer loop: read the inbox, dispatch a research agent when evidence is needed, answer what the class (class `autonomy`) allows, and escalate the rest using the glossary's Escalation criteria. | plugin |
| B5 | `run-wave/SKILL.md:94`, `work-summary/SKILL.md:114` | An orchestrator in the user's session "shows the user the report" and waits, and work-summary sends the user to director mode. Nothing collects the user's answer in orchestration mode. | Add an inline decision card (`AskUserQuestion`) that answers through `decisions_write` with the user's words, plus a hint when `decision.raised` arrives. The server already streams that event over SSE, but no hook consumes it. | plugin + hook |
| B6 | Run-less decisions | A decision raised with only an `itemId` or `rootId` has no run orchestrator to resume it. | Write down that the user's session, as orchestrator, resumes it; under director mode, a background orchestrator or the next roadmap pass does. | prose + plugin |
| B7 | `skills/director/references/coordinator-tiers.md`, `scripts/coordinator-tiers.mjs` | "Coordinator tier" is now orchestrator placement. | Rename in prose. Rename the files at the next plugin major version, or keep them with a pointer. | plugin |
| B8 | `skills/director/SKILL.md`, `agents/director.md`, `hooks/director-*.mjs` | The bare "director" names the layer, the mode and the profile. | Qualify each use where the context does not settle it. | plugin |

## C. Code names kept on purpose

| # | Where | Decision |
|---|-------|----------|
| C1 | `RunSeat.COORDINATOR`, `RunPermissions`, `coordinatorToken`, `coordinatorSeenAt`, `coordinator_seen_at`, `coordinatorStalled` | **Done.** Renamed to the orchestrator terms; request fields accept the old names as input aliases, 4.x responses carry both keys, deprecated names are removed in 5.0, and the column is not renamed. |
| C3 | `ToolProfile.DIRECTOR`, `/mcp/director` | Keep them. The profile is the director's own tool set and is no longer where answers come from. |

## S. Seat names (server, schema validation)

**Superseded by [0016](decisions/0016-seat-capability-and-orchestrator-notes.md) (2026-11-26):** the orchestrator is never a seat; `orchestrator` stays only as a reserved note owner, because a seat that is never filled needed more special cases than the one line it saved. The 2026-11-23 ruling to keep the `orchestrator` seat is superseded. A seat named `director` is refused, and `orchestrator` or `coordinator` as a seat name warns for one release, then is refused.

## D. Config vocabulary (decided on afb85c6a, 2026-11-23)

| # | Term | Decision | Where it lands |
|---|------|----------|----------------|
| D2 | `answerers: director-or-human` | Keep the name. It means "the user or the director". The server's test changes from "served on the director profile" to "a human, or a caller without a seat token whose credential carries the answer capability". | Reshaping root (decisions surface) |
| D3 | `on_expiry: escalate` | Keep it. The glossary links it to escalation: expiry raises the severity, an overdue decision meets the escalation criteria, and the director hands it to the user. | Glossary only (done on PR #754) |
| D4 | "orchestration push via `advance` `transition`" in root `CLAUDE.md` (that text has since left `CLAUDE.md`; the session-layer rules are in [0001](decisions/0001-two-session-layers.md)) | It reads as a layer. | Reword it to "push dispatch". |
| D5 | `DispatchProfile.kt:21,30-31` KDoc | "orchestrator" means any dispatcher. | Under the new model that is correct: a dispatching session is an orchestrator. No change needed. Recorded so a reviewer does not re-flag it. |

## E. Incremental delivery

Method words (epic, story, charter, increment, open question) are schema vocabulary, not Task Orchestrator concepts (glossary PR for item 3db76afd). The rows below use neutral terms; an incremental-delivery pattern for the manage-schemas library is where the method words live.

| # | Where | What disagrees | Fix shape | Kind |
|---|-------|----------------|-----------|------|
| E1 | run-wave and `next` | "ready" means unblocked and claimable, which is not the same as having its queue notes filled. | Use "refined" for the queue-notes state, and keep "ready" where it is. Add a refined filter and `excludeTypes` to `next`. | server + prose |
| E2 | `deep-codebase-audit`, the slice-first layout | "slice" is taken. | No tool word is needed: a schema may call its items stories. Keep "slice" for the audit and the layout. | prose |
| E3 | The manage-schemas example `feature-implementation` | It uses an `auto` lifecycle with a full breakdown up front, which works against a tree that keeps changing. | An opt-in `incremental-delivery` pattern in the manage-schemas library, where epic, story and charter are its own types and notes. | schema example |
| E4 | `planning-standards/SKILL.md:46-51` | "Resolve every open choice before work starts" makes decide-first universal. | Classify each open choice instead: it blocks this item, it belongs to a later item, or it is a reversible assumption. | engineering skill |
| E5 | `agents/implementer.md:27-29` | Every raise blocks, and the text says "do not implement the alternative". | A bundled seat-default rule: proceed on a stated reversible assumption with a non-blocking raise, and block only when the choice is irreversible or changes the acceptance criteria. | bundled rule |
| E6 | `post-plan-workflow/SKILL.md:68,77` | Routing is all or nothing: a single unrefined leaf hand-dispatches the whole plan. | Route the refined subset and leave the rest in the backlog. | plugin |
| E7 | `TransitionTable.kt:96-103` | Review has no send-back trigger, and `reopen` works only from terminal. | A send-back path for acceptance. | server |

## K. Knowledge base (journey 8, 2026-11-24)

Keeping a knowledge base on the knowledge endpoint is a first-class journey. Evidence and line numbers: [evidence/journey-knowledge-base.md](evidence/journey-knowledge-base.md) (leaks KL1-KL29); requirements R35-R50 and the guard rails are on the Journey Config Fit page. Development stays the design centre; these rows keep its words from shutting the knowledge base out.

| # | Where | What disagrees | Fix shape | Kind |
|---|-------|----------------|-----------|------|
| K7 | `notes_write` `role`, note entry `role` | Every note names a phase, even on a lifecycle-free type. | Hold until a knowledge user needs it (R36); record the wording problem only. | server contract |

## Settled in this pass

- Certainty is judgement, not config. It lives in conversation; its outcomes are recorded as rulings, assumptions and acceptance grants.
- Acceptance becomes a gate in the server, opt-in per type, satisfied the same way by every surface; plan approval before the work is a conditional grant.
- Setup picks one pre-built, tested template from a reference library, domain first, and records which template and version it applied.
- Two domains: software development (primary) and keeping a knowledge base (first class, knowledge endpoint). Intake and operations is dropped.

- Orchestration mode and coordinator mode are one mode. An open run is an indicator.
- "Lead" and "run lead" were considered and dropped: both are the orchestrator.
- `decisions_read` has a single `list` select, with no `get`.
- The `orchestrator` seat stays as a reserved name. `director` is refused as a seat name and `coordinator` draws a warning. Superseded by [0016](decisions/0016-seat-capability-and-orchestrator-notes.md): `orchestrator` is a reserved note owner, and a seat named `orchestrator` or `coordinator` warns for one release, then is refused.
