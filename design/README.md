# Design

Design and architecture documents for Task Orchestrator: how users work with it, which entry points they use, and what the server, plugin and config must support for that. Terms follow [GLOSSARY.md](../GLOSSARY.md).

These documents record design intent and the evidence behind it, and [decisions/](decisions/README.md) records why each settled choice was made. They are not implementation plans: a plan for one change stays in the gitignored `plans/` folder and is discarded once its work lands. When code and a document here disagree, the code is current and the document needs an update or a note that it is superseded.

## Documents

| Document | What it holds | Published view |
|---|---|---|
| [user-journey-map.html](user-journey-map.html) | The user journeys: the moments (the IDEAS loop: Intend, Decide, Evaluate, Adapt, with Ship added by [0026](decisions/0026-ship-is-a-composable-stage.md); plus Look, Learn and Setup), the dials, seven software-development journeys and the knowledge-base journey, with gaps by moment | [Strategic Journey Map](https://claude.ai/artifact/XZH4m8WqMH2TyvB3oMMW5V) |
| [entry-skills.html](entry-skills.html) | The user-facing entry skills, the interfaces each needs, decided calls, diagrams and the shared gaps | [Entry Skills Design](https://claude.ai/artifact/FCjDsifoWdKQNcYWy1f8xS) |
| [architecture-breakdown.md](architecture-breakdown.md) | The work packages that carry the settled design, their layers, dependencies and order, and the decisions they still need | - |
| [target-architecture.md](target-architecture.md) | The one picture every change is judged against: zones, host channels, actors and the responsibility matrix | - |
| [seams.md](seams.md) | The seam catalogue: each seam's contract, writer, reader, default, enforcement and status, kept current as seams land | - |
| [seat-model.md](seat-model.md) | What a seat is, seat capability and protocol choice, orchestrator notes and the orchestrator binding, test-first and fix seats | - |
| [config-layering.md](config-layering.md) | Server config and project config, traits, the plugin tables, the client file seams and the delivery paths | - |
| [run-execution.md](run-execution.md) | A run from front door to retrospective: plan, stages, verify, review hand-off, post-run, hold, rule outputs and label classes | - |
| [enforcement-map.md](enforcement-map.md) | Every check and where it sits (server gates, hooks, scripts, prose to cut), including known bypasses and the seat-less run scope | - |
| [agile-journey-walkthrough.md](agile-journey-walkthrough.md) | One feature taken through the incremental-delivery journey against the target design: the four steps by lane, from Intend to Ship, the rulings, specifications and decision records, and the template's schema as the journey needs it | [IDEA Loop Whiteboard](https://claude.ai/artifact/NtLVCWfUQz4ghLHvWqALQA) |
| [decisions/](decisions/README.md) | Decision records: one dated record per architectural decision, edited in place until a release ships it and superseded by a later record after that | - |

Open an HTML file directly in a browser, or use the published view. The published views are private to their owner.

## Settled for the architecting phase

Each settled choice has a decision record; the [index](decisions/README.md) lists them all. The ones this design phase rests on most:

- [0006](decisions/0006-method-words-are-schema-vocabulary.md) Method words are schema vocabulary, not tool concepts.
- [0007](decisions/0007-certainty-is-judgement.md) The certainty dial is judgement held in conversation.
- [0008](decisions/0008-acceptance-is-a-server-gate.md) Acceptance becomes a server gate; plan approval is a conditional grant.
- [0009](decisions/0009-setup-applies-tested-templates.md) Setup applies one pre-built, tested template.
- [0010](decisions/0010-two-domains.md) Two domains: software development and keeping a knowledge base.
- [0004](decisions/0004-next-means-startable.md) `next` returns an item a build seat can start now; further changes are held.

- [0012](decisions/0012-acceptance-gate-note-form.md) The acceptance gate is a note satisfied by an answered decision.
- [0015](decisions/0015-note-purpose.md), [0016](decisions/0016-seat-capability-and-orchestrator-notes.md), [0017](decisions/0017-orchestrator-binding.md), [0018](decisions/0018-content-placement.md) From the 2026-11-26 boundary analysis: note purpose; seat capability and orchestrator notes; the orchestrator binding; content placement and the two rule classes.
- [0019](decisions/0019-learn-reads-upstream-sources.md) Learn reads Task Orchestrator's documents from GitHub at the installed version, plus the user's served schema and config; nothing is bundled.
- [0020](decisions/0020-one-owner-per-orchestration-concern.md), [0021](decisions/0021-parsed-formats.md) One owner per orchestration concern; parsed formats and purpose grammars.
- [0023](decisions/0023-test-ownership-follows-the-trait.md), [0024](decisions/0024-seats-are-explicit.md) From the 2026-12-01 schema tradeoff analysis (removed; in git history): test ownership follows the `needs-test-author` trait; seats are explicit, with bindings and dispatch declared on the seat and no defaults by seat name (0022's add form withdrawn). [0025](decisions/0025-feature-review-and-self-reviewed-stories.md): one independent review per feature; stories self-reviewed by their implementer. All three are implemented (#860-#875).

The [architecture breakdown](architecture-breakdown.md) turns these into work packages.
