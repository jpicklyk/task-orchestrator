### Plugin

- **Seats receive the grammar for the notes they write.** A seat that owns a note with a parsed format is given the matching `grammar.*` rule by that note's `purpose`. These rules cannot be replaced by a project: a workspace file for one is refused and a customised server copy is overwritten. A schema with no `purpose` markers delivers no grammar rule.
