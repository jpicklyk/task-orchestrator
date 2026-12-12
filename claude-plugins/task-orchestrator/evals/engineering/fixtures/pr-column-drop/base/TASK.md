# TD-318 Drop the legacy_notes column

Acceptance criteria:

- AC1: a migration drops `orders.legacy_notes`.
- AC2: `toOrderView` returns the same fields as before.
- AC3: the migration runs in under 2 seconds on a table of one million rows.
