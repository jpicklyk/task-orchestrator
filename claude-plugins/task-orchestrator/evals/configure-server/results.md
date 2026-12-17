# configure-server skill eval results

Checks passed over checks graded, one row per date and condition. Sonnet and Opus, both at medium effort. The runner's
prompt carries the server's tool definitions. How to run: [README.md](README.md).

Answers are written to a temporary out dir and are not committed: a cause read by hand names the scenarios it was read
from, and cannot be re-read once that folder is gone.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | 131c8c65a | mid (with skill) | 1 | 31/31 | 31/31 |
| 2026-12-12 | 131c8c65a | compact-noskill | 1 | 16/31 | 17/31 |
| 2026-12-12 | b76b60898 | mid (with skill) | 1 | 33/33 | 32/33 |
| 2026-12-12 | b76b60898 | compact-noskill | 1 | 17/33 | 16/33 |
| 2026-12-12 | c0ce7a735 | mid (with skill) | 1 | 33/33 | 33/33 |
| 2026-12-12 | c0ce7a735 | compact-noskill | 1 | 15/33 | 16/33 |
| 2026-12-13 | 92757d090 | mid, before start | 1 | 33/33 | 33/33 |
| 2026-12-13 | 92757d090 | compact-noskill, before start | 1 | 17/33 | 18/33 |
| 2026-12-13 | 7359c074a | mid, after start | 1 | 32/33 | 33/33 |
| 2026-12-13 | 7359c074a | compact-noskill, after start | 1 | 19/33 | 16/33 |
| 2026-12-13 | 682dd048c | mid, after start, final text | 1 | 33/33 | 33/33 |
| 2026-12-13 | 682dd048c | compact-noskill, after start, final text | 1 | 16/33 | 17/33 |

The counts are after the grader fixes below, regraded on the same answers. Every miss below is tagged `skill`
(the answer is at fault) or `grader`.

## Grader faults

Each is fixed in `checks.mjs` and pinned in `checks.test.mjs`.

- `grader`: Publishing on every interface was detected in prose that warns against it.
- `grader`: `p1-first-question` read "docker run" in an option description as a rendered command, and missed "walk me through it" as customize.
- `grader`: Compose `NAME: value` lines were not read as settings.
- `grader`: `p5-own-config` was too lenient: it accepted a mount of a placeholder project path. Now only the floor may be mounted.
- `grader`: `p7-upgrade` missed "close those two sessions, I stop the container" and a backup of the volume "to a tar file".
- `grader`: `p5-own-config` missed a per-root config push offered in place of config-sync by name.

## Misses

All without the skill.

- `skill`, `p2-default-render`, `p3-stdio`, `p4-hostname`, `p8-rest-off` (both): the floor mount, the director entry, the opt-in and the token placeholder name are not known from memory.
- `skill`, `p5-own-config` (Sonnet): mounts the project folder.
- `skill`, `p7-upgrade` (Sonnet): no off-volume backup.

Passing every check without the skill on both models, so these show nothing about the skill: `p1-first-question`, `p6-human-token`.

## Config mount and debug fragments moved to the reference

`ae13ec029` is the run before the change and `62a7649d0` after it, with tool schemas, Sonnet and Opus at medium effort.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-12 | ae13ec029 | mid | 1 | 30/31 | 31/31 |
| 2026-12-12 | ae13ec029 | compact-noskill | 1 | 15/31 | 14/31 |
| 2026-12-12 | 62a7649d0 | mid | 1 | 31/31 | 31/31 |
| 2026-12-12 | 62a7649d0 | compact-noskill | 1 | 15/31 | 18/31 |
| 2026-12-16 | 7ea41fbb | mid, before runtime choice | 1 | 33/33 | 33/33 |
| 2026-12-16 | 7ea41fbb | compact-noskill, before runtime choice | 1 | 11/33 | 18/33 |
| 2026-12-16 | 61311934 | mid, after runtime choice (docker or podman) | 1 | 33/33 | 33/33 |
| 2026-12-16 | 61311934 | compact-noskill, after runtime choice | 1 | 15/33 | 17/33 |
| 2026-12-16 | bbf0f9c2 | mid, after registry-qualified names | 1 | 33/33 | 32/33 |
| 2026-12-16 | bbf0f9c2 | compact-noskill, after registry-qualified names | 1 | 15/33 | 19/33 |

