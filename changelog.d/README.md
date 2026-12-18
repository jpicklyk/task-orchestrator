# Changelog fragments

This file owns the release-notes format: the shape of a `CHANGELOG.md` version section, the fragments
that feed it and the bullets in both. `/prepare-release` and `/implement` point here and restate none of it.

Each pull request with a user-visible change adds one file here instead of editing `CHANGELOG.md`.
Every file has its own name, so parallel pull requests never edit the same changelog lines and
never conflict on them. `/prepare-release` folds the fragments into the version section of
`CHANGELOG.md` and deletes them.

## A fragment

**Name:** `<item-short>.md`, the 8-hex tag of the item the change belongs to (`fc12c91e.md`). A
change with no item uses its branch name with `/` replaced by `-`. A pull request that carries
several items has one fragment per item.

**Body:** one or more of these headings, each followed by its bullets: `### Breaking Changes`,
`### Added`, `### Changed`, `### Fixed`, `### Removed`, `### Security`. No other heading, and
no summary: `### Highlights` and `### Upgrading` belong to the release section.

```markdown
### Fixed

- **Server: `advance` `resume` names the pending decision.** The error now carries the decision id. See [decisions](current/docs/workflow-guide.md).
```

**A bullet** is `- **<Area>: <headline>.** <what changed for the reader, in at most two sentences>`,
optionally ending with a link to the docs page that explains it. Area is one of:

| Area | Covers |
|------|--------|
| Server | the MCP and REST surface, config keys, the image, the database |
| Plugin | skills, hooks and scripts shipped in `claude-plugins/` (core and engineering) |
| Engineering | the engineering plugin's method skills, when named apart from Plugin |
| Docs | user-facing documentation worth announcing |

A bullet describes behaviour, not the diff, and carries no volatile counts. A bullet that wraps
continues on lines indented by two spaces.

**No fragment:** a docs-, process- or chore-only change adds none, and its pull request body has the line
`Changelog: none (<why>)`.

## The version section

`/prepare-release` writes this section of `CHANGELOG.md` from the fragments. The order is fixed and an
empty heading is omitted:

1. `## [X.Y.Z] - YYYY-MM-DD`
2. A summary of two or three sentences: what the release is for and whether the reader must act.
3. `### Highlights`: 3 to 7 one-line bullets, the release's headline changes (for the reader choosing to upgrade).
4. `### Upgrading`, only when the reader must act (back up, migrate, change config).
5. `### Breaking Changes`, `### Added`, `### Changed`, `### Fixed`, `### Removed`, `### Security`, holding
   every fragment bullet. Release-time bullets from the old `### Plugin` heading are relabelled with the area.

The GitHub release page is built from the summary, Highlights and Upgrading, plus a link to the full section.

## What is checked

The `changelog` job (`.github/workflows/changelog.yml`, `scripts/ci/changelog-check.mjs`) runs on every pull
request, and only on the fragments the pull request adds or changes. It fails when:

- a fragment has a heading outside the six above, no heading, or no bullet;
- a top-level bullet is not `- **<Area>: <headline>.** <text>` with a listed Area;
- `CHANGELOG.md` is edited by a pull request whose branch does not start with `release-pr/`;
- the pull request changes `current/src/main/`, `claude-plugins/<plugin>/` outside tests and evals, `Dockerfile`,
  `docker-compose.yml` or `server.json`, adds no fragment and has no `Changelog: none (<why>)` line in its body.

It does not count sentences or judge wording; the reviewer does. Editing the pull request body re-runs it.

On a stable tag `docker-publish.yml` runs `scripts/ci/release-notes.mjs` before it pushes an image. It fails when
the version's section is missing, has no summary, or has no `### Highlights` bullets; a candidate tag
(`-rc.N`) skips it and keeps GitHub's generated notes.
