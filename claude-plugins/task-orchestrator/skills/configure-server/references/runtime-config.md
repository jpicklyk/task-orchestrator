# Runtime Config Catalog

This is the **rendering catalog** for `task-orchestrator:configure-server` (and the fragment source a project deploy
command cites): the exact tuples and caveats to render.

> **Anti-drift note:** this file is cited by `configure-server/SKILL.md`,
> a project deploy command, and a comment in `docker-compose.yml`'s `http-rest`
> profile. If this file is renamed or moved, update all of those citations — grep the repo root for
> `runtime-config.md` and fix every hit (aside from this file's own self-reference).

---

## Container runtime (Docker or Podman)

Commands in this catalog write `<runtime>` for the container runtime in use, `docker`
or `podman`: Podman's CLI takes the same arguments for every command here, so only the program name changes.

**Detect it; never ask before the recommended default.** The choice lives in the commands this skill renders and in
the `"command"` of a stdio `.mcp.json` entry, not in any stored state; each run detects it again:

1. Only one of `docker`, `podman` is on `PATH` (`command -v docker podman`; on PowerShell `Get-Command`): use it.
2. Both are present: use `docker`, unless the user has named Podman.
3. Neither: say so and stop; the image needs a runtime to run in.

Say the choice in one line. Use it for every `run`, `ps`, `logs`, `stop`, `rm`, `exec`, `inspect` and `volume`
command, and as the `"command"` of a stdio `.mcp.json` entry (`"command": "<runtime>"`).

**SELinux (not tested here).** Where SELinux is enforcing (`getenforce` prints `Enforcing`; Fedora and RHEL by
default), Podman documents that a host-path bind mount (`-v <host path>:<container path>`) must be relabelled, and
the same applies to a Docker host with SELinux enforcing. End the mount spec with `:Z` for a mount one container uses
(the config floor of an HTTP container) or `:z` for a path several containers share (the floor of two stdio entries),
for example `-v "<FLOOR_DIR>:/project/.taskorchestrator:ro,Z"` (options are comma-separated after the mode). Add it only to bind
mounts of a host path, never to a named volume, and only when SELinux is enforcing.

### Podman

Four things were tested, on Podman 6.2.1 rootless on Linux: a named volume is writable by the image user (uid 1001); a
`:ro` bind mount of a world-readable host directory (the config floor) is readable by it; a writable bind mount is
refused without `:U` and works with it; and the image runs over HTTP and stdio and keeps its data across a container
restart. Everything else below is not tested here; it follows Podman's documented behaviour, so say so to the user rather than present it as
checked.

- **Rootless is the shape that was tested.** A named volume (`-v mcp-task-data:/app/data`) needs no `--user` or
  `chown`. A writable bind mount is refused as the image user (permission denied, tested); add `:U` to the mount
  (`-v <host path>:<container path>:U`) and Podman changes the host directory to the image user (tested). Prefer a
  named volume for data.
- **Reaching the host from a container (not tested):** Podman documents `host.containers.internal` in place of
  `host.docker.internal`. Add it to `MCP_ALLOWED_HOSTS` (see "Host allowlist") when a client container reaches the
  server through it.
- **Restart policy.** Podman applies `--restart unless-stopped` when the container exits while Podman is
  running (the policy is stored on the container; tested). The `podman-restart.service` user unit exists and is disabled
  by default, so surviving a reboot needs `systemctl --user enable --now podman-restart.service` (the enable step is
  not tested across a real reboot), which restarts the containers that have a restart policy at boot, or run the server as a systemd user service (a Quadlet `.container` file, or
  `podman generate systemd`) with lingering (`loginctl enable-linger`) so it starts without a login.
- **Compose (not tested).** `podman compose` (a wrapper over an installed compose provider) and `podman-compose` are
  expected to read the same compose file. Resource limits (`mem_limit`, `cpus`) are expected to apply rootless only
  when cgroup v2 delegation is set up for the user.
- **Windows and macOS (not tested).** Podman documents that it runs containers in a VM (`podman machine init`, then
  `podman machine start`); that VM mounts host paths differently from Linux, so a bind mount may need a path the
  machine shares.
- **Short image names.** Podman refuses a short image name such as `alpine` unless the host has a `registries.conf` that
  lists a search registry (the build failed on a stock install for that reason). Write images registry-qualified,
  `docker.io/library/alpine`; the Dockerfile and the commands here do.
- **No `HEALTHCHECK`.** The image declares none, because Podman drops it from images it builds in the default OCI
  format; readiness is the `exec test -f` check in "Readiness wait".

---

## The recommended default tuple (new installs)

Localhost + HTTP + REST enabled + no auth. This is the tuple `task-orchestrator:configure-server` renders as the
one-tap default:

```
-e MCP_TRANSPORT=http -e API_ENABLED=true -e API_AUTH_MODE=none -e API_ALLOW_UNAUTHENTICATED=true -p 127.0.0.1:3001:3001 -v "<FLOOR_DIR>:/project/.taskorchestrator:ro" -e AGENT_CONFIG_DIR=/project
```

Plus, on the client side (optional when the MCP server is registered over http(s), since the hooks derive the REST base from that registration; required otherwise - see "Loopback footgun" and "config-sync" below):

```
TASK_ORCHESTRATOR_API_URL=http://localhost:3001
```

`MCP_HTTP_HOST` is **not** part of this tuple — it stays at its image default (`0.0.0.0`). See below.

---

## Config mount and debug fragments

| Choice | Fragment |
|--------|----------|
| Config mount: process-schema floor (recommended) | `-v "<FLOOR_DIR>:/project/.taskorchestrator:ro" -e AGENT_CONFIG_DIR=/project` |
| Config mount: none | *(omit both)* |
| Debug logging on | `-e LOG_LEVEL=DEBUG` |

**No-mount warning** (render it whenever no config is mounted): with no server config a depth-0 create, and any
root with no config of its own, accepts every type schema-free, so a project anchor can auto-complete and
retrospective and proposal items have no required notes. A root with a pushed config is still type-checked
against its own declared types.

Never mount a project's own `.taskorchestrator` as a fallback: a mounted file that carries `project.rootId` is
imported into that root, not the server scope, and startup fails when the database has no such root. Project
config reaches the server through config-sync, never the mount.

---

## REST-mode env tuples (full, copy-paste)

**Off** (MCP only, no REST):
```
-e API_ENABLED=false -e MCP_ALLOW_UNAUTHENTICATED=true
```
With the API off, `/mcp` has no credential check, so `MCP_ALLOW_UNAUTHENTICATED=true` is required to start
an HTTP server at all (startup fails as `MCP_AUTH` without it); every caller is then the `local`
principal. Stdio needs no opt-in. Render the loopback SECURITY caveat below and publish only
`-p 127.0.0.1:3001:3001`.

**Unauthenticated (recommended for single-developer local use):**
```
-e API_ENABLED=true -e API_AUTH_MODE=none -e API_ALLOW_UNAUTHENTICATED=true
```
Both keys are required together — `API_AUTH_MODE=none` alone
still fails startup; `API_ALLOW_UNAUTHENTICATED=true` alone (with `bearer`/`jwks`) is silently ignored.

**Bearer (token file)** (file format: "Token file" below):
```
-e API_ENABLED=true -e API_AUTH_MODE=bearer -e API_TOKENS_PATH=/run/secrets/api-tokens.yaml \
-v <host-path-to-api-tokens.yaml>:/run/secrets/api-tokens.yaml:ro
```
In bearer (and jwks) mode the same
credential guards `/mcp`, `/mcp/knowledge` and `/mcp/director`, so the client sends it as an
`Authorization` header (see ".mcp.json shapes").

### Token file

```yaml
version: 1
tokens:
  - id: <name>
    token_sha256: "<64 lowercase hex chars>"
    kind: agent                  # human | agent | service (default service)
    profile: director            # optional: confines the token to the director paths
    capabilities: [read]
    scope:
      root_ids: ["<depth-0 root uuid>"]   # optional; omit for unrestricted, never []
    expires_at: "2027-01-01T00:00:00Z"   # optional
```

Capabilities: `read`, `write-notes`, `write-items`, `advance`, `manage-dependencies`, `write-config`, `write-docs`,
`runs`, `decide`, `admin`. Only `kind: human` answers a `human-only` decision class. Rotating tokens needs a restart.

`token_sha256` is the SHA-256 of the token's exact bytes with no trailing newline (`echo` and `<<<` add one, and
every call then fails `401`):

