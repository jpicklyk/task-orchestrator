---
name: prepare-release
description: "End-to-end release automation — reads commits since last tag, infers semver bump, drafts changelog, creates release PR, merges it, waits for CI green, tags, and monitors the Docker build to completion. Use when the user says: prepare release, cut a release, bump version, create release PR, ship a new version, tag a release, deploy new version, or when all feature PRs are merged and it is time to release."
disable-model-invocation: true
---

# Prepare Release

End-to-end release workflow. Reads commits since the last release tag, infers the semver bump,
drafts a user-facing changelog, confirms with you, creates a release PR, merges it, verifies
CI is green, tags the release, and monitors the Docker build to completion.

**Usage:** `/prepare-release`

Run this from any branch after all feature PRs have been merged to `main`.

Steps 1-11 are the release path for the current line, 5.x, released from `main`. "Major release landing (X1, first
used for 4.0.0)" below is the record of how 4.0.0 landed a long-lived branch on `main`; 5.x does not use it, and no new
long-lived release branch is cut for a release.

**Release lines.** `main` is the only line: every release, a patch included, is tagged from it, and `stable` follows
the newest one (5.0, then 5.1, and so on). Users who want an older version pin its tag; no older line is maintained in
parallel. `release/4.0` and `release/3.x` are frozen: nothing is tagged from them, and the release workflow refuses a
tag that is not on `main`. An urgent patch is the next patch tag from `main` once its fix has merged there.

**Tags are permanent.** The "Release tags" ruleset blocks deleting or moving any `v*` tag. A release whose
workflow fails after the tag is fixed by a new tag (the next patch, or the next `-rc.N` for a candidate), never by
re-tagging.

---

## Step 1 — Ensure Clean Main

Switch to `main` and pull latest:

```bash
git checkout main
git pull origin main
git status
```

If `git status` shows uncommitted changes, stop and resolve them before continuing. The
working tree must be clean.

---

## Step 2 — Find Last Release Tag

```bash
git describe --tags --abbrev=0
```

Note this as `LAST_TAG` (e.g., `v2.0.2`). All commits after this tag are candidates for
the release.

If this command fails (no tags exist yet), use the full history — note the first commit
hash as the baseline and treat the release as the initial version.

---

## Step 3 — Gather Commits Since Last Tag

```bash
git log <LAST_TAG>...HEAD --oneline
git diff <LAST_TAG>...HEAD --stat
git diff <LAST_TAG>...HEAD --name-only
```

Collect the full output of each. Do not truncate.

---

## Step 4 — Filter and Synthesize (Critical Reasoning Step)

**This is not a raw dump of commit messages.** Analyze the material and produce a curated,
user-facing summary.

### 4a. Discard internal-only commits

Ignore commits that match any of the following:

- Subject starts with: `wip`, `WIP`, `checkpoint`, `fixup!`, `chore: rebase`,
  `Merge branch`, `version bump`, `release:`
- Commit only touches: `build.gradle.kts`, `gradle/`, `*.properties`, `.gitignore`,
  `.github/`, `Dockerfile`, `docker-compose.yml`, `scripts/`, `*.md` files with no API impact
- Subject is a bare file list or CI housekeeping note

### 4b. Find what the fragments miss

The release notes are built from the fragments in `changelog.d/`. Their format is owned by
[changelog.d/README.md](../../../changelog.d/README.md) and the release-notes skill (when loaded); this skill restates
none of it. Read the commits that survive 4a against the fragments, and list the merged changes a reader would care
about that have no bullet (a PR whose body states `Changelog: none (<why>)` is intentionally bullet-less). Write each
missing one as a fragment bullet.

### 4c. Write the summary and Highlights

Draft the parts no fragment holds (the summary, the Highlights and, when the reader must act, the Upgrading body),
in the form `changelog.d/README.md` and the release-notes skill give. Write them for the person deciding to
upgrade, not from commit subjects.

### 4d. Detect plugin content changes

Check if any files under `claude-plugins/` changed since the last tag:

```bash
git diff <LAST_TAG>...HEAD --name-only -- claude-plugins/
```

If the output is non-empty, plugin content changed. Also check if any server source files
(Kotlin, migrations, Gradle config) changed:

```bash
git diff <LAST_TAG>...HEAD --name-only -- current/src/ current/build.gradle.kts gradle/
```

Classify the release type:
- **server** — server source changed, no plugin changes
- **both** — server source and plugin content both changed
- **plugin-only** — only plugin files changed (skills, hooks, orchestration context), no server source