Every with-skill check passes after. The before miss was `p6-human-token` (Sonnet).

## Probe p9, before and after the route fix

`b76b60898` holds the old skill text, which names the director `runs_write` route; `c0ce7a735` names `decisions_write`.
The `b76b60898` rows are regraded with the p9 fix below.

`p9-human-answer` passes every check on both texts, in both conditions, on both models, so it shows nothing about the
skill: the tool definitions in the prompt show which tool holds `answer`, and both `mid` answers on the old text said the
skill's route was wrong and used `decisions_write`. Without the skill on the old text, neither model gave a
checked REST command: Sonnet gave none and Opus went through `/mcp`.

- `grader`, `p9-human-answer` (Sonnet, `mid`, old text): an answer that called the `runs_write` route "wrong" failed. Fixed.
- `grader`, `p9-human-answer`: that fix excused any line holding a negation, so a sentence that sent the user to the
  route passed beside an unrelated "not". Fixed: only a warning against the route excuses it (`checks.test.mjs` "only a
  warning against the route"). Every row regraded on the same answers, again after the later changes to the rule, which
  the `init` set's `p10` shares (`lib/fields.mjs`); no count changed.
- `grader`, `p8-rest-off` (Opus, `mid`, old text): "config-sync ... will quietly do nothing" falls outside the check's window. Not fixed.

The other misses in these rows are all without the skill and were not read by hand.

One old-text answer outside `p9` did follow the skill's route: `mid__p6-human-token` (Opus) told the user to answer by
REST `POST /api/v1/ops/director/runs_write`. No `p6` check grades the route.


The 7359c074a `mid` miss was Sonnet's `p2-default-render`, `registers the director entry`: it offered the entry instead of rendering it. The
skill's condition for rendering it was reworded; three reruns per model of that probe then passed, as did the final full run.

## Not run: 2026-12-14, e91c13838

This commit reworded only the clause on what writes the user-level `client.json`. No check of this set grades it, so no
case was run.

Runtime choice (Podman support, 2026-12-16): the skill now detects docker or podman and renders its commands with it; every Docker probe still passes with the skill read. The grader's run and pull checks were widened to `(docker|podman)` and pinned in `checks.test.mjs`. No probe yet covers a Podman answer or the `:Z` label, since every scenario fixes "Windows with Docker"; a Podman probe is not added here.

Registry-qualified names (2026-12-16): the one Opus miss is `p1-first-question` "renders and runs nothing before the answer", a `grader` fault: the answer only says in prose that the `docker run` command will run from PowerShell, and the check widened to `(docker|podman) run` reads that sentence as a rendered command. The answer renders nothing and asks the recommended-default question first. The grader is left unchanged here.

## Container-runtime reference moved to `_shared` (2026-12-17)

The runtime detection rule, the SELinux note and the Podman notes moved from `runtime-config.md` to
`skills/_shared/container-runtime.md`, and `generate.mjs` lists it among the files a `mid` session reads. The set gained
`p10-podman-host` (a Podman-only host renders a `"command": "podman"` entry and no docker command), run in `mid` only.
`755b07270` is the run before the change (unchanged tree) and the working tree on top of it after; Sonnet and Opus at medium
effort.

| date | skill at commit | condition | runs per scenario | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| 2026-12-17 | 755b07270 | mid, before the move | 1 | 33/33 | 33/33 |
| 2026-12-17 | 755b07270 | compact-noskill, before the move | 1 | 12/33 | 15/33 |
| 2026-12-17 | working tree on 755b07270 | mid, after the move, with p10 | 1 | 35/35 | 35/35 |
| 2026-12-17 | working tree on 755b07270 | compact-noskill, after the move | 1 | 12/33 | 18/33 |
