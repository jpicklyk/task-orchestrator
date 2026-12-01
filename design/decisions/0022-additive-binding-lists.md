# 0022 A binding list may add to the defaults instead of replacing them

**Status:** Withdrawn by [0024](0024-seats-are-explicit.md) | **Date:** 2026-11-30, withdrawn 2026-12-01 | **Source:** the seams review in the agile journey walkthrough of 2026-11-30 ([agile-journey-walkthrough.md](../agile-journey-walkthrough.md), "Seams open to you")

**Withdrawn 2026-12-01, before any release shipped it:** the plugin keeps no defaults by seat name, so there is nothing for a list to add to; every list states the whole binding ([0024](0024-seats-are-explicit.md)). Why: the add form made extending hidden defaults cheap but left them hidden, and mixing it with the plain list dropped defaults silently (the planner seats of this repository's config). The two settled answers below carry over unchanged: there is no `remove:` form, and a note's `skill:` stays a single value. The record is kept for its reasoning.

## Decision

A seat's `skills:` and `rules:` lists, and the orchestrator binding's root lists, accept an additive form beside today's list form: `skills: { add: [repo-architecture] }` keeps the defaults for that seat and adds the named entries. The plain list keeps its meaning, replacing the defaults whole, so a project can still swap a default out. Protocol rules are untouched by either form ([0018](0018-content-placement.md)).

## Context

Every binding list replaces the defaults whole today: a declared `skills` list replaces the seat-defaults table (S12, "replaces, never merges"), a declared `rules` list replaces the seat's default rules (S11), and the orchestrator binding's root list replaces the plugin's orchestrator defaults (S13). Replacing is the right default for swapping a shipped default out, but extending is the commoner need: a team's coding standards, or a repository's architecture rules, sit beside `implementation-standards` and `review-method` rather than instead of them. To add one skill a project restates the defaults, and forgetting one drops the shipped method with no warning. This repository's own config already does it: its implementer seat lists `implementation-standards` only so that `repo-architecture` can be added.

## Alternatives rejected

- **Keep replace and warn when a declared list drops a shipped default.** Cheaper, but it turns every extension into a warning to read and a list to maintain.
- **Merge every declared list into the defaults.** Removes the only way to swap a default out.
- **Additive traits.** A trait is replaced whole on purpose, so a project replaces a mechanism trait by name and never merges into it ([config-layering.md](../config-layering.md)); this record covers binding lists only.

## Consequences

- The config parser accepts the object form on seat `skills:` and `rules:` and on the orchestrator binding's root lists, and serves the resolved list; `config-reference.md` and the manage-schemas `config-format.md` document both forms. Seam S71 in [seams.md](../seams.md).
- Amends: 0018 "A declared list always replaces the table's defaults", and the contracts of S11, S12 and S13.
- A trait's orchestrator binding already adds to the defaults for an item that carries it ([0017](0017-orchestrator-binding.md)); the root list gains the same choice.

## Open questions, settled 2026-11-30 (owner answers)

1. **No `remove:` form.** To drop a default, a project declares the plain list, which replaces the defaults whole. The object form carries `add` only, and grows only on evidence.
2. **A note's `skill:` stays a single value.** "Several skills on one note" stays held (S72) until a project needs two skills bound to one note; a second skill is run by hand meanwhile.