**Read the current plugin version from the authoritative source** — do not assume it matches any
git tag. The version in the repository files may have been bumped in a previous release:

```bash
grep '"version"' claude-plugins/<plugin>/.claude-plugin/plugin.json
```

Determine the plugin bump level using the same semver rules as the server version, but scoped
to plugin content:

| Condition | Plugin Bump |
|-----------|-------------|
| Breaking change to skill interface, hook behavior, or orchestration context contract (including removing a shipped component) | **major** |
| New skill, new hook, new orchestration component added | **minor** |
| Content fixes, wording, skill adjustments, script tweaks | **patch** |

Note the plugin bump level separately from the server bump level — they are independent.
If no plugin files changed, skip plugin versioning entirely (server-only release).

---

## Step 5 — Infer Bump Level

**Plugin-only release:** If the release type is `plugin-only`, skip the server bump entirely.
The server version in `version.properties` stays unchanged. Only the plugin version (determined
in Step 4d) is bumped. Proceed to Step 6 with the server version as-is and the plugin version
as the new value.

**Server or both release:** Examine the synthesized changes and determine the bump level:

| Condition | Bump |
|-----------|------|
| Any breaking API change (removed tool, renamed/removed required parameter, incompatible response schema) | **major** |
| New tool, new capability on existing tool, new config option, new query parameter | **minor** |
| Bug fix, performance improvement, docs only, internal refactor with no API change | **patch** |

If multiple conditions apply, use the highest applicable level.

State the bump level and the one-sentence reason. Example:
> Bump: **minor** — GitHub wiki CI sync and release automation added (new capability, no breaking change).

Calculate the proposed new version:
- **patch**: increment `VERSION_PATCH` by 1, keep others
- **minor**: increment `VERSION_MINOR` by 1, reset `VERSION_PATCH` to 0, keep `VERSION_MAJOR`
- **major**: increment `VERSION_MAJOR` by 1, reset `VERSION_MINOR` and `VERSION_PATCH` to 0

---

## Step 6 — Present for Confirmation

Output the following block and **stop**. Wait for the user to confirm or request changes.

```
## Proposed Release: vX.Y.Z  (CURRENT -> NEW)

**Release type:** <server | both | plugin-only>
**Bump level:** <major | minor | patch>
**Reason:** <one sentence>

**Plugin version:** <CURRENT -> NEW> (<bump level>) — or "No plugin changes"

### Changelog Draft

<server or both release only; a plugin-only release writes none (Step 8c point 6). The full version section in the form changelog.d/README.md gives: header, summary, Highlights,
Upgrading when needed, then the folded fragment headings>

---
```

Use today's date in `YYYY-MM-DD` format. If the user requests changes, revise and
re-present before continuing.

---

## Step 7 — Create Release Branch

After confirmation:

```bash
git checkout -b release-pr/vX.Y.Z
```

The `release-pr/` prefix keeps this short-lived branch out of `release/**`, where `test.yml` runs on every push and
would run the suite twice for each commit of the release PR (once for the push, once for the pull request).

---

## Step 8 — Apply Changes

### 8a. Update `version.properties` and `server.json`

**Plugin-only release:** Skip this step — the server version stays unchanged.

**Server or both release:** Edit `version.properties` in the project root. Set only the
lines that need to change. Reset lower components on a major or minor bump.

Example for a minor bump from 2.0.2 -> 2.1.0:
```
VERSION_MAJOR=2
VERSION_MINOR=1
VERSION_PATCH=0
```

Then edit `server.json` (the MCP Registry record) in the project root — **two fields**:

- Set the top-level `version` to the new version (`X.Y.Z`, no `v` prefix).
- Update the OCI `identifier` in `packages[]` to the **immutable** release image tag:
  `ghcr.io/jpicklyk/task-orchestrator:X.Y.Z` (no `v` prefix — this is the Docker tag, not the git
  tag). Never leave it on `:latest`; the MCP Registry record for a version is immutable, so a mutable
  tag makes that record drift to whatever image later owns `latest`. `docker-publish.yml`
  fails the release if either field disagrees with `version.properties`, and then publishes the
  record to the registry via `mcp-publisher`.

**Do not skip the `server.json` edit.** It is the one file in this step that no build reads, so a
missed bump is invisible until the registry publish fails (or, before the guard existed, silently
published a stale record — v3.3.0 through v3.13.1 shipped with `server.json` still at 3.2.0).

The skill lives only at `.claude/skills/prepare-release/SKILL.md`; do not create a flat
`.claude/skills/prepare-release.md` beside it, because the two copies drift.

