# trait-selection

Choose the item's traits before any dispatch. A trait pins the seats' dispatch profile, the notes the
gate asks for and the review lanes, so a missing trait is a missing gate, not a missing label. Read the
resolved profile and pass its model and effort on every dispatch (`items_read` `context` or `schema`,
`dispatchBySeat`); the trait decides the model, never the dispatching session.

A `traits` update replaces the list and re-pins the item: send every trait the item carries
(`items_write` `update`, or `traits` at item creation).

Each trait's applicability is its `appliesWhen` in `config` `effective`. What config cannot say:

- `delegated` is never applied on Direct tier.
- `needs-test-author` is never applied on Direct tier. A `bug-fix` never carries it: its implementer
  writes the regression test first.
- `reviewed` is a default trait of `feature-implementation`.
- A `feature-task`, `bug-fix` or `plugin-change` has no reviewer or planner of its own: its
  implementer tests and self-reviews it (decision 0025).
  - Apply `story-review` to every standalone `bug-fix` or `plugin-change`; skip it only when a parent
    feature's review covers the item, or for the post-merge live-acceptance holder (it changes no files).
  - Apply it also when a later child builds on the item and its risk justifies an independent check
    first, and always together with a trait that adds review notes (`needs-test-author`,
    `needs-plugin-update`, `needs-api-compat-review`, `needs-security-review`,
    `needs-docs-accuracy-review`); otherwise put such a trait on the parent feature, whose review
    covers it.
  - For a docs-only story, put `needs-docs-accuracy-review` on its parent feature. A docs story with
    no parent feature carries the trait with `story-review`.
  - Apply `planned` when its acceptance criteria, diagnosis or specification cannot be written well
    without reading the code, and always together with a trait that adds a planner-owned note
    (`needs-test-author`, `needs-migration-review`, `needs-perf-review`, `has-carry-ins`).
  - Record each child's opt-in traits and the reason in the parent's `work-breakdown`.
- A seat-aware item whose trait adds a required note with no seat to own it is excluded from a run
  (`unowned required note`).
