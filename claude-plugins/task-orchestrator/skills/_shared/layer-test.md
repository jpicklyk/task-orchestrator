# Which layer a process change belongs to

A process change goes to exactly one layer, and each layer has one owner file. Try the layers in this order and stop at the first whose question is answered yes; the owner is the file to read before editing.

## 1. Schema

Question: does it change which types, phases, notes or seats exist, their order, what a note records (its fields, labels and form, which is its `guidance`), or what is bound to which seat or note? An instruction on how the seat does its work is layer 2 (a must-do), 3 (a command) or 4 (a method), even when it is written next to a note.
Goes in: `.taskorchestrator/config.yaml`, through this skill's CREATE or EDIT.
Owner: [config-format.md](../manage-schemas/references/config-format.md) "YAML Structure", "Seats (Trait & Schema Dimension)", "`guidance` vs `skill` - when to use which".

## 2. Project rule

Question: is it a short must-do on how a seat, or the orchestrator, conducts itself for every item that uses it?
Goes in: `.taskorchestrator/rules/<key>.md`, listed on the seat's `rules`, or in the `orchestrator:` block of the config root or of a trait.
A rule is bound to a seat's notes by the note's `skill` set to the rule key, or by the seat's `rules`; a note has no other rule field.
Owner: [config-format.md](../manage-schemas/references/config-format.md) "Rule text", "Orchestrator Binding (`orchestrator:`)".

## 3. Client file

Question: is it a local path, a toolchain command or a client choice the server never needs, such as the verify commands of a run?
Goes in: `.taskorchestrator/run-profile.json`, read from the checkout.
Owner: [snapshot.md](../run-wave/references/snapshot.md) "`validateSnapshot` errors this shape introduces".
A model or effort is not a `run-profile.json` field: the profile never supplies one and ignores a `defaultModels` key. A seat's dispatch is its own entry's `agent`, `model` and `effort`, layer 1; a trait's `dispatch.<phase>` or `dispatch.<phase>.seats.<seat>` overrides them for the items that carry it, the seat form winning over the phase form, and no class is chosen by a seat's name or phase. The model and effort of work that is not a seat (orchestrators, research, retrospectives, audits) are classes of the plugin's `dispatch-policy.json`, which the project dispatch overlay `.taskorchestrator/dispatch-policy.json` (a client file, layer 3) replaces per class: [config-format.md](../manage-schemas/references/config-format.md#dispatch-overlay). Owner: [config-format.md](../manage-schemas/references/config-format.md) "Seat dispatch", "Per-seat dispatch overrides (`dispatch.<phase>.seats.<seat>`)" and [model-effort/SKILL.md](../model-effort/SKILL.md) "Changing the policy".

## 4. Bound skill

Question: is it how to do a seat's work well (method, criteria) in this project?
Goes in: a skill the project owns, named on the seat's `skills` or on a note's `skill`.
Owner: [config-format.md](../manage-schemas/references/config-format.md) "Seat-entry fields (`seats[]`, schema-level or trait-level)" (the `skills` row), "`skill` - exact-name rule".

## 5. Seat binding

Question: is it a recommended skill or rule (one the plugin ships for a seat to take up) that this project keeps, drops or extends for one seat?
Goes in: that seat's `skills` or `rules`, a plain list that is the seat's whole binding: a seat that declares none is bound to nothing. Never an edit of the plugin's tables.
Owner: [config-format.md](../manage-schemas/references/config-format.md) "Seat-entry fields (`seats[]`, schema-level or trait-level)" (the `rules` and `skills` rows); [example-schemas.md](../manage-schemas/references/example-schemas.md) "Seats: the recommended lists"; [audit-workflow.md](../manage-schemas/references/audit-workflow.md) "Stage 2 - Pointer (skill names)" shows where each binding comes from.

## 6. Protocol rule

Question: does the tool's own machinery break without it?
Not a project's to add or remove: no schema or declared list removes one. A project may replace its text by serving its own copy under the same key, and that copy then stops receiving plugin updates. Conduct to add goes to layer 2.
Owner: [config-format.md](../manage-schemas/references/config-format.md) "Seat-entry fields (`seats[]`, schema-level or trait-level)" (the `rules` row); [audit-workflow.md](../manage-schemas/references/audit-workflow.md) "Stage 2 - Pointer (skill names)" flags a project copy of a protocol rule.

## 7. Plugin mechanics

Question: is it how Task Orchestrator itself works: tools, phases, gates, runs, hooks, scripts, mechanics skills?
Not configurable from a project; a change here is a plugin change. Engineering skills are not here: they are layers 4 and 5.
Owner: [README.md](../../hooks/README.md) "Plugin hooks".

