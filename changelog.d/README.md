# Changelog fragments

Each pull request with a user-visible change adds one file here instead of editing `CHANGELOG.md`.
Every file has its own name, so parallel pull requests never edit the same changelog lines and
never conflict on them. `/prepare-release` folds the fragments into the version section of
`CHANGELOG.md` and deletes them.

**Name:** `<item-short>.md`, the 8-hex tag of the item the change belongs to (`fc12c91e.md`). A
change with no item uses its branch name with `/` replaced by `-`. A pull request that carries
several items has one fragment per item.

**Body:** one or more Keep a Changelog subsection headings, each followed by its bullets:

```markdown
### Fixed

- **`advance` `resume` names the pending decision.** One paragraph on the behaviour.
```

The headings in use are `### Added`, `### Changed`, `### Removed`, `### Fixed`, `### Security`,
`### Breaking Changes` and `### Plugin`. A bullet describes behaviour, not the diff, and carries no volatile counts.
