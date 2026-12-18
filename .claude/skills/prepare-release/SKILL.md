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

Steps 1-11 are the ordinary release path for the current line, 5.x, released from `main`. A major release that
lands a long-lived branch on `main` follows "Major release landing (X1, first used for 4.0.0)" below instead of
Steps 1, 7, 10 and 11b-11e.

**Release lines.** `main` is the newest line (5.x now) and releases from it. `release/4.0` and `release/3.x` are
frozen: no patches ship from them. A `release/<line>` branch (for example `release/5.0`, or `release/5.x` once
`main` is a later major) is cut only when a patch must ship while `main` holds work that must not ship, such as
unreleased minor work or a later major; it is cut from that line's last stable tag, takes the fix as a twin of its
`main` PR, and is tagged there. The release workflow accepts a tag only on `main` or a `release/<digit>...` branch,
which is why the release PR branch in Step 7 is named `release-pr/...`, never `release/...`. A release-line patch
moves the refs where it is still the newest: `X.Y` when it is the newest `X.Y.*`, and `X` with the `stable-X`
branch when it is the newest of its major (a 5.2.1 after 6.0.0 moves `5.2`, `5` and `stable-5`; a 5.0.1 after 5.1.0
moves only `5.0`); `latest` and `stable` stay with the newest release overall.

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

### 4b. Group meaningful changes by theme

Use only these categories (omit any that have no entries):

- **Breaking Changes** — removed tool, renamed/removed parameter, incompatible schema change
- **New Features** — new MCP tool, new operation on existing tool, new config option, new query parameter
- **Bug Fixes** — incorrect behavior corrected, crash fixed, data integrity issue resolved
- **Performance** — measurable throughput or latency improvement
- **Documentation** — user-visible docs (only if substantive)

### 4c. Write 3-8 user-facing bullet points

Rules for each bullet:
- Start with a past-tense verb (Added, Fixed, Improved, Removed, Changed)
- Name the tool or feature affected (e.g., `items_read`, `advance`)
- Describe the **benefit to the user**, not the implementation detail
- Do not mention internal class names, Kotlin types, or file paths
- Example: `Added \`fields: ["ancestors"]\` on \`items_read\` \`get\` — eliminates parent-walk call chains for breadcrumb context`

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

## [X.Y.Z] - YYYY-MM-DD

### <Added | Changed | Fixed>
- <bullet 1>
- <bullet 2>
...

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

The `release-pr/` prefix keeps this short-lived branch out of the `release/*` namespace, which the release
workflow and `test.yml` treat as long-lived release lines.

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

Feature PRs do not edit `CHANGELOG.md`: each writes one fragment under `changelog.d/`
(`<item-short>.md`, format in `changelog.d/README.md`). Build the new section from them:

1. Read every `changelog.d/*.md` except `README.md`. Group their bullets under one heading per
   subsection, in the order Added, Changed, Removed, Fixed, Security, Plugin, and fold in the
   bullets Step 4 found missing. Keep every fragment bullet: they are the per-PR record.
2. If `CHANGELOG.md` still has a `## [Unreleased]` section (bullets written before fragments),
   fold its bullets in the same way and delete that heading and its body.
3. Insert the section **immediately above** the first `## [` versioned entry, with a trailing
   `---` separator and a blank line:

```markdown
## [X.Y.Z] - YYYY-MM-DD

### Added
- bullet 1
- bullet 2

---

## [previous version] ...
```

4. `git rm` every folded fragment (never `changelog.d/README.md`), so the next release starts
   from an empty folder.

Match each merged PR in `git log <LAST_TAG>..HEAD` to a bullet: a PR's fragment is named for its
item tag, which its squash subject carries. Merged PRs with no bullet are the gaps to fill,
except a PR whose body states `Changelog: none (<why>)`, which is intentionally bullet-less. That
marker is in the PR body, not in `git log`: read each unmatched PR's body with `gh pr view <n>`.
Do not modify any existing entries below the new section.

If plugin content changed (Step 4d), add under the appropriate section:
- Bumped plugin version to X.Y.Z (<reason>)

### 8d. Stage, commit, and push