### 8b. Update plugin version files (if plugin content changed)

Skip this step if no plugin files changed in Step 4d (`claude-plugins/`), except for a release candidate: a
candidate always bumps the core plugin to `<version>-rc.N`, even when no plugin file changed, because `release-check`
with `--tag vX.Y.Z-rc.N` requires it.

The plugins listed in `.claude-plugin/marketplace.json` are each versioned on their own. Bump only a
plugin whose directory under `claude-plugins/` changed. Read each one's current version from
`claude-plugins/<plugin>/.claude-plugin/plugin.json` and calculate the new version using the plugin
bump level from Step 4d.

For each plugin being bumped, update **both** files with the new version:

1. `claude-plugins/<plugin>/.claude-plugin/plugin.json` - update the `version` field
2. `.claude-plugin/marketplace.json` - update `plugins[name="<plugin>"].version`

The two files above are a plugin's only version fields.

On a server major bump the core plugin shares the major (`scripts/ci/release-check.mjs` enforces it), and the plugin's
server check follows it: set the major in `claude-plugins/task-orchestrator/hooks/lib/server-compat.mjs`, its tests
(`hooks/tests/lib-server-compat.test.mjs`) and the "N.x server" lines in the `init` and `configure-server` skills.

Stage every file you changed (in addition to version.properties), once per bumped plugin:
```bash
git add claude-plugins/<plugin>/.claude-plugin/plugin.json .claude-plugin/marketplace.json
```

### 8c. Insert new section into `CHANGELOG.md`

Feature PRs do not edit `CHANGELOG.md`: each writes one fragment under `changelog.d/`. The section's form and the
fold are owned by [changelog.d/README.md](../../../changelog.d/README.md) and the release-notes skill (when loaded):

1. Write the fragments Step 4b found missing into `changelog.d/`.
2. Fold: `node scripts/release-notes/fold.mjs --version X.Y.Z --date <release date>` (add `--dry-run` first to read
   the result), with the release date Step 6 confirmed. It groups every fragment's bullets into the version section
   and deletes the fragments; `changelog.d/README.md` and `changelog.d/config.json` are never deleted. When the
   section already exists under a placeholder header such as `## [X.Y.Z] - Unreleased`, the fold dates that header.
   Drop or merge a bullet that fails the README's "would a user notice" test.
3. Write the summary, `### Highlights` and, when action is required, `### Upgrading` from 4c above the folded
   headings, then check the release page builds: `node scripts/release-notes/release-notes.mjs --tag vX.Y.Z --out "$(mktemp)"`.
   The `changelog` job runs the same build on any `release-pr/vX.Y.Z` branch.
4. The fold does not touch a `## [Unreleased]` section in `CHANGELOG.md`: if one has bullets, move them by hand
   into the version section, then remove that section.
5. The release PR may edit `CHANGELOG.md` and delete fragments; the `changelog` job exempts a `release-pr/` branch.
6. A plugin-only release (Step 5: the server version is unchanged and there is no new `CHANGELOG.md` section) does not
   fold: its fragments stay for the next server release.

**The 5.0.0 fold (once).** `CHANGELOG.md` already holds a curated `## [5.0.0] - Unreleased` section (written before
fragments existed) and a `## [Unreleased]` section with a `### Deprecated` heading, and the fragments predate the
format. For that release run `node scripts/release-notes/fold.mjs --version 5.0.0 --date <release date> --legacy`, which
folds them anyway into the existing section, dates its `## [5.0.0] - Unreleased` header with the release date, and
lists the bullets to rewrite by hand. Then rewrite those bullets to the README's bullet form, keep the curated
section's summary, `### Upgrading` and `### Breaking Changes`, add `### Highlights`, and give every bullet an Area: under
the old `### Plugin: task-orchestrator` heading `Plugin:`, under `### Plugin: task-orchestrator-engineering`
`Engineering:`; `### Deprecated` bullets go under `### Changed` with "deprecated" in the headline. A change in both the
curated section and a fragment is merged into one bullet. Move any bullets of the `## [Unreleased]` section by hand,
then delete its heading and body.

Match each merged PR in `git log <LAST_TAG>..HEAD` to a bullet: a PR's fragment is named for its
item tag, which its squash subject carries. Merged PRs with no bullet are the gaps to fill,
except a PR whose body states `Changelog: none (<why>)`, which is intentionally bullet-less. That
marker is in the PR body, not in `git log`: read each unmatched PR's body with `gh pr view <n>`.
Do not modify any existing entries below the new section.

