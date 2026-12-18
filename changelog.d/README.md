# Changelog fragments

This file owns the release-notes format: the shape of a `CHANGELOG.md` version section, the fragments
that feed it and the bullets in both. `/prepare-release` and `/implement` point here and restate none of it.

Each pull request with a change a user would notice adds one file here instead of editing `CHANGELOG.md`.
Every file has its own name, so parallel pull requests never edit the same changelog lines and
never conflict on them. `/prepare-release` folds the fragments into the version section of
`CHANGELOG.md` and deletes them.

## What users see

The test: **would someone running the server or the installed plugins notice the change?**

List it:

- a changed tool, REST endpoint, config key, error, the image or the database;
- changed behaviour of a shipped skill, hook or agent;
- a security fix;
- a user-facing docs page worth announcing.

Don't list it:

- a refactor with no behaviour change, tests and evals;
- CI and workflows, and repo tooling (`scripts/ci`);
- project-only skills and rules (`.claude/`), design records and the glossary;
- rewording that does not change what a skill does.

A change that fails the test opts out in its pull request body, naming the reason: the recommended form is
`Changelog: none (internal: <why>)`; the check accepts any `Changelog: none (<why>)`. Two later filters apply:
the reviewer may drop a bullet that fails the test, and the release fold may drop or merge internal bullets.
Highlights are curated by hand at release time and are not a copy of the fragments.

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

**No fragment:** a change that fails the test above adds none, and its pull request body has the line
`Changelog: none (internal: <why>)`.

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

The `changelog` job (`.github/workflows/changelog.yml`, `scripts/ci/changelog-check.mjs`) runs on pull requests
to `main` (opened, updated, reopened and body edited; never on a push), and checks only the fragments the pull
request adds or changes: an untouched fragment, and a fragment the pull request only renames unchanged, are not
read. It fails when:

- a fragment has a heading outside the six above, none of its headings is one of them, it has no heading, or it has no bullet;
- a top-level bullet is not `- **<Area>: <headline>.** <text>` with a listed Area, a headline that ends in a period
  and holds no `*`, and text after it;
- a fragment line is not a heading, a bullet or a continuation indented by at least one space (a stray unindented line);
- `CHANGELOG.md` is edited by a pull request whose branch does not start with `release-pr/`;
- the pull request changes `current/src/main/`, `claude-plugins/<plugin>/` outside tests and evals, `Dockerfile`,
  `docker-compose.yml` or `server.json`, adds no fragment and has no `Changelog: none (<why>)` line in its body;
- on a `release-pr/vX.Y.Z` branch of a server release (`version.properties` at X.Y.Z), `CHANGELOG.md` has no
  `## [X.Y.Z]` section, or the section has no summary or no `### Highlights` bullets: the same build the tag runs.

It does not count sentences or judge wording; the reviewer does.

On a stable tag `docker-publish.yml` runs `scripts/ci/release-notes.mjs` before it pushes an image. It fails when
the version's section is missing, has no summary, or has no `### Highlights` bullets, and it rewrites repo-relative
links in the text it copies into links to the files at the tag. A candidate tag (`-rc.N`) skips it and keeps
GitHub's generated notes. The release step creates the GitHub release, or replaces the notes of one that exists.
