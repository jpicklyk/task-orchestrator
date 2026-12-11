# 0021 Every format Task Orchestrator parses is protocol

**Status:** Accepted | **Date:** 2026-11-30 | **Source:** the agile journey walkthrough of 2026-11-30 ([agile-journey-walkthrough.md](../agile-journey-walkthrough.md)) and a review of the shipped defaults the same day (four read-only reviewers over the default seat skills, `decomposing-work`, `writing-documentation`, the default rules and the protocol rules, line references as of origin/main `d4321491c`)

**Amended 2026-12-02:** the body's remaining "default" wording (a replaced default, the `commit-message` default, shipped defaults, the default lists of the replace-everything test) now names bound skills and rules. Why: under [0024](0024-seats-are-explicit.md) there are no defaults to replace.

**Amended 2026-12-01 ([0024](0024-seats-are-explicit.md)):** "conduct defaults" are bundled conduct rules a binding names, since the plugin keeps no defaults by seat name; the style leaving the protocol rules goes to the bound rule `seat-conduct`. Why: every binding is declared. The decision itself is unchanged: a parsed format still lives only in a protocol rule or a mechanics skill, which no declared list can drop.

**Amended 2026-12-11 ([0024](0024-seats-are-explicit.md)):** a purpose grammar reaches a seat as text, on the first read of its item, rather than as a key to fetch. The decision is unchanged.

## Decision

A format that Task Orchestrator's own code parses, or that a judgement it schema-checks must read, is a **parsed format**. A parsed format lives only where no schema or declared list can drop it: in a protocol rule, or in a mechanics skill, which is plugin-owned and never a binding target. A mechanics skill holds the parsed formats it reads itself (the entry skills such as `shape` and `accept`, the knowledge mechanics such as capture and prune), and it is the only home where no seat or orchestrator exists to receive a protocol rule. Protocol rules are chosen three ways:

- **By capability:** from the seat's served facts, `enters` and `writes`, and for the orchestrator `protocol.orchestrator` ([0016](0016-seat-capability-and-orchestrator-notes.md), [0018](0018-content-placement.md)). `protocol.commit` belongs here.
- **By purpose (new):** each note `purpose` value that carries a grammar ([0015](0015-note-purpose.md)) has a **purpose grammar**, delivered to whichever seat or orchestrator owns a note of that purpose.
- **By role in the run:** a format an agent returns to the run helper (the planner's answer, the declarations extractor's output) is stated in that agent's definition or the run plan.

Parsed formats attach by presence: a type with no note of a purpose gets no purpose grammar, and that mechanism is off ([0015](0015-note-purpose.md)), so a light or knowledge template carries no grammar text.

A bound skill or rule never carries a parsed format, and a parsed format never carries taste. Engineering skills hold method, bound conduct rules hold style, note guidance holds the project's own shape on top of the parsed format, and each may point at a parsed format but never restates it.

**Timing stays with Task Orchestrator.** A step's skill says how; a `when:` trigger or a gate says when. On a gated type merge follows acceptance ([0008](0008-acceptance-is-a-server-gate.md)): a skill bound to a `run_steps` step or to the orchestrator binding never arms a merge on a trigger of its own.

### The parsed formats and their homes

| # | Parsed format | Read by | Lives only in today | Home |
|---|---|---|---|---|
| 1 | Commit form: the `Seat:` trailer, the `[short-id]` subject tag, commits by owned path | verify (`hasSeatLine`, `scripts/lib/run-verify.mjs`) | the `commit-discipline` default | `protocol.commit` (already planned in 0018) |
| 2 | Closure record: `Outcome:`, `Friction:`, `Deviations:`, with `none` meaning clean | retrospective triage (`hooks/retro-lib.mjs:347`) | the `closure-notes` default | the `closure-record` purpose grammar |
| 3 | Findings register: finding ids, two severities, the verdict | the review-outcome and dispositions judgements, schema-checked in `scripts/lib/run-step.mjs` (the `review-outcome` schema at :173, `DISPOSITION_RE` at :204) | `review-method` and the `reviewed` trait's guidance; finding ids are defined in no shipped text | the `findings-register` purpose grammar |
| 4 | Disposition lines `<id>: fixed \| follow-up \| accepted`, `N of N disposed`; the orchestrator's notes found by purpose, not key; decision evidence limits | the dispositions check (`DISPOSITION_RE`, `scripts/lib/run-step.mjs:204`), the run planner (`ORCHESTRATOR_OWNED_NOTES`, `scripts/run-planner-lib.mjs:640`) | the `orchestration-discipline` default, repeated in the three seat protocols | `protocol.orchestrator` and the `finding-dispositions` purpose grammar |
| 5 | Scenario ids mapped to tests or "not covered"; a blindness breach disclosed in one line | the run planner, verify, review | `test-authoring`; the test-author seat has no default rule | the `test-plan` purpose grammar; blindness itself through `reads_exclude` |
| 6 | The planner's `sweep` answer and the SEARCH SCOPE line | run scripts | the `planning-sweeps` default | planner mechanics |
| 7 | The extractor's `output.modules`, refused as `missingDeclaration` (`scripts/run-exec-lib.mjs`) | the dispatcher | `.taskorchestrator/rules/declarations-extractor.md`, which ships nowhere | extractor mechanics plus a shipped generic rule |

Red proof is not a parsed format: the orchestrator runs it from the project's policy (the `red-proofs` rule, the run profile's `redProof` budget), which stays the project's (M29 in [target-architecture.md](../target-architecture.md)). The `oracle-degraded` marker and the surface labels are read by people and judgements, not scripts, and stay method in `test-authoring`.

