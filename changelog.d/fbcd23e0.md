### Added

- **Acceptance decisions follow the item.** On a type with a `satisfied_by` note, the item's own `cancel` withdraws its pending decisions of that class, a cascade caused by cancelling the last child still checks the note, and `complete` is refused while a child is open (`gate_blocked`, `open-children`). On every type, re-raising a `dedupeKey` whose answer predates the item last leaving `terminal` is now `idempotency_mismatch`: raise under a new key. The server advertises `acceptanceGate`.
