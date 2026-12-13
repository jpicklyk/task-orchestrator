# Workflow Pattern Library — Schema Advisor Reference

Pattern library backing the CREATE workflow's advisor path (`create-workflow.md` Step 2A).

**Two-stage read — this matters for context cost.** This file carries everything needed to
*classify* a workflow: the interview dimensions, a capsule index of all ten profiles, selection
tables, the trait library, and anti-pattern warnings. The full profiles (YAML + rationale to
present) live one-per-file in `references/profiles/`. Classify against the capsule index first,
then read ONLY the matched profile file — two when the classification is ambiguous or the
workflow is a hybrid. Never read the whole profiles directory: the capsule index exists
precisely so candidates can be compared without opening files.

**Contents:**
1. [Classification — dimensions and profile index](#1-classification)
2. [Selection tables](#2-selection-tables)
3. [Cross-domain trait library](#3-cross-domain-trait-library)
4. [Anti-pattern warnings](#4-anti-pattern-warnings)

---

## 1. Classification

Classify from what the user has already said before asking anything — most conversations contain
the answers. Ask only for genuine gaps, batched into one `AskUserQuestion` round (the four
dimensions below fit its 4-question limit). Do not interrogate dimension by dimension.

| Dimension | What to determine | Why it matters |
|---|---|---|
| **Work shape** | What flows through: features/bugs, loop tasks, research questions, content pieces, tickets, pipeline runs, incidents, documents, generic tasks | Picks the primary profile |
| **Sign-off** | Does anything require human or second-agent approval before an item closes? Who reviews, and what evidence do they need? | Decides whether a `review` phase exists and what its gate note carries |
| **Executors** | One orchestrated agent, or multiple independent workers pulling from a pool? Crash-recovery needed? | Pull-based fleet → claim-mode conventions (TTL leases); single driver → orchestration mode |
| **Contention & recurrence** | Shared resources only one worker may touch at a time? Standing queues? Work that reopens? | Resource traits (`exclusive`/`advisory`); lifecycle (`permanent`); a closed item that needs new work reopened onto it uses the explicit `reopen` trigger, not a lifecycle mode |

### Profile index

| Profile file (`profiles/`) | Recommend when the user says things like | Config shape (capsule) |
|---|---|---|
| `autonomous-loop.md` | "overnight runs", "agent loop", "queue drain", "autonomous coding", "Ralph" | Leaf `loop-task`: queue completion-oracle gate (machine-checkable done signal + iteration bound), work iteration-evidence; NO review phase (PR is the human gate); claim mode if loops run concurrently |
| `spec-driven-team.md` | "spec first", "PRD", "plan before code", "team of devs + agents", "epics" | `sdd-epic` (manual lifecycle, dual queue gates spec+plan, work integration-notes, review spec-alignment audit) + `sdd-task` children (task-definition, implementation-evidence) |
| `research-pipeline.md` | "research", "deep dive", "report with sources", "parallel investigation" | `research-mission` (manual; plan gate, synthesis, review citation-audit by a separate agent) + `research-thread` children (brief gates dispatch; findings note IS the report, maxLength-bounded) |
| `content-production.md` | "blog", "articles", "editorial", "publish", "SEO", "content calendar" | `content-piece` (auto lifecycle; explicit `reopen` before adding a refresh child; brief approval gate → work fact-check → review editorial-signoff) + `revision-task` children; per-item `needs-legal-review` trait for regulated claims |
| `support-triage.md` | "tickets", "triage", "worker pool", "escalate to a human", "support" | `support-ticket` (triage queue gate w/ confidence routing, work resolution) + permanent `intake` container; per-item `needs-escalation` trait adds review escalation-packet; claim-mode dispatch convention |
| `data-pipeline-ops.md` | "ETL", "data pipeline", "warehouse", "one run at a time", "data quality" | `pipeline-run` leaf with exclusive resource lease trait (+ advisory credential), work quality-scorecard; `data-product` permanent container; `needs-anomaly-review` trait on threshold breach |
| `incident-response.md` | "incidents", "on-call", "runbook", "postmortem", "SRE" | `incident` (severity-triage gate, containment-log, review postmortem — can't close without it) + permanent `incidents` container; `needs-prod-access` trait with advisory credential audit |
| `document-review.md` | "contracts", "documents to review", "redline", "sign-off", "compliance", "audit trail" | `contract-review`: intake gate → work deviation-analysis (flags, not raw text) → review human sign-off; approval by a `human-only` decision class, or a verified credential (`API_AUTH_MODE=jwks` on the server) for attributable authorship |
| `schema-free.md` | "just track tasks", "kanban", "no gates", "simple statuses" | Empty schema per project type — status/dependency/hierarchy tracking only |
| `multi-project.md` | "multiple projects", "shared server", "different teams, one database" | Layering strategy, not one YAML: minimal global floor (process schemas + resource registry) + per-root config per team; mixed dispatch models coexist |

Hybrids are normal: pick the closest primary profile, read its file, and pull traits from §3 or
a second profile's file to cover the rest. Say which parts came from where — the user should
understand the recommendation well enough to maintain it.

---

## 2. Selection Tables

Use these when explaining a recommendation or resolving a customization question.

**Lifecycle mode** (per schema type):

| The user wants | `lifecycle` |
|---|---|
| Tree closes itself when children finish | `auto` (default) |
| A human/lead decides when it closes | `manual` |
| Standing container that never closes (intake queues, category containers) | `permanent` |
| Closed parent needs new work reopened onto it (refresh cycles, recurring runs) | `auto` + an explicit `reopen` trigger before adding the new child (there is no lifecycle mode that reopens automatically) |

**Dispatch model** (usage convention — not a config key; mention it in the recommendation):

| Situation | Model |
|---|---|
| One orchestrator drives items through phases | Orchestration (`advance` transition) |
| Independent workers pull from a shared pool; crash-safety needed | Claim (`advance` claim + TTL lease) |
| Worker fleet needing verified identity on writes | Either + `API_AUTH_MODE=jwks` (a server env setting, not config) |

**Gate strength** (per note or seat):

| Intent | Mechanism |
|---|---|
| Must exist before the phase transition | `required: true` |
| Useful reminder, never blocks | `required: false` |
| Must follow a reusable methodology | `required: true` + `skill` |
| Must cover project specifics | `required: true` + `guidance` |
| Body must stay distilled | `maxLength` (+ top-level `note_limits.mode: reject` to enforce hard) |
| A seat must work by a reusable methodology (per seat, not per note) | seat entry `skills` (the seat's whole list, read only when the server lists the `seatSkills` feature; absent or `[]` = none) |

A note's `skill` and a seat's `skills` may each name a project skill, a plugin skill, or a Claude Code built-in. For sensitive
domains, prefer an official built-in when one covers the need (e.g., `security-review` for
security assessment of pending changes) over authoring a custom methodology.

---

## 3. Cross-Domain Trait Library

Offer these during customization when a need surfaces that the chosen profile doesn't cover.
How traits merge with a schema and with each other:
[config-format.md](config-format.md#trait-merge-semantics), and for trait resources [its resource merge rules](config-format.md#merge-semantics---read-this-before-combining-traits).

```yaml
traits:
  human-approval:               # generic maker-checker gate
    notes:
      - key: approval-decision
        role: review
        required: true
        description: "Human approver's decision with rationale — approve / reject / conditions."
  needs-fact-check:
    notes:
      - key: fact-check
        role: work
        required: true
        description: "Every factual claim sourced, softened, or cut."
  needs-security-review:
    notes:
      - key: security-assessment
        role: review
        required: true
        description: "Input validation, injection risk, access control, data handling."
        skill: "security-review"    # Claude Code built-in — official review of the pending diff
        skill_mode: method-on-diff  # the skill is a method applied to the owned diff, not invoked on the whole tree
  needs-perf-review:            # non-gating reminder for changes touching hot paths
    notes:
      - key: performance-baseline
        role: queue
        required: false
        description: "Hot paths affected, expected impact, and how acceptable performance will be verified."
  needs-rollback-plan:
    notes:
      - key: rollback-plan
        role: queue
        required: true
        description: "How to undo this change if it fails after release."
  session-tracked:              # feeds /session-retrospective; recommend for agent-run projects
    notes:
      - key: session-tracking
        purpose: closure-record
        role: work
        required: true
        description: "What happened — outcome, deviations, friction; feeds retrospectives."
        maxLength: 2000
  delegated:                    # pairs with session-tracked — the second /session-retrospective feed
    notes:
      - key: delegation-metadata
        purpose: dispatch-provenance
        role: work
        required: false
        seat: orchestrator
        description: "Model, isolation, rationale, outcome per dispatch — orchestrator-filled after the subagent returns."
  # Both traits below declare resources: every resource key must be in the server resources: registry.
  needs-staging-slot:           # exclusive lease — leaf task types only
    resources:
      - key: staging-env
        mode: exclusive
  records-deploy-credential:    # audit-only credential trail
    resources:
      - key: deploy-credential
        mode: advisory
```

---

## 4. Anti-Pattern Warnings

Raise these during customization when the user steers toward one — with the reason, not just
the rule:

1. **Over-gating.** More than 2-3 required notes per phase produces approval fatigue and
   workarounds; reviewers drown and agents pad. Prefer `required: false` reminders; add the
   review phase only for genuine sign-off.
2. **Exclusive resources on containers.** A container sits in WORK for its children's whole
   duration — it would hold the lease the entire time, starving every leaf that actually needs
   it. Exclusive resources go on leaf task types only.
3. **Letting the worker define "done."** Completion criteria belong in a queue note written
   before work starts — agents quietly redefining done is a top documented failure of
   autonomous execution.
4. **Self-review.** The same agent filling work evidence and review disposition defeats the
   gate. The server enforces note existence, not authorship — keep the separation in dispatch
   discipline, and say so honestly when recommending review gates.
5. **Notes as dumping grounds.** Distilled prose in bodies; verbatim artifacts (logs, diffs)
   via `bodyFromFile`; `maxLength` as the backstop.
6. **Generic resource keys.** `db` on a shared server falsely serializes unrelated projects —
   scope keys (`team-a/staging-db`).
7. **Renaming note keys after use.** Orphans existing notes; keys are stable identifiers.
