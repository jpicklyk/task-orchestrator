### Added

- **Plugins now ship on release channels.** Add the marketplace at `jpicklyk/task-orchestrator#stable` to follow the latest stable release, at `#vX.Y.Z` to pin one version, or at `#vX.Y.Z-rc.N` to try a release candidate; the unqualified add follows `main`, unreleased work. The release workflow moves the `stable` branch forward after each stable release, tags a release candidate as a prerelease image and GitHub release without moving `latest`, and also publishes a `5`-style major image tag. A patch tagged from an older release line no longer takes `latest` from a newer one. [Upgrading to 5.0](current/docs/upgrading-to-5.md) holds the order to upgrade in and how to go back.

### Changed

- **A release tag is checked before anything is published.** The release workflow refuses a tag that is not on `main` or a release line branch `release/<version>` (for example `release/5.0`), or whose base version differs from `version.properties`, and every pull request now fails when a marketplace entry and its `plugin.json` disagree on a version, a plugin source is not a `./` path, or the core plugin's major differs from the server's.
