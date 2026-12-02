### Added

- **A seat entry declares its own dispatch.** A seat may carry `agent`, `model` and `effort`, read like a trait's phase dispatch profile and served on the seat in `items_read` `schema` and `context`; a trait's `dispatch` still overrides it for the items that carry the trait. The `seatDispatch` feature advertises it.
- **A seat-less or schema-free item's schema read serves the server's default seats.** `items_read` `schema` answers `defaultSeats` (`planner`, `implementer` entering work, and `reviewer` when the schema has a review phase) in the seat shape with `declared: false`, so a client reads their phase, `enters` and `writes` from the server. They carry no bindings and no dispatch, and a seat-less schema still serves no `seats`. The schema-free answer now carries `features`.
- **`config validate` reports seats that are not fully declared.** Two lint findings, never errors: a seat that declares no `skills`, and a seat of a type whose dispatch (the seat entry under its type's default-trait dispatch) resolves without a model or an effort.

### Removed

- **The `{ add: [..] }` form of a `rules` or `skills` list is gone.** A seat's and the orchestrator's lists are each the whole binding, inherited or replaced whole across the server and per-root layers. A pushed or validated document that still uses the add form is refused with an error that says to state the whole list, and a mounted global config file that still uses it stops the server at the boot import until the file states whole lists. A config version stored before the change, and an item pinned to one, still loads: its `add` entries are read as the whole list. The `bindingListAdd` feature is no longer advertised.