```bash
printf '%s' "$TOKEN" | openssl dgst -sha256 | awk '{print $NF}'
```
```powershell
([System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash(
  [System.Text.Encoding]::UTF8.GetBytes($token))) -replace '-','').ToLower()
```

---

## Loopback footgun (must always be rendered alongside unauthenticated REST)

> **SECURITY:** unauthenticated REST means anyone who can reach the port has full read/write/delete
> access to every item, note, and per-root config — identical to the existing `/mcp` exposure. This
> is only safe when the port is **published loopback-only**.

**The safety mechanism is the container runtime's port-publish mapping, not the server bind:**

- Render `-p 127.0.0.1:3001:3001` — this is what makes the port unreachable from outside the host.
- **Leave `MCP_HTTP_HOST=0.0.0.0` alone.** The container must bind all interfaces *inside* its own
  network namespace for the runtime's port-publish mechanism to reach it at all — that bind is internal to
  the container and is not the same thing as host-network exposure. Setting `MCP_HTTP_HOST=127.0.0.1`
  binds loopback *inside the container's own namespace*, which breaks the port-forwarding path from the
  host and makes the server unreachable even via `127.0.0.1:3001` on the host. This has bitten people
  who "hardened" the wrong knob — don't repeat it.
- Never publish with `-p 3001:3001` (all interfaces) when REST is unauthenticated.

