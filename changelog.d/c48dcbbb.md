### Plugin

- **A stopped amendment target waits for a person.** When `step` applies an `amendment:<T>` route and T's `planner-a<n>` or `implementer-a<n>` assign fails, the route is no longer counted as applied: the decision report lists it as `<file> -> amendment:<T> stopped` and waits for `routed` or `stop`, so the docs hit keeps an owner.
- **`reseat` refuses a replay with a different list.** Replaying a recorded seat with a `--carry-in` or `--findings` list that differs from the row's recorded list exits 2 `invalid args` instead of rendering the new list while the row keeps the first; a different list takes the next cycle seat.