### Taste that leaves the protocol rules

The three seat protocol rules carry style no project can remove: the one-to-two-line final report, "never start a background command", and this repository's seat names as examples. These move to the bundled conduct rule `seat-conduct` (report brevity, seat hygiene), which a seat's list names, and the protocol rules keep only tool steps, token use and the decision-evidence shape.

## Context

0018 defines a protocol rule as "a rule the tool's own machinery breaks without" and already moves the commit form there. It left note grammars in note guidance, and the review found the same grammars inside engineering skills and conduct defaults. All three are replaceable: a project that declares its own seat `skills:` or `rules:` list, rewrites a note's guidance, or overrides a trait (which is replaced whole, [config-layering.md](../config-layering.md)) drops the grammar silently, and the run breaks at the next parse. Seven formats are exposed this way, and two have no shipped home at all: finding ids, and the extractor rule.

The defaults' method is otherwise clean: `planning-standards`, `designing-modules` and the method in `review-method` carry no Task Orchestrator mechanics, and `implementation-standards` and `writing-documentation` very little. The defect is placement, not content.

## Alternatives rejected

- **Keep grammars in note guidance, as 0018 has it.** Guidance belongs to the project and is replaced whole with its trait, so the parser's input is in the hands of whoever last edited the config.
- **Keep grammars in engineering skills.** A replaceable default; 0018 already says an engineering skill never holds tool mechanics.
- **Check every note body with a hook.** No observed miss asks for it; the schema checks on the review-outcome and dispositions answers already refuse a malformed reading.
- **Fixed note keys.** Rejected in 0015; the purpose already finds the note.

## Consequences

- New purpose grammars for `closure-record`, `findings-register`, `finding-dispositions` and `test-plan`; other purpose values gain one only when code parses their notes. They are served as rules (C9 in [target-architecture.md](../target-architecture.md)) and chosen from the served schema's note owners (S64) and purposes (S05). Seam S75 in [seams.md](../seams.md).
- `commit-discipline` splits into `protocol.commit` and the bound rule `commit-message`, as 0018 already says.
- Plugin mechanics text that restates a grammar points at the purpose grammar instead: `skills/run-wave/references/methods/dispositions.md`, `review-outcome.md`, and the project's `implement` skill.
- The shipped skills and bound rules lose their parsed-format text: the verdict grammar from `review-method`, the closure lines from `closure-notes`, scenario ids and breach disclosure from `test-authoring`, note keys and evidence limits from `orchestration-discipline`, the envelope from `planning-sweeps`. A generic `declarations-extractor` rule ships, and this repository's Kotlin addendum stays in `.taskorchestrator/`.
- The server-config `reviewed` trait's guidance drops "number every finding once (B1.., O1..)" and the verdict lines, keeping the project's shape (acceptance-criterion lines, build state, size).
- A **replace-everything test** keeps the layer honest: the run planner and verify run with every seat's skill and rule list declared empty and every note's guidance blank, and the run still works.
- "Purpose grammar" has a glossary entry ahead of its code ([GLOSSARY.md](../../GLOSSARY.md)); "parsed format" is a plain phrase and needs none, which keeps "contract" for the tool contract alone.
- Amends: [0018](0018-content-placement.md) "Note guidance says what a note must record and in what shape" (guidance keeps the project's shape; the grammar Task Orchestrator parses moves to the purpose grammar) and "A project may replace a protocol rule's text" (not for a parsed format, answer 4); [0015](0015-note-purpose.md), whose purpose values gain a grammar where code parses the note; [0012](0012-acceptance-gate-note-form.md), whose claims gain the "no review phase" form (answer 5).

## Open questions, settled 2026-11-30 (owner answers)

1. **One findings register per item.** A second review seat's finding ids carry its lane as a prefix (for example `docs.O1`), so the dispositions and the acceptance count read one note.
2. **One overall verdict line:** `Verdict: Pass | Pass with observations | Fail`. Per-axis lines stay method. The example schemas and the tests that pin `Spec: Pass` change with it.
3. **A purpose grammar is a served rule keyed by its purpose** (for example `grammar.findings-register`), added to a dispatch like a protocol rule, for the notes the served schema says the agent owns (S64).
4. **Grammar text is not replaceable.** A project adds its own shape in note guidance. This amends 0018 for parsed formats only; other protocol rules keep their replaceable text.
5. **No review phase.** On a gated type with no review phase the acceptance claims carry "no review phase" in place of a count of disposed findings, and the conditional grant's "review passed, findings disposed" hold trivially. This amends the claims of [0012](0012-acceptance-gate-note-form.md) (S58).
6. **No hook checks the findings register.** The schema check on the review-outcome answer stays the guard until a miss is observed.

## Journeys walked

The light-touch and knowledge-base journeys were walked against this layer on 2026-11-30 ([agile-journey-walkthrough.md](../agile-journey-walkthrough.md) records the agile one). Neither breaks. Light touch builds inline or with one implementer outside a run, where nothing parses a commit, and its types carry no review or closure note, so their mechanisms are off; its one gap is settled by answer 5. The knowledge base has no seats, runs or phases, and its profile serves no `config`, so a protocol rule has no recipient there: the maturity rule's tag shape (S69) is a parsed format its knowledge mechanics hold, which is why a mechanics skill is a parsed format home. Neither journey gains a phase, gate, seat, decision class or detector.