---

## Host allowlist (MCP_ALLOWED_HOSTS)

**When it is needed:** the server rejects any non-loopback `Host` header on `/mcp`, `/api/v1/*` and
`/.well-known` with a 403 (Setup-phase `HostAllowlistPlugin`, HTTP transport only — stdio never
installs the guard). Render this fragment whenever the user, client, or a proxy in front of the
server will reach it by any name other than `localhost` / `127.0.0.1` / `[::1]` — those three always
match, on any port, with no config needed.

**Format:** CSV, extending (never replacing) the always-on loopback defaults. A bare `host` entry
matches any port; `host:port` matches only that port; bracket IPv6 entries. Matching ignores case and
one trailing dot, otherwise it is exact — no subdomains, no CIDR ranges. An entry with a scheme, path, `@` or
non-digit port is dropped with a startup WARN and never widens the allowlist; `*` disables the guard with a WARN —
never render `*`.

**Examples:**

1. **docker-compose:** an agent container reaching the server at `http://task-orchestrator:3001`
   needs `-e MCP_ALLOWED_HOSTS=task-orchestrator`. A devcontainer reaching the host needs
   `-e MCP_ALLOWED_HOSTS=host.docker.internal` (`host.containers.internal` under Podman).
2. **LAN:** `-e MCP_ALLOWED_HOSTS=tohost.lan`, with the port published beyond loopback. This is ONLY
   safe with bearer or jwks auth — see the loopback footgun above; a non-loopback publish with
   unauthenticated REST is never safe regardless of the Host allowlist.
3. **Reverse proxy:** if the proxy forwards the original Host (e.g. nginx
   `proxy_set_header Host $host`), add the public name, e.g. `-e MCP_ALLOWED_HOSTS=tasks.example.com`.
   Alternatively, have the proxy send `Host: localhost:3001` and skip the env var entirely.

