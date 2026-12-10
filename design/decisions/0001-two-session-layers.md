# 0001 Two session layers: the orchestrator drives, the director decides

**Status:** Accepted | **Date:** 2026-11-23, amended 2026-11-26 and 2026-12-09 (twice) | **Source:** glossary PRs #754 and #757; [GLOSSARY.md](../../GLOSSARY.md) "Session layers"; the former root `CLAUDE.md` section "Session Layers", whose rules this record and [0002](0002-director-on-orchestrator-tools.md) now hold

**Amended 2026-11-26:** the rules across the layers, which root `CLAUDE.md` "Session Layers" held, moved here when that file was cut to what every session needs; the altitude rule is in [0002](0002-director-on-orchestrator-tools.md). The run token is named as the run's identity, never as a seat. Why: these rules are decisions with reasons, and an instruction file gives them no record and no supersede path ([0018](0018-content-placement.md)).

**Amended 2026-12-09:** the run token's `coordinatorToken` wire alias is gone for 5.0 (item a5b315fd), and its stored seat value is `orchestrator` (item 18adfa9e, migration V42), so the consequence on the old term names only the `coordinator_seen_at` column. Why: [0005](0005-renames-with-deprecated-aliases.md) scheduled that removal, and this record had not shipped in a release.

**Amended 2026-12-09 (unattended answers):** the orchestrator in the user's own session may answer an ordinary decision when the user has told it to go on without them and no director is answering for them (item fa793418). Why: on 2026-12-07 an orchestrating session answered four decisions that had waited about eight hours for the user, and the record showed them as plain director answers; the owner chose to allow the practice and have each answer say what it is, over leaving runs stalled or the record misleading. A background orchestrator still never answers.

## Decision

Above the seats there are exactly two session layers. The orchestrator drives work (plans, sizes, dispatches seats, advances, resumes, carries decisions up) and answers a decision only under the unattended exception below. The director decides on the user's behalf within each decision class's authority and never drives. "Coordinator" is retired as a concept: an orchestrator scoped to one run is still an orchestrator.

### Rules across the layers

A change to director, orchestrator or run-wave behaviour is judged against these.

- **Content flows down, pointers flow up.** A layer hands the one above ids, counts and short reasons, never note bodies, diffs or transcripts. Notes are the report.
- **Server records are the state; messages are wake-ups.** Every layer restarts from server state (runs, seats, decisions, notes) plus its run files; nothing needed to resume lives only in a conversation. That is why a run's orchestrator may be a disposable background agent: it resumes from the run view and its run files.
- **Driving and deciding stay apart.** A seat or the orchestrator raises a decision; the user or the director answers it, as the decision class allows. An orchestrator another session or a director started never answers one. In orchestration mode the orchestrator records the user's own words as the rationale; when the user has told the session to go on without them and no director is answering for them, it may answer a decision whose class has autonomy `answer`, is not human-only, is not routed to the director or the user, and meets none of the director's other escalation criteria, recorded as `decidedBy` `orchestrator`, with a one-line report of each answer to the user. The conditions are rule `protocol.orchestrator` rule 2 (`claude-plugins/task-orchestrator/bundled-rules/protocol.orchestrator.md`). The server records the value (item 317646b3, migration V44) and refuses it for a routed decision or a class whose autonomy is `ask`; the other conditions are the rule's. The `decision-guard` hook denies a subagent's `decisions_write` `answer`, `ack`, `delegate` and `escalate` and its `runs_write` `pause`, `resume` and `reissue` (`claude-plugins/task-orchestrator/hooks/decision-guard.mjs`). An answer never resumes the item: the orchestrator does, inside a run or outside one.
- **Identity is declared.** The director is a call with no seat token. A run's orchestrator holds the run token (`RunPermissions`). The director path is not a security boundary, so decision authority belongs in a credential's capabilities and scope ([0002](0002-director-on-orchestrator-tools.md), [0003](0003-role-neutral-decisions-surface.md)).
- **Cost is measured, not self-reported.** Model and effort come from `claude-plugins/task-orchestrator/dispatch-policy.json` per class of work, and every Task Orchestrator dispatch names both. Token cost is read from Claude Code transcripts after a run into `delegation-metadata`; the session retrospective reports the share of the session's token volume, by meter and model, that notes record. The tool holds no prices.

## Context

The original design had three tiers (director, run coordinator, seats), and "orchestrator" meant the whole plugin side. In practice the user's own session and a background agent handed a run did the same job, so "coordinator" and "orchestrator" named one thing twice and confused every discussion of the layers. The director exists for four reasons: a lean long-lived context, one decision inbox across runs, staying free while work runs, and more parallelism than one session can hold.

## Alternatives rejected

- **Keep three named layers.** The coordinator and the orchestrator did the same work; a third name only added confusion.
- **"Lead" and "run lead".** Considered and dropped: both describe the orchestrator.
- **Let every orchestrator answer routine decisions.** A background orchestrator would be ruling on its own run with nobody placed to see it, so driving and deciding stay apart there. The unattended exception is narrower: the user's own session, on the user's instruction, with each answer recorded as the orchestrator's and reported.

## Consequences

- Session modes are orchestration mode (the default: the user's session is the orchestrator and the user decides) and director mode. An open run is an indicator, not a mode.
- The run token carries the old term only in the `coordinator_seen_at` column; its stored seat value is `orchestrator`, the constant `RunSeat.ORCHESTRATOR` (`current/src/main/kotlin/io/github/jpicklyk/mcptask/current/model/run/RunSeat.kt`); see [0005](0005-renames-with-deprecated-aliases.md).
- A seat may not be named `director`; `orchestrator` is a reserved seat name. Superseded in part by [0016](0016-seat-capability-and-orchestrator-notes.md): `orchestrator` is a reserved note owner, never a seat, and a seat of that name warns for one release, then is refused.

## Reopen when

A third kind of session work appears that neither drives nor decides.