If plugin content changed (Step 4d) in a server or both release, add a `Plugin:` bullet under `### Changed`:
- **Plugin: version X.Y.Z.** <reason>

### 8d. Stage, commit, and push

**Plugin-only release** (plugin files already staged from 8b):
```bash
git status   # confirm only plugin version files are staged: a plugin-only release does not fold (Step 8c)
git commit -m "release: bump to vX.Y.Z — plugin vA.B.C"
git push origin release-pr/vX.Y.Z
```

**Server-only release:**
```bash
git add version.properties server.json CHANGELOG.md changelog.d
git status   # confirm only expected files are staged
git commit -m "release: bump to vX.Y.Z"
git push origin release-pr/vX.Y.Z
```

**Both release** (plugin files already staged from 8b):
```bash
git add version.properties server.json CHANGELOG.md changelog.d
git status   # confirm expected files are staged
git commit -m "release: bump to vX.Y.Z"
git push origin release-pr/vX.Y.Z
```

---

## Step 9 — Pre-PR Checklist

Before creating the PR, verify these README items and fix any that are stale. If fixes are
needed, add `README.md` to the staged files and amend the commit before pushing.

**Docker image references:**

```bash
grep -n "ghcr.io/jpicklyk/task-orchestrator" README.md
```

Every Docker image reference must use `:latest` — never a branch name or hardcoded version tag.

**Version badge** (line ~7 in README):

Both `/github/v/tag/` and `/github/v/release/` badge endpoints work — the CI workflow
creates a git tag and a GitHub release on every deploy. No change needed unless the URL
is broken.

**Dependency & CVE audit:**

Do not ship a release carrying a known-vulnerable or stale dependency. For each
security-sensitive dependency in `gradle/libs.versions.toml` (`sqlite-jdbc`, `flyway-core`,
`exposed-*`, `ktor-*`, `nimbus-jose-jwt`, `google-tink`), compare the pinned version against
the latest stable on Maven Central:

```bash
# Example for sqlite-jdbc (adjust the group path per artifact):
curl -s "https://repo1.maven.org/maven2/org/xerial/sqlite-jdbc/maven-metadata.xml" \
  | grep -oE '<release>[^<]+</release>'
```

Flag any pin that is behind latest stable, on a `beta`/`alpha`/`-rc` version, or named in an
open CVE advisory.

The release job also runs a pinned `mcp-publisher` (version and sha256 in
`.github/workflows/docker-publish.yml`), which no other check watches. Compare it with the latest release:

```bash
grep -E "MCP_PUBLISHER_(VERSION|SHA256):" .github/workflows/docker-publish.yml
gh release view --repo modelcontextprotocol/registry --json tagName,assets \
  --jq '.tagName, (.assets[] | select(.name == "mcp-publisher_linux_amd64.tar.gz") | .digest)'
```

When the pin is behind, set both values together from that output (the digest without its `sha256:`
prefix): a new version with the old hash stops the release job after the image is already pushed.

**Critical — verify remediation, not just the bump.** A version bump closes a CVE only when the
dependency's *bundled component* version is at or above the CVE's upstream fixed-in version.
Never write "addresses CVE-X" in a commit, changelog, PR body, or note without citing BOTH:

1. the CVE's upstream fixed-in version (e.g., "SQLite 3.50.2"), **and**
2. the version actually bundled by the pinned dependency (e.g., "sqlite-jdbc 3.49.1.0 bundles
   SQLite 3.49.1 — still exposed").

> Precedent: CVE-2025-6965 (SQLite, fixed in 3.50.2) stayed live in this repo for ~3 months
> because a bump to `sqlite-jdbc 3.49.1.0` (bundles SQLite 3.49.1) was recorded as remediation
> without checking the bundled version.

If the audit finds a live CVE, a materially stale pin or an `mcp-publisher` pin that is behind, land the dependency fix as **its own PR
before** cutting the release — do not fold it into the release commit.

**Changelog cross-check (both directions):**

The drafted section is checked against the merged work before the PR opens, never after the tag.
Step 4 wrote the section from commit subjects; this step reads the code. Two inputs:

```bash
# Every PR merged since the last tag (first-parent = one line per squash merge)
git log --first-parent --format='%h %cs %s' <LAST_TAG>..HEAD > /tmp/prs.txt
# This release's section only, header to next header
awk -v ver="X.Y.Z" 'index($0, "## [" ver "]") == 1 {c=1; next} c && index($0, "## [") == 1 {exit} c' CHANGELOG.md > /tmp/section.md
```

For a major release landing (X1), `<LAST_TAG>..HEAD` on `main` misses the long-lived branch: add
`git log --format='%h %cs %s' $(git merge-base <LAST_TAG> origin/release/N.0)..origin/release/N.0` to
`/tmp/prs.txt`, and treat the 3.x-line commits on `main` as in scope too (a reader upgrading from the
last tag sees only this section; the release/3.x `[Unreleased]` is not where they look).

1. **Shipped but not written.** Classify every PR in `/tmp/prs.txt` as COVERED (name the bullet),
   INTERNAL (tests, CI, chores, this repo's own `.claude/skills` or dogfood config, docs that change
   no behaviour) or MISSING. A MISSING PR with a user-visible change gets a bullet in the fitting
   subsection. `git show <sha> -- changelog.d` shows the fragment the PR itself wrote, which is
   usually the right text.
2. **Written but not shipped, or wrong.** For every bullet that names an identifier (env var, tool,
   select or op, note key, migration, data step, hook or script name, REST route, flag, default
   value, cap, count), grep it in `current/src/main` or `claude-plugins/`. A bullet whose identifier
   does not exist, or whose default, cap, count or list disagrees with the code, is corrected to the
   code, not the other way round.
3. **Fragments all folded.** After Step 8c of a release that folds, `git ls-files changelog.d` lists only
   `changelog.d/README.md` and `changelog.d/config.json`; neither is ever deleted. Before the switch to fragments (PRs merged up to the first release that
   has none), bullets lived in `CHANGELOG.md` `[Unreleased]`, and a conflict resolution there could
   drop one: for that release only, list the bullets a commit since the last tag removed
   (`git log --format='%h %s' <LAST_TAG>..HEAD -- CHANGELOG.md`, then `git show <sha> -- CHANGELOG.md | grep '^-- '`)
   and restore any whose feature still ships.
4. **Placement.** Each bullet sits under the heading `changelog.d/README.md` lists and carries its Area
   (`Plugin:` for plugin behaviour); a removal is a Removed or Breaking Changes bullet, not a clause inside a
   Changed bullet.

Over about 40 PRs, run steps 1 and 2 as two subagents (one per direction) with `/tmp/prs.txt` and
`/tmp/section.md` as their only inputs and a table as their only output, then verify every reported
defect against the code before editing, because subagent sweeps report some defects that are
not real. Fixes go into the release commit (Step 8d, amend before push). When the section was cut and
merged earlier (a major release's P26-style version-bump PR), they go in their own docs PR before
the tag.

---

## Step 10 — Create the PR

```bash
gh pr create \
  --base main \
  --title "release: vX.Y.Z — <one-line summary of most significant change>" \
  --body "$(cat <<'EOF'
## Summary

- <bullet 1>
- <bullet 2>
- <bullet 3>

## Version

**Release type:** <server | both | plugin-only>
<CURRENT> -> <NEW>

Prepared with /prepare-release
EOF
)"
```

If the branch already has an open PR, use `gh pr edit` with the same title and body instead.

If the user says "show me the command" or "don't run it yet", print the full command as a
code block instead of executing it.

---

## Step 11 — Merge, Verify, Tag, and Monitor

This step automates the post-PR flow. After the PR is created, drive the release
to completion rather than printing manual instructions.

### 11a. Print summary

```
Release prepared: CURRENT -> vX.Y.Z  (<bump level>)
Release type:     <server | both | plugin-only>
Branch:           release-pr/vX.Y.Z
PR:               <URL from gh pr create>
```

### 11b. Merge the release PR

Ask the user: "Ready to merge the release PR?"

If confirmed:
```bash
gh pr merge <PR-number> --squash --delete-branch
```

If the user prefers to merge manually (e.g., via GitHub UI), wait for them to
confirm it's merged before continuing.

### 11c. Sync local main

```bash
git checkout main
git pull origin main
```

Verify the pull is a fast-forward. If it's not (local main has diverged from
origin), stop and investigate — this should not happen under the PR-per-feature
workflow.

### 11d. Wait for CI to pass on main

**Server or both release:** CI must be green before tagging. Use `/loop` to
monitor automatically:

```
/loop 2m gh run list --branch main --limit 1 --json status,conclusion,displayTitle
```

While monitoring, check the first result immediately:
```bash
gh run list --branch main --limit 1 --json status,conclusion,displayTitle
```

- If `conclusion: success` — proceed to 11e immediately, cancel the loop
- If `status: in_progress` — wait for the loop to report completion
- If `conclusion: failure` — **stop and fix**. Do NOT tag. Report the failure
  to the user, investigate the cause, and merge a fix. After fixing, re-check
  CI before tagging. The tag must point to a green commit.

**Plugin-only release:** Skip CI monitoring — no server code changed, no Docker
image to build. Proceed directly to the plugin-only completion in 11h.

### 11e. Tag and push (server or both release)

Once CI is green, cancel the monitoring loop and create the tag:

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

This triggers the "Build, Publish, and Release" workflow (docker-publish.yml). It fails the release when the tag is not
on `main`, or when `scripts/ci/release-check.mjs` finds the version files out of agreement
(run `node scripts/ci/release-check.mjs --tag vX.Y.Z` first: it is the same check). After the image, the registry entry
and the GitHub release exist, the workflow moves the `stable` branch to the tagged commit, but only when this tag is the
highest stable version, so a late tag for an older version never takes `latest`, `X`, `X.Y` or `stable` from a newer
release. The move can carry a changed `.github/workflows` file, and `GITHUB_TOKEN` has no `workflows` permission, so
GitHub may refuse the push: that refusal alone leaves the run green with a warning, and the maintainer finishes the move
in 11f. Any other push failure (a non-fast-forward, authentication, the network) fails the run.

**Release candidate.** For a release that needs a stabilising period (a major, or a large feature change), run
Steps 1-11d with the candidate's versions and tag `vX.Y.Z-rc.N` instead of `vX.Y.Z`:

- `version.properties` and `server.json` already hold the final `X.Y.Z` (the workflow reads the tag's `-rc.N` as a
  suffix of that base).
- **Every plugin bumped for this release carries `<its new version>-rc.N` in `plugin.json` and its marketplace entry,
  and the core plugin always does** (Step 8b). Claude Code caches a plugin by its version string, so a candidate whose
  plugins carry the final version leaves testers on the candidate's cached copy after the final release, and a later
  candidate with the same string is never picked up. Every later candidate bumps `N` in those files. `release-check`
  with `--tag vX.Y.Z-rc.N` fails unless the core plugin ends in `-rc.N` and every other plugin version that already
  carries `-rc.` carries the same `N`. It does not check the suffix of a non-core plugin that has none, so give each
  bumped plugin its suffix by hand. With a stable tag it fails on any plugin version with a prerelease suffix.
- The changelog section stays `## [Unreleased]` until the final release; do not fold fragments for a candidate.
- The workflow publishes only the image tag `vX.Y.Z-rc.N` (the tag name, with the `v`), skips the MCP registry, creates a prerelease on GitHub, and
  leaves `latest`, `X`, `X.Y` and the `stable` branch alone. Testers add the marketplace at `#vX.Y.Z-rc.N`.
- The final release resets those plugin versions to their final versions in its release PR (Step 8b) and is tagged
  `vX.Y.Z` as usual. If a candidate shipped a plugin under its final version anyway (5.0.0-rc.1 did), the final
  release notes tell candidate testers to purge the plugin cache before switching to `#stable` (`claude-plugins/CLAUDE.md`,
  "Plugin Discovery and Cache Refresh").

### 11f. Monitor the Docker build

Use `/loop` to track the docker-publish workflow:

```
/loop 2m gh run list --workflow=docker-publish.yml --limit=1 --json status,conclusion,displayTitle
```

Check immediately:
```bash
gh run list --workflow=docker-publish.yml --limit=1 --json status,conclusion,displayTitle
```

- If `conclusion: success` — cancel the loop, check the channel branches below, then proceed to 11g
- If `status: in_progress` or `queued` — wait for the loop
- If `conclusion: failure` — report the failure, investigate, and help the user
  resolve it. A tag cannot be moved or deleted (the "Release tags" ruleset), so a fix ships under a new tag: merge
  the fix, bump the patch (or the candidate's `N`) and run Steps 8-11e again. When only the "Move the stable branch"
  step failed, the image, registry entry and release are already out: read that step's log instead, do not cut a new
  tag, and never force `stable` (it moves only forward).

After the workflow succeeds, check that `stable` moved when this tag is the newest stable release. The move step does
not fail the run when GitHub refuses the push for the `workflows` permission (see 11e), so that refusal leaves the run
green with a warning. Check by commit:

```bash
git fetch origin --tags
test "$(git rev-parse origin/stable)" = "$(git rev-parse vX.Y.Z^{commit})" && echo moved
```

If it does not match, run the command the workflow warning names once the user agrees (it is an outward push; it
never forces):

```bash
git push origin vX.Y.Z^{commit}:refs/heads/stable
```

### 11g. Check the release notes (server or both release)

`docker-publish.yml` builds the GitHub release body itself: before it pushes any image it runs
`scripts/release-notes/release-notes.mjs`, which takes the summary, `### Highlights` and `### Upgrading` (when present) of
this version's `CHANGELOG.md` section plus a link to the full section at the tag, and fails the build when the
section, its summary or its Highlights is missing. The release is created with `--notes-file` for a stable tag;
a release candidate keeps GitHub's generated notes. Nothing is edited by hand, and `.github/release-notes/` is
retired (`v4.0.0.md` stays as history).

Verify the page leads with the curated notes:
```bash
gh release view vX.Y.Z --json body -q '.body' | head -20
```

**The notes step failed on the tag** (the section is missing, or has no summary or Highlights, at the tag's commit):
nothing was pushed, because the notes are built before any image. Tags are permanent and a re-run builds the same
commit, so a fix on `main` is never seen by that tag. Fix `CHANGELOG.md` through a release PR and release the next
patch version.

**The release exists with a wrong body:** the one case where `gh release edit` is allowed, and only with the user's
agreement. Merge the `CHANGELOG.md` fix to `main` first, then from an up-to-date `main` checkout rebuild the body
from the working tree's `CHANGELOG.md` (its links still point at the tag) and replace the notes:

```bash
node scripts/release-notes/release-notes.mjs --tag vX.Y.Z --out "$(mktemp)"   # note the path it prints
gh release edit vX.Y.Z --notes-file <that file>
```

**Plugin-only release:** skip this step; no tag and no GitHub Release are created.

### 11h. Plugin-only completion

No tag or Docker rebuild needed — only plugin content changed. The `stable` branch is what users follow, and no
workflow moves it for a plugin-only release, so move it yourself to the release PR's merge commit once the user
agrees. That commit is on `main` and descends from `stable`, so the push only moves it forward. The push is
outward-facing: never force it, and never use a later `main` commit, which may hold unreleased work.

```bash
git push origin <merge-commit-sha>:refs/heads/stable
```

Plugin users pick up the new version with `/plugin marketplace update` and `/plugin update`.

Report:
```
Release complete: vX.Y.Z (plugin-only)
Plugin version:   vA.B.C
```

Skip to 11i.

### 11i. Final report

**Server or both release:**
```
Release complete: vX.Y.Z
Docker image:     ghcr.io/jpicklyk/task-orchestrator:X.Y.Z (and :latest)
GitHub Release:   https://github.com/jpicklyk/task-orchestrator/releases/tag/vX.Y.Z
```

Cancel any remaining monitoring loops.

**IMPORTANT:** Do NOT use `gh workflow run` — the CI workflow is triggered by tag
pushes (`v*`), not manual dispatch.

---

## Major release landing (X1, first used for 4.0.0)

This flow landed 4.0.0, when a long-lived branch (`release/4.0`) became the next major line on `main`. It is
kept as the record: 5.x releases from `main` and does not use it, and `release/4.0` and `release/3.x` are frozen. It
replaced Steps 1, 7, 10 and 11b-11e; Steps 2-6, 8, 9, 11f-11i still applied with the differences noted here. The
version-bump PR targeted the long-lived branch (squash, as any PR there); the landing PR then carried the branch to
`main`. The merge, the tag and the publish waited for the user's go.

**a. Cut `release/3.x` first.** Before anything else, from the tip of `main`:

```bash
git branch release/3.x origin/main
git push origin release/3.x
```

The 3.x line keeps its `3.16.0` version, the `3.16` image tag and its own `[Unreleased]` changelog
section. The 3.x line was frozen at the landing except for security fixes, which would land there as a twin of their 4.x PR.

**b. Twin audit.** `main` keeps taking 3.x fixes while the long-lived branch is open, and each one is
meant to have a twin on `release/4.0` (or a stated "4.0 already covers it"). List them with
`git log --format='%h %s' $(git merge-base origin/main origin/release/4.0)..origin/main` and, for each,
find the twin (same bracketed item id in `git log <merge-base>..origin/release/4.0`), the matching
content on `release/4.0`, or the 4.0 code that replaced it. Every commit with none gets a 4.0 twin PR
merged into `release/4.0` before the landing PR leaves draft. The landing keeps `release/4.0`'s tree
(step c), so anything on `main` without a twin is dropped from `main` (it survives on `release/3.x`).

**c. Landing PR.** The two lines conflict widely (for 4.0.0, 270 paths), so GitHub cannot
merge `release/4.0` into `main` directly. Cut a landing branch from `release/4.0`, retire any
base-guard workflow the long-lived line added (check `.github/workflows/`), and record `main` as a parent while keeping the
`release/4.0` tree, which is correct only after step b passes:

```bash
git switch -c land/4.0.0 origin/release/4.0
# only when a base-guard workflow exists:
git rm .github/workflows/<guard>.yml && git commit -m "ci: retire the base guard for the <major> landing"
git merge -s ours origin/main -m "Merge main into land/4.0.0: release/4.0 supersedes 3.x (twin audit passed)"
git push -u origin land/4.0.0
```

Open `land/4.0.0` -> `main` as a draft titled `release: Task Orchestrator 4.0.0` with the CHANGELOG
`## [4.0.0]` section as its body. Merge it with ONE merge commit (`gh pr merge <n> --merge`), never
squash: a squash discards the branch history and the later `release/3.x` twins can no longer be matched
against it. `guard` is a required status check in both the "Main branch protection" and "Release 4.0
protection" rulesets, and the landing branch no longer runs it, so the user removes `guard` from both
rulesets before the merge; repository settings are outside the orchestrator's autonomy, so ask and
wait. Re-merge `origin/release/4.0` into the landing branch (an ordinary merge) whenever
`release/4.0` moves before the landing.

The 4.0.0 CHANGELOG section is the release record. `main`'s `[Unreleased]` 3.x bullets are not folded
into it; they ship from `release/3.x` in its next point release.

**d. Tag from `main`.** Before the landing PR leaves draft, re-merge `origin/release/4.0` into the landing
branch and fold anything under its `## [Unreleased]` (a twin or fix merged into `release/4.0` after the
cut) into `## [4.0.0]`, so the release section is complete and the release-notes build finds its summary and Highlights. Once CI is
green on the merge commit, `git tag v4.0.0 && git push origin v4.0.0`.
`docker-publish.yml` then runs `needs: test`, the release-gate build, the fresh smoke, the upgrade smoke
from the 3.16 golden volume, Trivy, pushes `latest`, `4.0.0` and `4.0`, publishes `server.json` with
`mcp-publisher` and creates the GitHub release from the section's summary and Highlights (Step 11g).

**e. After the merge.** Confirm `sync-wiki.yml` ran on `main` (it triggers on a push to `main` that
touches `current/docs/**`). Once the marketplace shows plugin 4.0.0, refresh the plugin cache as
`claude-plugins/CLAUDE.md` "Plugin Discovery and Cache Refresh" describes:
`rm -rf ~/.claude/plugins/cache/task-orchestrator-marketplace`, then
`claude plugin marketplace update task-orchestrator-marketplace`; re-extraction is lazy, at the next
session start. This is a step to run after publishing, not part of the release PR.

**f. Acceptance.** `ghcr.io/jpicklyk/task-orchestrator:4.0.0` exists, `latest` resolves to it,
`3.16` still resolves, and the marketplace shows plugin 4.0.0.

---

## Quick Reference

| Bump level | When | Version change |
|------------|------|---------------|
| major | Breaking API change | X+1.0.0 |
| minor | New capability, no breaking change | X.Y+1.0 |
| patch | Bug fix, docs, refactor | X.Y.Z+1 |

**Common mistakes to avoid:**
- Do not tag before CI is green on main — tagging a broken commit ships a broken Docker image
- Do not include raw commit hashes or internal file paths in the changelog
- Do not bump version without confirmation from the user
- Do not stage files other than `version.properties`, `server.json`, `CHANGELOG.md`, the removed `changelog.d/` fragments, plugin version files (if changed), and `README.md` (if fixes were needed)
- Do not forget `server.json` — the registry publish step fails when it lags `version.properties`
- Do not create the PR if there are no commits ahead of the last tag
- Do not bump plugin versions outside of the release workflow
- Do not squash the major-release landing PR
- Do not tag before the ruleset edit and the merge commit are on `main`
- Do not open the release PR before the Step 9 changelog cross-check has run both directions and every fragment is folded (Step 9 point 3)
- Do not hand-write a stable release's body (Step 11g): `docker-publish.yml` builds it from the `CHANGELOG.md` section. The one allowed `gh release edit` replaces the notes with the script's output, after a `CHANGELOG.md` fix is on `main` and the user agrees