**Symptoms of a missing entry:** an HTTP `403` with the `forbidden` error envelope (`scope: host`,
message "Host header not in the allowed list. Configure MCP_ALLOWED_HOSTS to permit additional
hosts.") on `/mcp`, `/api/v1/*` and `/.well-known` alike. This check runs before authentication, so it fires regardless of
`API_AUTH_MODE`. It also silently breaks `config-sync` and the phase-guard hook when
`TASK_ORCHESTRATOR_API_URL` uses a non-allowed name — both fail open/no-op rather than surfacing this
403 directly, so a non-loopback client-side URL is a first thing to check.

**Hard rules:**
- Never render `MCP_ALLOWED_HOSTS=*` — it disables the guard entirely.
- Allowing a non-loopback name does NOT make unauthenticated REST safe. The loopback footgun rule
  above still holds unconditionally: unauthenticated mode always uses `-p 127.0.0.1:3001:3001`, and
  any non-loopback access implies bearer or jwks auth.

---

## config-sync — the easy way to silently no-op it

`config-sync` (`config-sync.mjs`, run at SessionStart and again mid-session via a `FileChanged` hook
when the workspace config.yaml changes) pushes this workspace's
`.taskorchestrator/config.yaml` into the server's per-root config store over the REST API. It requires,
on the **client side** (the environment the Claude Code session itself runs in — not the container):

```
TASK_ORCHESTRATOR_API_URL=http://localhost:3001
TASK_ORCHESTRATOR_API_TOKEN=<token>   # bearer mode only; omit entirely for unauthenticated mode
```

Verified in `config-sync.mjs` (the `TASK_ORCHESTRATOR_API_URL` guard in `main()`): the hook no-ops, with no error and no log, when no API URL resolves. The order is `TASK_ORCHESTRATOR_API_URL`, then `apiUrl` in a project-level `client.json` beside the located config, or in the main checkout for a linked worktree (honoured only as a bare loopback origin: host `localhost`, `127.0.0.0/8` or `[::1]`, with no path, query or fragment), then the origin of the orchestrator's http(s) MCP registration (local `~/.claude.json` project entry, then `.mcp.json` - loopback only - then user `~/.claude.json`), then `apiUrl` in the user-level `client.json` (unrestricted). The env var is therefore optional when the MCP server is registered over http(s). There is no visible symptom other than
per-project config never showing up server-side. **Render this env var alongside the HTTP+REST
`<runtime> run` command unless the MCP server is registered over http(s) at a loopback URL in `.mcp.json` (or at any URL in `~/.claude.json`), in which case the hooks derive it** - it is easy to forget because it's set outside the container, not inside it.

config-sync also requires the located config (project-level or user-level `.taskorchestrator/config.yaml`) to carry a `project.rootId` (project-scoping) — without it, the hook has no root to push to and no-ops even with
the API URL set. See `manage-schemas/references/config-format.md` → "Project Scoping" (owned by
`manage-schemas`, out of scope here — mention only, don't duplicate).

---

## Windows / MSYS path caveat

Run the `<runtime> run` command (HTTP or STDIO) via **PowerShell**, using `${PWD}` for volume paths — not
the Bash tool / Git Bash. MSYS rewrites a leading slash in arguments like `-e AGENT_CONFIG_DIR=/project`
and in mount specs (`:/app/data`, `:/project/...`), silently breaking the container's env/mounts. This
does not affect `<runtime> build`, `inspect`, `logs`, or `stop`/`rm` — only `<runtime> run`
invocations that pass `/`-rooted values as `-e`/`-v` arguments.

---

## `.mcp.json` shapes (do not conflate)

**STDIO** — args array:
```json
{
  "mcpServers": {
    "mcp-task-orchestrator": {
      "command": "<runtime>",
      "args": ["run", "--rm", "-i", "-v", "mcp-task-data:/app/data", "ghcr.io/jpicklyk/task-orchestrator:latest"]
    }
  }
}
```

**HTTP** — `type: http` entry, no args array:
```json
{
  "mcpServers": {
    "mcp-task-orchestrator": {
      "type": "http",
      "url": "http://localhost:3001/mcp"
    }
  }
}
```

**HTTP, bearer or jwks mode** — the same entry plus a `headers` object. Write the placeholder, never the
token; Claude Code expands `${...}` from its environment:
```json
{
  "mcpServers": {
    "mcp-task-orchestrator": {
      "type": "http",
      "url": "http://localhost:3001/mcp",
      "headers": {"Authorization": "Bearer ${TASK_ORCHESTRATOR_API_TOKEN}"}
    }
  }
}
```

**Director entry** (`task-orchestrator:init` registers it unless `--no-director`; the key must contain `task-orchestrator`). HTTP serves the
director profile at `/mcp/director`; in bearer mode add the `headers` object with its own placeholder (no
nested fallback to the agents' token; see the "Director credential" block of `configure-server/SKILL.md`):
```json
{
  "mcpServers": {
    "mcp-task-orchestrator-director": {
      "type": "http",
      "url": "http://localhost:3001/mcp/director",
      "headers": {"Authorization": "Bearer ${TASK_ORCHESTRATOR_DIRECTOR_TOKEN}"}
    }
  }
}
```

Over stdio the director profile is a second entry with `MCP_TOOL_PROFILE=director` before the image:
```json
{
  "mcpServers": {
    "mcp-task-orchestrator-director": {
      "command": "<runtime>",
      "args": ["run", "--rm", "-i", "-v", "mcp-task-data:/app/data", "-e", "MCP_TOOL_PROFILE=director", "ghcr.io/jpicklyk/task-orchestrator:latest"]
    }
  }
}
```
For a non-container command (JAR, local binary), copy the entry and set `"env": {"MCP_TOOL_PROFILE": "director"}` instead. Both stdio processes share the volume and act as the one `local` principal. On the first 4.0 start over a 3.x volume, run one process only (start the orchestration entry alone, then add the director): a second concurrent first boot waits on the migration lock for up to its timeout and can fail the schema update on a large database.

---

## Upgrading a 3.x volume

Do these before the first 4.0 boot: (1) stop every 3.x process that uses the volume, stdio sessions included;
(2) back up the whole volume off-volume (the `.bak` below sits on the same volume).

The first 4.0 boot of a 3.x volume (schema version 17 or lower) first copies the database to
`<db name>.pre-4.0.<UTC stamp>.bak` beside it and verifies the copy (`UPGRADE_BACKUP`, default true), then
migrates. Start exactly ONE container for that first boot: the copy runs under the migration lock, so a second
concurrent boot does not race it, but it waits up to the lock timeout and can fail the schema update on a large
database. The order is the "Step 0 - Upgrading from 3.x" flow of `configure-server/SKILL.md`; the commands follow.
`<volume>` is the volume, `<name>` a backup name.

Back up off-volume (on PowerShell write `${PWD}` for `"$(pwd)"`):

```bash
<runtime> run --rm -v <volume>:/app/data -v "$(pwd)":/backup docker.io/library/alpine tar czf /backup/<name>.tgz -C /app/data .
```

Check after the first boot: the log names the `.bak` (`Pre-upgrade backup written: ...`); a global config with 3.x
plugin sections boots with `configWarnings` in `GET /api/v1/info` (move them under `extensions.claude-code`). If the
copy cannot be written (usually free space: database plus its `-wal`), startup fails as `UPGRADE_BACKUP` before
anything changes. Delete the `.bak` once the 4.0 volume is accepted: it holds the pre-upgrade data in full.

Roll back (discards everything 4.0 wrote), then start the exact 3.x tag that ran before, never `latest`:

```bash
<runtime> stop <container> && <runtime> rm <container>
# from the server's copy:
<runtime> run --rm -v <volume>:/app/data docker.io/library/alpine sh -c "cd /app/data && rm -f current-tasks.db-wal current-tasks.db-shm && cp <db>.pre-4.0.<stamp>.bak current-tasks.db && chown 1001:1001 current-tasks.db"
# or from the archive:
<runtime> run --rm -v <volume>:/app/data -v "$(pwd)":/backup docker.io/library/alpine sh -c "find /app/data -mindepth 1 -delete && tar xzf /backup/<name>.tgz -C /app/data"
```

---

## Readiness wait

Wait until the server is ready instead of reading the last seconds of the log. The server writes a marker file
once the database is ready and the transport is serving, on stdio and HTTP alike, and removes it on every
shutdown path; the image has no `HEALTHCHECK`, so test the file. A first boot over an old database is slow, so give
the loop as long as the database needs (minutes for a large one):

```bash
until <runtime> exec <container> test -f /tmp/mcp-task-orchestrator.ready 2>/dev/null; do
  [ "$(<runtime> inspect --format '{{.State.Running}}' <container>)" = true ] || { <runtime> logs <container>; break; }
  sleep 5
done
```

The path is the `READINESS_FILE` default; use the container's own value if it was changed. A stdio
container (`--rm -i`) has no name to exec into; a failed start shows in the client, so there is nothing to wait for.
