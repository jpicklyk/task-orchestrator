### Fixed

- **Server: A scoped token's find-and-claim no longer misses its own work.** `advance` `claim` with `select` applies the
  token's scope before it ranks candidates, so an item in scope is found however many items outside it rank higher.
  `reason` and the `excluded` counts now describe only items in scope; `outOfScope` counts every eligible item outside it.
