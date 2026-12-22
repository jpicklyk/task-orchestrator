# Fleet Deployment Guide

For operators running the server over HTTP for several agents, hosts or projects: authentication, environment
variables, health, retention, claims, resource leases and the 3.x upgrade. A single developer running it locally
can skip it: run `/task-orchestrator:start` and ask for a local HTTP server.

---

## `/mcp` Authentication - Read First

With `MCP_TRANSPORT=http` the MCP endpoint is served at `/mcp` (orchestration profile), `/mcp/knowledge` and
`/mcp/director` ([Tool profiles](api-reference.md#tool-profiles)); all three authenticate alike. Over stdio,
`MCP_TOOL_PROFILE` picks the profile.

How `/mcp` establishes its caller is decided at startup from the REST API configuration:

| Deployment | `/mcp` mode | Caller |
|---|---|---|
| `API_ENABLED=true` with `API_AUTH_MODE=bearer` or `jwks` | **Credential** | Every request carries the same `Authorization: Bearer` credential `/api/v1` accepts; the principal is its holder (`api:<id>`). |
| `API_ENABLED=true` with `API_AUTH_MODE=none` + `API_ALLOW_UNAUTHENTICATED=true` | **Local** | Every request is the `local` principal. |
| `API_ENABLED=false` (the default) with `MCP_ALLOW_UNAUTHENTICATED=true` | **Local** | Every request is the `local` principal. |
| `API_ENABLED=false` without the opt-in | startup refused | Startup fails (`MCP_AUTH`) naming `MCP_ALLOW_UNAUTHENTICATED`. |
| stdio | **Local** | The one `local` principal. |

- **Local modes are unauthenticated.** Anyone who can reach the port gets every tool of its profile as the `local`
  principal (admin, unrestricted). Every local session is that one principal, so they share claims and note
  ownership; separating callers needs credentials or seat tokens. The server logs a `SECURITY:` warning at startup.
- **One credential covers both surfaces.** A credential mode on the REST API protects `/mcp` too; `API_AUTH_MODE=none`
  opens both. For a shared or fleet deployment, use a credential mode.
- **Sessions are bound to their principal.** The first request of an MCP session binds its `Mcp-Session-Id` to the
  caller; a request on that session from another principal is `401`. The binding also fixes the scope and capabilities
  of the session, so start a new session to change them. Idle sessions close after
  `MCP_SESSION_IDLE_TIMEOUT_MINUTES`.
- **Director confinement.** A credential with `profile: director` reaches only `/mcp/director` and
  `POST /api/v1/ops/director/{tool}`. The confinement is one-way: put decision authority in a credential's
  capabilities and scope, not in the path.
- **The `Host` allowlist is not authentication.** Every HTTP request is refused `403` unless its `Host` is
  `localhost`, `127.0.0.1`, `[::1]` or listed in `MCP_ALLOWED_HOSTS`. It stops DNS rebinding from a browser, nothing
  else. Reaching the server by a Compose service name, `host.docker.internal`, a LAN name or through a proxy that
  forwards `Host` needs that name in `MCP_ALLOWED_HOSTS`, or every request is `403`.
- **Fence a local mode at the network.** Publish the container port on loopback only (`-p 127.0.0.1:3001:3001`), keep it
  on a private network, or front it with an authenticating proxy.

**Trap: do not set `MCP_HTTP_HOST=127.0.0.1` inside a container.** The default bind is `0.0.0.0` because the runtime's port
publishing must reach the server inside the container; a loopback bind there makes it unreachable even from the host.
Control exposure with the `-p` mapping. `MCP_HTTP_HOST=127.0.0.1` is for a direct JAR run only.

---

## Startup, Readiness, and Health Checks

A failed start exits non-zero with a named reason (for example `DATABASE_INIT`, `SCHEMA_UPDATE`, `UPGRADE_BACKUP`,
`DATA_STEPS`, `TRANSPORT_START`, `MCP_AUTH`), so Docker, Podman, Kubernetes or systemd see a real failure.

- **A broken global config fails startup.** The file at `AGENT_CONFIG_DIR/.taskorchestrator/config.yaml` is parsed
  with the same rules as a push ([config reference](config-reference.md#parse-modes)). An unreadable file, invalid
  YAML, any validation error, a file over 128 KiB, a `project.rootId` that is not a root in this database, or a
  leftover `actor_authentication:` key stops the server before it serves. An absent or empty file is fine.
- **The file is imported at boot.** The server stores the file as a config version and reads only the stored copy, so
  edit the file and restart. Two processes mounting different files onto one volume overwrite each other at each
  boot; use per-root config pushed with the `config` tool instead.
- **Readiness.** Once the database is ready and the transport has bound, the server writes `READINESS_FILE` and
  removes it on every shutdown path, on stdio and HTTP alike. The image declares no `HEALTHCHECK` (Podman drops one
  from images it builds in the default OCI format), so test the file:
  `docker exec <container> test -f /tmp/mcp-task-orchestrator.ready` (`podman exec` under Podman; exit code 0 means
  ready). An orchestrator that wants a probe can run the same command as its own.
- **Slow first boots.** The first start after an upgrade can run migrations, data steps and a one-time compaction
  (about 2 minutes per GB) before the marker appears. On a large database give the readiness probe a long grace period, or the orchestrator
  may restart the container mid-upgrade. Every boot also checks the search indexes; `FTS_INTEGRITY=off` skips that on a
  very large hub.

---

## Running under Podman

Podman is supported as an alternative to Docker: the image, the environment variables and the arguments of every
`docker` command in this guide are the same, so substitute `podman` for `docker`. Four things were tested, on
Podman 6.2.1 rootless on Linux: a named volume is writable by the image user (uid 1001); a `:ro` bind mount of a
world-readable directory is readable by it; a writable bind mount is refused without `:U` and works with it; and the
image runs over HTTP and stdio and keeps its data across a container restart; a 4.0.2 data volume also started under 5.0.0 rootless with no migration to apply and kept its items. Every other item in this section is not tested here; it follows Podman's
documented behaviour, so check it on your host.

- **Volumes and mounts.** A named volume (`-v mcp-task-data:/app/data`) works rootless with the image user, with no
  `--user` or `chown` (tested). A writable bind mount is refused as the image user (permission denied, tested); add `:U`
  (`-v <host-dir>:<container-dir>:U`) and Podman changes the host directory to the image user (tested). Keep the
  database on a named volume.
- **SELinux.** Not tested. Where SELinux is enforcing (Fedora, RHEL), Podman documents that a bind mount needs
  relabelling, and the same applies to a Docker host with SELinux enforcing. Use `:Z` for a mount one container uses
  (`-v "<host-dir>:/project/.taskorchestrator:ro,Z"`) and `:z` for a path several containers share. Do not add either to
  a named volume.
- **Host name.** Not tested. Podman documents `host.containers.internal` as the name a container uses for the host,
  in place of `host.docker.internal`; put it in `MCP_ALLOWED_HOSTS` when a client container reaches the server by that
  name.
- **Restart.** Podman applies `--restart` (for example `--restart unless-stopped`) when a container exits while
  Podman is running (the policy is stored on the container; tested). The `podman-restart.service` user unit exists and is
  disabled by default, so surviving a reboot needs `systemctl --user enable --now podman-restart.service` (the enable
  step is not tested across a real reboot); it restarts the containers that have a restart policy at boot. A user unit
  starts at your first login unless lingering is on, so add `loginctl enable-linger` (check with
  `loginctl show-user $USER -p Linger`) when the server must be up before anyone logs in. Or run the server as a systemd
  user service (a Quadlet `.container` file), also with lingering.
- **Short image names.** Podman refuses a short image name such as `alpine` unless the host has a `registries.conf` that
  lists a search registry; a stock `podman build` of this Dockerfile failed for that reason. The Dockerfile and the
  commands in this guide use registry-qualified names (`docker.io/library/alpine`); do the same in your own.
- **Compose.** Not tested. `podman compose` (or `podman-compose`) is expected to read `docker-compose.yml`. The
  `mem_limit` and `cpus` settings are expected to take effect rootless only when cgroup v2 delegation is configured for
  the user.
- **Windows and macOS.** Not tested. Podman documents that it runs containers in a VM (`podman machine init`, then
  `podman machine start`); that VM mounts host paths differently from Linux, so a bind mount may need a path the
  machine shares.

---

## Logging

Logs are JSON lines on **stderr only**: stdout carries the MCP protocol on stdio. `LOG_LEVEL` sets the level, and
`LOG_FILE` adds a rolling file (put it on the data volume, for example `/app/data/logs/task-orchestrator.log`).

Every MCP call and REST request gets a `reqId`, returned as `meta.reqId` (and the `X-Req-Id` header on REST) and stamped
on its log lines and events. Quote it when reporting a failed call.

There is no metrics endpoint. The `report` tool aggregates the server's own call log and events
([Reporting](reporting.md)); for dashboards or alerting, instrument the clients or a proxy.

---

## Data Retention

A background pruner deletes old rows once at startup and then hourly. Before it deletes call-log rows it folds each
finished day into daily summaries, which keep serving `report` `usage` for old windows.

| Variable | Default | Prunes |
|----------|---------|--------|
| `RETENTION_EVENTS_DAYS` | `180` | Activity events: note writes, dependency changes, claims, leases, seat assignments, rejections |
| `RETENTION_AUDIT_EVENTS_DAYS` | `0` | Audit events: transitions, creates, deletes, config versions, runs, decisions. `0` keeps them forever |
| `RETENTION_LEASE_HISTORY_DAYS` | `365` | Closed resource-lease intervals |
| `RETENTION_CALL_LOG_DAYS` | `90` | Call-log rows already folded into the daily summaries |

`0` keeps that data forever; values are read at startup. Runs, seats and decisions are never pruned. The pruner does
not shrink the database file: to reclaim space after a large first prune, stop the server and compact it as described
under [Database](#database).

---

## REST API Authentication

The credential layer (`API_ENABLED=true`, `API_AUTH_MODE`) authenticates every HTTP caller of `/api/v1/*` and `/mcp*`:
one credential, one principal. The principal (`api:<id>`, or `local` in the unauthenticated modes) owns claims and
notes and is recorded on every write. No request names its own caller. What a caller may do comes from the
credential's `capabilities`, `scope` and `profile`. Two agents sharing one credential are one principal.

### Enabling the REST API

The REST API is off by default. With `API_ENABLED=true`, `API_AUTH_MODE` is required:

```bash
# Bearer mode: static tokens from a YAML secret file
API_ENABLED=true
API_AUTH_MODE=bearer
API_TOKENS_PATH=/run/secrets/api-tokens.yaml
```

```bash
# JWKS mode: JWTs validated against a JWKS endpoint
API_ENABLED=true
API_AUTH_MODE=jwks
API_JWKS_URL=https://auth.example.com/.well-known/jwks.json
API_JWKS_ISSUER=https://auth.example.com
API_JWKS_AUDIENCE=task-orchestrator
API_JWKS_ALGORITHMS=RS256,EdDSA
```

```bash
# Unauthenticated: one local principal, loopback only
API_ENABLED=true
API_AUTH_MODE=none
API_ALLOW_UNAUTHENTICATED=true
```

### REST API env vars

`MCP_ALLOWED_HOSTS` and `MCP_ALLOW_UNAUTHENTICATED` are listed here alongside the REST API vars for convenience, but they are transport-level - they govern `/mcp` too, not just `/api/v1/*`.

| Variable | Required when | Default | Description |
|----------|--------------|---------|-------------|
| `MCP_ALLOWED_HOSTS` | reached via a non-loopback `Host` | *(empty)* | Comma-separated `Host` header allowlist (DNS-rebinding protection — see the read-first callout above), **extending** the always-allowed loopback defaults (`localhost`, `127.0.0.1`, `[::1]`, any port). `host` matches any port; `host:port` matches that port only; bracket IPv6 entries (`[::1]:3001`). Hostname matching is case-insensitive with one trailing dot ignored, but otherwise exact — no subdomains, no `127.0.0.0/8` range, no unbracketed or non-canonical IPv6. An entry with a scheme, path, `@`, or non-digit port is dropped with a startup WARN (it never widens the allowlist). `*` disables the guard entirely (WARN logged; not recommended). Applies to the HTTP transport only — `stdio` never calls the guard. |
| `MCP_ALLOW_UNAUTHENTICATED` | HTTP with the API disabled | `false` | Opt-in that lets `MCP_TRANSPORT=http` start with `API_ENABLED=false`: `/mcp` then serves every caller as the `local` principal, with no credential check. Without it that combination fails startup (`MCP_AUTH`). Parsed strictly (`true`/`1`/`yes` or `false`/`0`/`no`): any other value fails startup. Ignored when the API is enabled (the API's own mode decides) and over stdio. |
| `API_ENABLED` | optional | `false` | Master API switch. Unset or `false` skips all `/api/v1/*` route registration; set `true` to opt in. |
| `API_AUTH_MODE` | API enabled | — | `bearer` or `jwks`. Also accepts `none` when `API_ALLOW_UNAUTHENTICATED=true` (see below). Required. |
| `API_ALLOW_UNAUTHENTICATED` | opting into `none` | `false` | Confirm flag required alongside `API_AUTH_MODE=none`. Ignored with `bearer`/`jwks`. |
| `API_TOKENS_PATH` | bearer mode | `/run/secrets/api-tokens.yaml` | Path to bearer token YAML secret file. |
| `API_JWKS_URL` | jwks mode | — | JWKS endpoint URL. Its host must resolve only to public addresses: the egress guard refuses loopback, link-local, private (RFC 1918), CGNAT, unique-local and other non-public addresses (loopback is admitted only with `API_JWKS_ALLOW_INSECURE_URL=true`), so `host.docker.internal` and Docker-network names are refused. Must be `https`; plaintext `http` is rejected at startup unless the URL's host is loopback (`localhost`, `127.x.x.x`, `::1`) and `API_JWKS_ALLOW_INSECURE_URL=true`. Any other scheme (e.g. `file`, `ftp`), an `http` URL on a non-loopback host, or an unparseable `API_JWKS_ALLOW_INSECURE_URL` value fails startup with `IllegalArgumentException`. |
| `API_JWKS_ALLOW_INSECURE_URL` | opting into plaintext JWKS | `false` | Loopback-only opt-in to fetch `API_JWKS_URL` over plaintext `http`. Evaluated even when `API_JWKS_URL` is `https` (an invalid value still fails startup). |
| `API_JWKS_ISSUER` | jwks mode | — | Expected `iss` claim value in JWTs. |
| `API_JWKS_AUDIENCE` | jwks mode | — | Expected `aud` claim value in JWTs. |
| `API_JWKS_ALGORITHMS` | jwks mode | — | Comma-separated algorithm allowlist (e.g., `RS256,EdDSA`). |
| `API_JWKS_CACHE_TTL_SECONDS` | jwks mode | `300` | JWKS key cache TTL in seconds. |
| `API_JWKS_MAX_STALE_SECONDS` | optional | `max(3600, TTL)` | Oldest a cached key set may be, from its real fetch time, and still be served after a failed refresh. Positive and at least the TTL, else startup fails. Past it the key set is unavailable (`503 unavailable`). |
| `API_JWKS_MAX_TOKEN_LIFETIME_SECONDS` | jwks mode | `86400` | Maximum accepted token lifetime in seconds (24h default). A token is rejected once `exp - now` exceeds this value plus the 60s clock-skew allowance, regardless of `iat`; when `iat` is present, a future-dated `iat` or an `exp - iat` spread beyond the same cap is also rejected. Non-numeric or `<= 0` fails startup. |
| `CORS_ALLOWED_ORIGINS` | browser clients | _(none)_ | Comma-separated allowed origins. Empty = no cross-origin access. |
| `CORS_ALLOWED_METHODS` | CORS enabled | `GET,POST,PATCH,PUT,DELETE,OPTIONS` | Comma-separated methods. |
| `CORS_ALLOWED_HEADERS` | CORS enabled | `Authorization,Content-Type,If-Match,X-Client-Host` | Comma-separated request headers. |
| `CORS_EXPOSE_HEADERS` | CORS enabled | `ETag,Last-Event-ID,Retry-After,X-Req-Id` | Response headers JS may read. `Retry-After` is exposed by default so browser dashboards can read the resource-lease contention backoff hint directly off the `409 resource_unavailable` response of `POST /api/v1/ops/advance` (see Resource Leasing below) without falling back to the `error.retryAfterMs` body field; `X-Req-Id` carries the call's correlation id. |
| `CORS_MAX_AGE_SECONDS` | CORS enabled | `3600` | Preflight cache duration. |
| `API_SSE_BUFFER_SIZE` | SSE in use | `1000` | Last-Event-ID replay window, in event ids (seqs of the durable `events` table): a resume further behind the newest event gets `sync.lost` `buffer_evicted`. `0` = no replay. |
| `API_ALLOW_QUERY_TOKEN_FOR_SSE` | SSE + browser | `false` | Allow `?token=` auth for SSE (browser EventSource workaround). |
| `API_SSE_AUTH_CHECK_INTERVAL_SECONDS` | SSE in use | `30` | Interval for token-expiry checks on open SSE connections. |
| `API_REDACT_NOTE_ATTRIBUTION` | always | `true` | When `true`, non-admin callers see no `actor`/`verification` on notes or on `items_read` `history` entries. |
| `RESOURCE_LEASES_ENFORCED` | always (`EnvBoolean`) | `true` | Deployment-wide kill switch for the resource-lease gate (see Resource Leasing below). `false`/`0`/`no` disable it; `true`/`1`/`yes` or unset leave it on; matching is case-insensitive and trimmed; any other value logs a WARN and enforcement stays on. Disables **acquisition only**; releases always run regardless. Read **once at startup** into the typed `AppConfig` snapshot (restart-required); no runtime code reads the environment. |

### Bearer token secret file

```yaml
version: 1
tokens:
  - id: dashboard-reader
    description: "Read-only dashboard token"
    token_sha256: "e3b0c44298fc1c149afbf4c8996fb924..."  # 64 lowercase hex chars
    capabilities:
      - read
    scope:
      root_ids:
        - "550e8400-e29b-41d4-a716-446655440000"
    expires_at: "2027-01-01T00:00:00Z"   # optional ISO-8601
  - id: admin-token
    token_sha256: "..."
    capabilities:
      - admin
```

`token_sha256` is the SHA-256 of the token's exact bytes, **with no trailing newline**:

```bash
# macOS / Linux / Git Bash
printf '%s' "$TOKEN" | openssl dgst -sha256 | awk '{print $NF}'
```
```powershell
# Windows PowerShell
([System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash(
  [System.Text.Encoding]::UTF8.GetBytes($token))) -replace '-','').ToLower()
```

Trap: `echo "$TOKEN" | ...` and `<<< "$TOKEN"` append a newline, so the digest never matches and every call is `401`.

- `capabilities`: `read`, `write-notes`, `write-items`, `advance`, `manage-dependencies`, `write-config`,
  `write-docs`, `runs`, `decide`, `admin`.
- `kind` (optional, default `service`) is `human`, `agent` or `service`; only a `human` credential can answer a
  `human-only` decision. `profile: director` confines the token to the director paths.
- `scope.root_ids` limits the token to those project roots; omit the key for an unrestricted token (an empty list
  fails startup rather than meaning unrestricted).
- Rotating tokens needs a restart.

### Unauthenticated mode

`API_AUTH_MODE=none` with `API_ALLOW_UNAUTHENTICATED=true` turns authentication off on `/api/v1/*` and `/mcp*`:
every request is the `local` principal. It exists for a single-user server on loopback, so the plugin's `config-sync`
can push config without a token. Publish the port on loopback only (see the trap under
[`/mcp` Authentication](#mcp-authentication---read-first)).

### Client-side config sync

The plugin's `config-sync` hook pushes each project's `.taskorchestrator/config.yaml` and rule files to the server
over the REST API, so per-project config applies without a mount or a restart. It needs the REST API enabled and finds
the server through `TASK_ORCHESTRATOR_API_URL` (or the `client.json` that project setup writes). Against a
bearer or JWKS server it also needs `TASK_ORCHESTRATOR_API_TOKEN`, scoped to the project's root with `read`,
`write-config` and `write-docs`. Without a reachable API it does nothing. Its behaviour is in the plugin's
[hooks README](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/hooks/README.md).

---

## Environment Variable Reference

One row per operator-facing environment variable the server reads. This table is the list of names, not of defaults: each default is in the section named in the right column, or in `AppConfig` where none is. `server.json` lists exactly these names, and a guard test keeps both in step with the source. Client-side `TASK_ORCHESTRATOR_*` variables and refusal-only legacy variables (`USE_FLYWAY`, `DEGRADED_MODE_POLICY`) are deliberately not listed.

| Variable | Documented in |
|----------|---------------|
| `AGENT_CONFIG_DIR` | `AppConfig` (platform/settings) |
| `API_ALLOW_QUERY_TOKEN_FOR_SSE` | [REST API env vars](#rest-api-env-vars) |
| `API_ALLOW_UNAUTHENTICATED` | [REST API env vars](#rest-api-env-vars) |
| `API_AUTH_MODE` | [REST API env vars](#rest-api-env-vars) |
| `API_ENABLED` | [REST API env vars](#rest-api-env-vars) |
| `API_JWKS_ALGORITHMS` | [REST API env vars](#rest-api-env-vars) |
| `API_JWKS_ALLOW_INSECURE_URL` | [REST API env vars](#rest-api-env-vars) |
| `API_JWKS_AUDIENCE` | [REST API env vars](#rest-api-env-vars) |
| `API_JWKS_CACHE_TTL_SECONDS` | [REST API env vars](#rest-api-env-vars) |
| `API_JWKS_ISSUER` | [REST API env vars](#rest-api-env-vars) |
| `API_JWKS_MAX_STALE_SECONDS` | [REST API env vars](#rest-api-env-vars) |
| `API_JWKS_MAX_TOKEN_LIFETIME_SECONDS` | [REST API env vars](#rest-api-env-vars) |
| `API_JWKS_URL` | [REST API env vars](#rest-api-env-vars) |
| `API_REDACT_NOTE_ATTRIBUTION` | [REST API env vars](#rest-api-env-vars) |
| `API_SSE_AUTH_CHECK_INTERVAL_SECONDS` | [REST API env vars](#rest-api-env-vars) |
| `API_SSE_BUFFER_SIZE` | [REST API env vars](#rest-api-env-vars) |
| `API_TOKENS_PATH` | [REST API env vars](#rest-api-env-vars) |
| `CORS_ALLOWED_HEADERS` | [REST API env vars](#rest-api-env-vars) |
| `CORS_ALLOWED_METHODS` | [REST API env vars](#rest-api-env-vars) |
| `CORS_ALLOWED_ORIGINS` | [REST API env vars](#rest-api-env-vars) |
| `CORS_EXPOSE_HEADERS` | [REST API env vars](#rest-api-env-vars) |
| `CORS_MAX_AGE_SECONDS` | [REST API env vars](#rest-api-env-vars) |
| `DATABASE_BUSY_TIMEOUT_MS` | [Database](#database) |
| `DATABASE_MAX_CONNECTIONS` | [Database](#database) |
| `DATABASE_PATH` | [Database](#database) |
| `DB_COMPACT_ON_UPGRADE` | [Startup](#startup-readiness-and-health-checks) |
| `FLYWAY_REPAIR` | [Database](#database) |
| `FTS_INTEGRITY` | [Database](#database) |
| `LOG_FILE` | [Logging](#logging) |
| `LOG_LEVEL` | [Logging](#logging) |
| `MCP_ALLOWED_HOSTS` | [REST API env vars](#rest-api-env-vars) |
| `MCP_ALLOW_UNAUTHENTICATED` | [REST API env vars](#rest-api-env-vars) |
| `MCP_HTTP_HOST` | `AppConfig` (platform/settings) |
| `MCP_HTTP_PORT` | `AppConfig` (platform/settings) |
| `MCP_SERVER_NAME` | `AppConfig` (platform/settings) |
| `MCP_SESSION_IDLE_TIMEOUT_MINUTES` | [Authentication](#mcp-authentication---read-first) |
| `MCP_TOOL_PROFILE` | [Authentication](#mcp-authentication---read-first) |
| `MCP_TRANSPORT` | [Authentication](#mcp-authentication---read-first) |
| `READINESS_FILE` | [Startup, Readiness, and Health Checks](#startup-readiness-and-health-checks) |
| `RESOURCE_LEASES_ENFORCED` | [REST API env vars](#rest-api-env-vars) |
| `RETENTION_AUDIT_EVENTS_DAYS` | [Data Retention](#data-retention) |
| `RETENTION_CALL_LOG_DAYS` | [Data Retention](#data-retention) |
| `RETENTION_EVENTS_DAYS` | [Data Retention](#data-retention) |
| `RETENTION_LEASE_HISTORY_DAYS` | [Data Retention](#data-retention) |
| `SCHEMA_MODE` | [Database](#database) |
| `UPGRADE_BACKUP` | [Database](#database) |

---

## Database

The database is one SQLite file (`DATABASE_PATH`, `/app/data/current-tasks.db` in the image). Flyway migrates it at
startup (`SCHEMA_MODE=migrate`); `SCHEMA_MODE=validate` refuses to start on a pending migration instead, and a
database newer than the binary always refuses to start: upgrade the binary.

- **Migration lock.** The schema phase runs under a lock file `<db>.migrate.lock` beside the database, so concurrent
  boots on one file take turns. A waiter gives up after 300 seconds. Leaving the lock file in place is normal.
- **Topology.** One HTTP server per database file is the recommended shape. Several stdio processes on one file work.
  Stop every 3.x process before upgrading: a 3.x binary does not refuse a newer database.
- **Backups.** Use the sqlite3 `.backup` command, or copy the file with the server stopped (with its `-wal` and `-shm`
  files, or after a checkpoint). Never `VACUUM` or dump and restore without rebuilding the search indexes, which
  silently breaks search.
- **Compacting offline.** With the server stopped, open the file with
  `docker run --rm -v mcp-task-data:/data docker.io/library/alpine:3.20 sh -c "apk add sqlite && sqlite3 /data/current-tasks.db"` (the
  image has no `sqlite3`), run `PRAGMA wal_checkpoint(TRUNCATE);`, `VACUUM;`, then
  `INSERT INTO t(t) VALUES('rebuild');` for each `t` in `work_items_fts_trigram`, `work_items_fts_text`,
  `notes_fts_trigram`, `notes_fts_text`, `documents_fts_trigram` and `documents_fts_text`, then `chown -R 1001:1001 /data`
  and restart. It needs free space of twice the file size in the container's temp directory.
- **Busy timeouts.** `DATABASE_BUSY_TIMEOUT_MS` covers only the startup paths (migration and compaction); raise it when
  several processes may start on one file at once. Requests use an in-process writer lock.
- **Capacity.** SQLite has one writer. One instance serves roughly 50 to 150 polling agents; past that, `unavailable`
  (`shedding`) errors and slow `advance` calls say to partition the work by tree across instances, not to raise
  timeouts.

---

## Identity Configuration

The caller is the principal its credential resolves to: a JWT's `sub` or a token-file id (audited `api:<id>`), or
`local` in a local mode. A bad credential is `401`, an unavailable JWKS key set `503`, and nothing falls back to a
self-reported identity. Whatever your issuer puts in `sub` is stored on every claim and write, so prefer a
pseudonymous id over an email address.

### `actor_authentication` removed in 4.0

The `actor_authentication:` config block, the legacy `auditing:` key and the `DEGRADED_MODE_POLICY` variable are
gone. Any of them, with any value, stops the server at startup naming it. Delete them before upgrading; caller
authentication is configured only with `API_AUTH_MODE` and the `API_JWKS_*` variables.

---

## Rolling Out Claim Mode

A claim leases one item to one principal for a TTL (`advance` `claim`, `heartbeat`, `release`). Claims are optional
and only mean something when callers are distinct principals:

| Stage | Config | Effect |
|---|---|---|
| 0 - Local | `API_AUTH_MODE=none`, or a local `/mcp` mode | Every call is `local`; claims work but cannot separate agents |
| 1 - Issued tokens | `API_AUTH_MODE=bearer` | A token per agent; each claim belongs to `api:<id>` |
| 2 - Verified tokens | `API_AUTH_MODE=jwks` | Agents present JWTs from your identity provider |

A claim placed by one principal can be heartbeated, released or transitioned only by that principal until it
expires, so switch modes when claims have lapsed. The bundled Claude Code plugin does not drive claims; a claim-based
fleet needs its own agent loop.

**Recommended pattern: claim the feature, orchestrate its children.** An agent claims a top-level item and moves its
children with plain `transition` calls. Children never enter the claimable pool, so no other agent grabs the next
child the moment its blocker finishes, and one agent keeps the context of the whole feature. Claiming every item of a
dependent chain separately invites exactly that race.

```
advance claim {select: {tags: ["feature"], role: "queue", includeParents: true}}
  -> transition children with trigger "start", one by one
  -> transition the feature to terminal (this also clears the claim)
```

- **Find and claim in one call.** A `claim` with a `select` picks and claims the top match atomically, so concurrent
  agents each get a different item. `orderBy: "oldest"` drains the queue first in, first out. `includeParents: true`
  is needed to claim an item that has children. `claimed: false` with no `reason` means the queue is empty;
  with a `reason` and `retryAfterMs`, back off and retry.
- **Heartbeat at TTL/2** (the default TTL is 900 seconds), tied to real progress, not a background timer. A JWT that
  expires mid-claim makes the next heartbeat fail, so give tokens a longer life than the heartbeat cadence.
- **Terminal clears the claim.** Completing or cancelling releases it; `release` first is optional.
- **`claim_held`** never names the holder. Pick another item. If one item stays held, `items_read` `context` with its
  `itemId` shows `claimDetail`; an old `originalClaimedAt` with a past `claimExpiresAt` means the holder crashed and the
  item is claimable again. This is the only read that names a holder.
- **One actor per item.** Claims and resource leases are keyed by item: two sessions working inside one item share
  its claim and lease, and the server cannot see them collide. Give each concurrent session its own item.
- **Draining.** Stop handing out work, let claims finish or expire (`items_read` `context` shows `claimSummary`), then
  stop the server. Claim records survive a restart.

---

## JWT Contract

Under `API_AUTH_MODE=jwks` every credential on `/api/v1/*` and `/mcp*` is a JWT:

| Claim | Required | Used for |
|---|---|---|
| `iss` | Yes | Must match `API_JWKS_ISSUER` |
| `aud` | Yes | Must contain `API_JWKS_AUDIENCE` |
| `sub` | Yes | The principal id (`api:<sub>`) |
| `exp` | Yes | Expiry, with 60 seconds of clock skew; also bounded by `API_JWKS_MAX_TOKEN_LIFETIME_SECONDS` |
| `nbf`, `iat` | No | Enforced when present; a future-dated `iat` or an over-long `exp - iat` is rejected |
| `to_kind` | No | `human`, `agent` or `service` |
| `to_scope` | No | `root_ids` and `tags_include`; absent is unrestricted, malformed is rejected |
| `to_capabilities` | No | Capability list; absent is read-only, present but empty, not a list of strings or with no known capability is rejected |

The algorithm must be on `API_JWKS_ALGORITHMS`; `none` and symmetric algorithms are not supported. Tokens minted with
a lifetime over 24 hours are rejected unless `API_JWKS_MAX_TOKEN_LIFETIME_SECONDS` is raised.

### JWKS Source and Egress

`API_JWKS_URL` must be `https` and resolve only to public addresses: `host.docker.internal`, Docker network names,
LAN hosts and other private addresses are refused (plain `http` on loopback is allowed only with
`API_JWKS_ALLOW_INSECURE_URL=true`). Keys are cached for `API_JWKS_CACHE_TTL_SECONDS`; when a refresh fails, the old
set keeps serving until it is older than `API_JWKS_MAX_STALE_SECONDS`, after which every call is `503 unavailable`.
A `401 invalid_token` is a different problem: the token itself (`iss`, `aud`, expiry or algorithm). `GET /api/v1/info`
reports the verifier and the stale bound.

---

## Resource Leasing

A resource lease serializes a shared external resource (a staging slot, a test database, a deploy credential) across
the items that declare it; how to declare one is in
[config-format.md](https://github.com/jpicklyk/task-orchestrator/blob/main/claude-plugins/task-orchestrator/skills/manage-schemas/references/config-format.md). It is
separate from claims: the holder is the **item**, not a principal, and the lease is taken when the item enters `work`
and released when it leaves. Entering `work` while another item holds the key fails `resource_unavailable` with
`retryAfterMs`.

- **TTL.** The default is 3600 seconds, set per key in the registry (`defaultTtlSeconds`) or per declaration
  (`ttlSeconds`), at most 86400. There is no renewal, so size it well past the longest realistic `work` phase: an
  expired lease can be taken by another item while the holder still works.
- **Force release.** A crashed holder keeps its lease until the TTL. Confirm it is dead (`GET /api/v1/resources/leases`
  lists holders; `items_read` `context` on the holder item), then release it with an admin token. There is no MCP
  equivalent, and the holder is not told.

  ```bash
  curl -X DELETE https://orchestrator.internal:3001/api/v1/resources/leases/staging-db \
    -H "Authorization: Bearer <admin-token>"
  ```

- **Kill switch.** `RESOURCE_LEASES_ENFORCED=false` and a restart stop new acquisitions everywhere; releases keep
  working, so nothing is stranded.

---

## Run Budgets and Caps

A run's caps are `attempts_per_seat` and `max_active_seats`, under ceilings set in [`runs:`](config-reference.md#runs-runs).

- An `assign` over the attempt cap pauses the run and raises a high-severity `attempt-cap` decision. A director or
  human answers it: `allow_one` grants one more attempt, `skip_item` drops the item and ends its seat, `stop` closes
  the run. An orchestrator cannot lift its own cap.
- While a run is paused for a limit, a `start` under any of its tokens is refused `run_paused`; a manual pause lets
  in-flight seats finish.
- An `assign` past `max_active_seats` is `run_at_capacity`; retry when a seat ends.
- `runs_read` `get` shows `usage.observedTokens`, the server's own estimate. It enforces nothing. Token and cost
  budgets were removed in 4.0.1: a request that still sends one fails `unknown_parameter`, and a config that still sets
  one loads with a warning.

---

## Upgrading from 3.x

The order of operations for the first 4.0 start on a volume a 3.x server wrote. What changes in the data and the
contract is under "Upgrading from 3.x" in [CHANGELOG.md](https://github.com/jpicklyk/task-orchestrator/blob/main/CHANGELOG.md). `<volume>` is the volume
(`mcp-task-data` in the quick start) and `<name>` a backup name of your choosing.

### 1. Stop every 3.x process

Stop the 3.x container and every client running a 3.x stdio session on the same volume. A 3.x binary does not refuse a
newer database, so one left running can write to a file the migrations are rewriting.

### 2. Back up the whole volume

```bash
docker run --rm -v <volume>:/app/data -v "$(pwd)":/backup docker.io/library/alpine tar czf /backup/<name>.tgz -C /app/data .
docker run --rm -v "$(pwd)":/backup docker.io/library/alpine tar tzf /backup/<name>.tgz
```

On PowerShell write `${PWD}` for `"$(pwd)"`. Keep the archive off the volume: the server's own copy in step 3 sits on
the same volume. Several 4.0 migrations are irreversible, so this archive (or that copy) is the rollback.

### 3. First 4.0 start

Start it detached over HTTP so you can watch readiness. This example uses the unauthenticated local mode, safe only
because the port is on loopback; on a shared host start it the way you will run it.

```bash
docker run -d --name to-4.0 -v <volume>:/app/data -p 127.0.0.1:3001:3001 -e MCP_TRANSPORT=http -e MCP_ALLOW_UNAUTHENTICATED=true ghcr.io/jpicklyk/task-orchestrator:4.0.0
until docker exec to-4.0 test -f /tmp/mcp-task-orchestrator.ready 2>/dev/null; do
  [ "$(docker inspect --format '{{.State.Running}}' to-4.0)" = true ] || { docker logs to-4.0; break; }
  sleep 5
done
```

Before migrating, the server copies the database to `current-tasks.db.pre-4.0.<yyyyMMddTHHmmssZ>.bak` beside it and
verifies the copy (`UPGRADE_BACKUP`, on by default). If it cannot (usually free space: it needs the database plus its
`-wal` file), startup fails as `UPGRADE_BACKUP` before anything changes; fix the cause and start again. The first
start is slow (migrations, data steps, compaction); on a large database allow it several minutes.

### 4. Check the result

```bash
docker run --rm -v <volume>:/app/data docker.io/library/alpine ls -l /app/data
docker logs to-4.0
```

The log names the `.bak` (`Pre-upgrade backup written: ...`). A global config that still carries 3.x plugin sections
boots with warnings, returned as `configWarnings` by `GET /api/v1/info`: move those settings under
`extensions.claude-code`. Delete the `.bak` once the 4.0 volume is accepted; it holds the pre-upgrade data in full,
including any tokens 3.x stored.

### 5. Roll back

Rolling back discards everything 4.0 wrote. A 3.x binary cannot open the migrated file, so restore it first.

```bash
docker stop to-4.0 && docker rm to-4.0
# From the server's copy (remove the 4.0 WAL files so they are not replayed onto the restored file):
docker run --rm -v <volume>:/app/data docker.io/library/alpine sh -c "cd /app/data && rm -f current-tasks.db-wal current-tasks.db-shm && cp <db>.pre-4.0.<yyyyMMddTHHmmssZ>.bak current-tasks.db && chown 1001:1001 current-tasks.db"
# Or from your archive:
docker run --rm -v <volume>:/app/data -v "$(pwd)":/backup docker.io/library/alpine sh -c "find /app/data -mindepth 1 -delete && tar xzf /backup/<name>.tgz -C /app/data"
```

Then start the 3.x image you ran before, by its exact tag (never `latest`, which starts 4.0 again):

```bash
docker run -d --name to-3x -v <volume>:/app/data -p 127.0.0.1:3001:3001 -e MCP_TRANSPORT=http ghcr.io/jpicklyk/task-orchestrator:<3.x-tag>
```

A restore into a new volume needs `chown -R 1001:1001` on the data directory first, because the server runs as uid
1001.
