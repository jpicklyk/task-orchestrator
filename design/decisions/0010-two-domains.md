# 0010 Two domains: software development and keeping a knowledge base

**Status:** Accepted | **Date:** 2026-11-24 | **Source:** [user-journey-map.html](../user-journey-map.html) journey 8; evidence/journey-knowledge-base.md (removed; in git history)

## Decision

Task Orchestrator supports two domains. Software development is primary and remains the design centre. Keeping a knowledge base (capture, link, find, revisit and synthesise notes and documents, with no phases, sign-off or builds) is first class, served by the knowledge tool profile (`/mcp/knowledge`). Intake and operations is not a supported domain.

## Context

The hooks, seat defaults, sizing tiers and setup were all written for software. A guard pass over other domains showed the knowledge base is real usage with its own endpoint, while intake and operations is not used with this tool. The knowledge pass found 29 places where the development design leaks into a knowledge session; setup fails outright on a knowledge connection.

## Alternatives rejected

- **Development only.** Would keep breaking the knowledge endpoint's real users.
- **Treat other domains as guard journeys only.** Right for unused domains; not enough for one with real users and its own endpoint.
- **Support intake and operations.** Not used; designing for it adds cost with no user.

## Consequences

- The development design must keep the guard rails below.
- Knowledge entries are lifecycle-free items, the only coherent base on an endpoint with no `advance`.
- No new phase, gate, seat, decision class or detector is added to serve the knowledge base.

## Guard rails

Each was traced to a leak found on the knowledge endpoint.

1. A knowledge session gets no sizing tiers, model table, dispatch rules, run-wave routing or "materialize before implement" from any hook.
2. Plan mode in a knowledge session never orders materialisation or implementation.
3. A hook names only what the session's profile serves, or stays silent.
4. Setup checks which profile it is connected to before reading a missing call as an old server.
5. Setup registers no director entry for a user who asked only for a knowledge base.
6. A root whose declared types are all `lifecycle: none` gets no bundled build rules, and process rules never appear as knowledge hits.
7. No lifecycle-free item is ever listed or counted as queue, backlog, next or stalled work.
8. No skill picks a blocking edge by default when either end is lifecycle-free.
9. Capture, the board and dependency help offer no bug, feature, tech-debt, blocker or backlog framing on a root whose types are all lifecycle-free.
10. The knowledge journey runs end to end on the knowledge endpoint alone, with config delivered over REST.
11. Nothing deletes an entry or a page without the user's explicit yes; pruning prefers archive or a tag.
12. No new phase, gate, seat, decision class or detector is added to serve this journey.
13. Knowledge terms in the glossary stay method-neutral and borrow no build words.
14. The knowledge endpoint keeps serving no advance and no runs. A client that needs its own types gets a read of declared types, not the config tool.