**Plugin-only release** (plugin files already staged from 8b):
```bash
git add CHANGELOG.md changelog.d
git status   # confirm only plugin version files, the changelog and the removed fragments are staged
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

**Critical — verify remediation, not just the bump.** A version bump closes a CVE only when the
dependency's *bundled component* version is at or above the CVE's upstream fixed-in version.
Never write "addresses CVE-X" in a commit, changelog, PR body, or note without citing BOTH:

1. the CVE's upstream fixed-in version (e.g., "SQLite 3.50.2"), **and**
2. the version actually bundled by the pinned dependency (e.g., "sqlite-jdbc 3.49.1.0 bundles
   SQLite 3.49.1 — still exposed").

> Precedent: CVE-2025-6965 (SQLite, fixed in 3.50.2) stayed live in this repo for ~3 months
> because a bump to `sqlite-jdbc 3.49.1.0` (bundles SQLite 3.49.1) was recorded as remediation
> without checking the bundled version.

If the audit finds a live CVE or a materially stale pin, land the dependency fix as **its own PR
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
3. **Fragments all folded.** `git ls-files changelog.d` lists only `changelog.d/README.md`
   after Step 8c. Before the switch to fragments (PRs merged up to the first release that has
   none), bullets lived in `CHANGELOG.md` `[Unreleased]`, and a conflict resolution there could
   drop one: for that release only, list the bullets a commit since the last tag removed
   (`git log --format='%h %s' <LAST_TAG>..HEAD -- CHANGELOG.md`, then `git show <sha> -- CHANGELOG.md | grep '^-- '`)
   and restore any whose feature still ships.
4. **Placement.** Plugin behaviour sits under `### Plugin`, server fixes under `### Fixed`; a removal is
   a Removed bullet or a `Breaking:` Plugin line, not a clause inside a Changed bullet.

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
on `main` or a release line branch `release/<version>` (for example `release/5.0`), or when `scripts/ci/release-check.mjs` finds the version files out of agreement
(run `node scripts/ci/release-check.mjs --tag vX.Y.Z` first: it is the same check). After the image, the registry entry
and the GitHub release exist, the workflow moves the channel branches the tag owns
(`scripts/ci/release-tags.mjs` decides): `stable` and `latest` when the tag is the highest stable version overall,
`stable-X` and the `X` image tag when it is the highest of major X, and the `X.Y` image tag when it is the highest
`X.Y.*`. A patch from an older line therefore never takes `latest` or `stable` from a newer one. A branch is moved by
`scripts/ci/move-channel-branch.mjs`, never by a force push: when the tagged commit does not descend from the branch
tip (a fix cherry-picked onto `release/5.1`, then 5.2.0 from `main`) the script pushes a merge commit with the tag's
tree on top of the tip. The workflow only tries the move: `GITHUB_TOKEN` cannot push a commit that changes
`.github/workflows` files, so a refused move leaves a warning in the run and the maintainer finishes it in 11f.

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
  leaves `latest`, `X`, `X.Y` and the `stable` and `stable-X` branches alone. Testers add the marketplace at `#vX.Y.Z-rc.N`.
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
  the fix, bump the patch (or the candidate's `N`) and run Steps 8-11e again.

After the workflow succeeds, check that the channel branches the tag owns moved. The move steps continue on error
(see 11e), so a refused push leaves the run green with a warning. `stable` is owed when the release is the newest
overall and `stable-<major>` when it is the newest of its major (`node scripts/ci/release-tags.mjs --tag vX.Y.Z` prints
which). For each owed branch:

```bash
git fetch origin --tags
test "$(git rev-parse origin/<branch>^{tree})" = "$(git rev-parse vX.Y.Z^{tree})" && echo moved
```

The branch counts as moved when it points at the tag's commit or at any commit with the tag's tree. If it does not, run
the command the workflow warning names, from a checkout with the tag fetched, once the user agrees (it is an outward
push; it never forces):

```bash
node scripts/ci/move-channel-branch.mjs <branch> vX.Y.Z
```

### 11g. Publish curated release notes (server or both release)

The `docker-publish.yml` workflow creates the GitHub Release automatically on the tag push, but it
fills the body with GitHub's **auto-generated PR-title list** — not the curated changelog. Once the
release exists (after 11f succeeds), overwrite its body with this version's `CHANGELOG.md` section so
the published release notes match what you actually wrote. `CHANGELOG.md` is the source of truth.

Extract the section between this version's `## [X.Y.Z]` header and the next `## [` header, and set it
as the release body:

```bash
RELNOTES="$(mktemp)"
awk -v ver="X.Y.Z" '
  BEGIN { hdr = "## [" ver "]" }
  index($0, hdr) == 1 { capture=1; next }          # skip the version header line (redundant with the release title)
  capture && index($0, "## [") == 1 { exit }       # stop at the next version section
  capture { print }
' CHANGELOG.md > "$RELNOTES"

# Never publish an empty body. `gh release edit --notes-file` accepts an empty file without
# complaint, so a silently-failed extraction replaces the auto-generated notes with NOTHING —
# strictly worse than leaving them. Fail loudly instead.
if [ ! -s "$RELNOTES" ]; then
  echo "ERROR: extracted release notes are empty — check that CHANGELOG.md contains a '## [X.Y.Z]' header" >&2
  rm -f "$RELNOTES"
  exit 1
fi

# A curated body wins when the release ships one (a major release's section is too long to publish).
if [ -s ".github/release-notes/vX.Y.Z.md" ]; then
  cp ".github/release-notes/vX.Y.Z.md" "$RELNOTES"
fi

# GitHub rejects a very long release body; treat 120000 characters as the ceiling and fail loudly.
if [ "$(wc -m < "$RELNOTES")" -gt 120000 ]; then
  echo "ERROR: release notes exceed 120000 characters; write a curated .github/release-notes/vX.Y.Z.md" >&2
  rm -f "$RELNOTES"
  exit 1
fi

gh release edit vX.Y.Z --notes-file "$RELNOTES"
rm -f "$RELNOTES"
```

**Match the header literally — do not build a regex from the version string.** `X.Y.Z` contains
`.` (any-char in a regex) and sits inside `[`…`]`, so the obvious `$0 ~ "^## \\[" ver "\\]"` form
is fragile: in a *dynamic* (string-built) regex the bracket escaping is interpreted twice, and on
gawk it degrades to a character class — the match never fires and the extraction silently yields
zero lines. `index($0, hdr) == 1` compares plain strings, so version dots and brackets carry no
special meaning.

A major release body keeps two lines from its "Upgrading from 3.x" section even when the rest is trimmed:

- the data-step line: the first start runs the data steps (`type-backfill`, `traits-from-properties`,
  `config-canonicalize`, `pin-backfill`) before the readiness marker is written, and a failed step fails
  startup as `DATA_STEPS`;
- the `UPGRADE_BACKUP` line: the server writes a verified `<db>.pre-4.0.<yyyyMMddTHHmmssZ>.bak` beside the
  database before the first migration (default on, `UPGRADE_BACKUP=false` skips it), and the volume
  should still be copied by hand.

Verify the body now leads with the curated notes:
```bash
gh release view vX.Y.Z --json body -q '.body' | head -20
```

> To also keep GitHub's contributor/PR list beneath the curated notes, capture it first with
> `gh api "repos/{owner}/{repo}/releases/generate-notes" -f tag_name=vX.Y.Z -q '.body'`, append it to
> `$RELNOTES` under a `---` separator, then run `gh release edit`.

**Plugin-only release:** skip this step — no tag and no GitHub Release are created.

### 11h. Plugin-only completion

No tag or Docker rebuild needed — only plugin content changed. The `stable` branch is what users follow, and no
workflow moves it for a plugin-only release, so move it yourself to the release PR's merge commit once the user
agrees (the push is outward-facing; never force it, and never use a later `main` commit, which may hold unreleased work).
The script handles a commit that does not descend from the tip without a force push; also move `stable-X` for the
current major, and only when this commit is on the newest line:

```bash
node scripts/ci/move-channel-branch.mjs stable <merge-commit-sha>
node scripts/ci/move-channel-branch.mjs stable-X <merge-commit-sha>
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

Use this flow when a long-lived branch (`release/4.0`) becomes the next major line on `main`. It
replaces Steps 1, 7, 10 and 11b-11e; Steps 2-6, 8, 9, 11f-11i still apply with the differences noted
here. The version-bump PR targets the long-lived branch (squash, as any PR there); the landing PR then
carries the branch to `main`. The merge, the tag and the publish wait for the user's go.

**a. Cut `release/3.x` first.** Before anything else, from the tip of `main`:

```bash
git branch release/3.x origin/main
git push origin release/3.x
```

The 3.x line keeps its `3.16.0` version, the `3.16` image tag and its own `[Unreleased]` changelog
section. The 3.x line is frozen except for security fixes; a security fix lands there as a twin of its 4.x PR.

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
cut) into `## [4.0.0]`, so the release section is complete and Step 11g's extraction finds it. Once CI is
green on the merge commit, `git tag v4.0.0 && git push origin v4.0.0`.
`docker-publish.yml` then runs `needs: test`, the release-gate build, the fresh smoke, the upgrade smoke
from the 3.16 golden volume, Trivy, pushes `latest`, `4.0.0` and `4.0`, publishes `server.json` with
`mcp-publisher` and creates the GitHub release with generated notes, which Step 11g overwrites.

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
- Do not leave GitHub's auto-generated PR-title list as the final release notes — overwrite the GitHub Release body with the curated `CHANGELOG.md` section (Step 11g)
