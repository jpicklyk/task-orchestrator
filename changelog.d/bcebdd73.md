### Fixed

- **A move to another root now also checks the moved item's descendants against the destination root.** A subtree move used to re-root children whose type or traits the destination root does not declare. It now refuses the move as one `schema_violation` that names up to five offending descendants by id with their undeclared names (`+N more` for the rest), and writes nothing. A descendant with no type, or with the legacy stored type `untyped`, still moves, and a destination root that declares nothing accepts any name.
