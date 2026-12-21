### Fixed

- **Plugin: Shipping no longer skips post-merge steps when the merge is not in the local clone.** A step limited to certain files was dropped, and the items were still marked shipped, because a failed `git diff` read as "no files changed". `step` now fetches the merge once, and holds the items with a message when git still cannot read it.
