---
description: Build Docker image and start/redeploy the MCP Task Orchestrator container, reusing the last-used config by default
---

# Deploy to Docker

Build the MCP Task Orchestrator Docker image and start (or redeploy) the detached HTTP container that the active `.mcp.json` connects to. The Dockerfile handles its own Gradle build internally — no local build step needed.

On every deploy the command **detects the current container's settings and defaults to reusing them**, so you never have to re-specify things like `API_AUTH_MODE=none` after the first time. You can always review or change them via the chooser.

**Usage:** `/deploy_to_docker [image-tag] [--build-only] [--run] [--reuse]`

**Default (no flags):** Build the image, detect the existing container's config, then present a **[Reuse / Reconfigure]** chooser. Reuse redeploys with the same settings; Reconfigure walks the REST-mode / config-mount prompts. Matches the active `.mcp.json` (`type: http`, `url: http://localhost:3001/mcp`) — reachable after `/mcp reconnect mcp-task-orchestrator`.

**Arguments:**
- `image-tag` (optional): Docker image tag. Default `task-orchestrator:current`. A bare name like `dev` → `task-orchestrator:dev`.
- `--build-only`: Build the image only; start no container; no prompts.
- `--run` / `--reconfigure`: Build, then go straight to the reconfigure prompts (skip the reuse chooser) — including STDIO/HTTP transport choice.
- `--reuse`: Build, then redeploy with the detected settings **without prompting** (non-interactive redeploy).

**Examples:**
- `/deploy_to_docker` — build, then Reuse-or-Reconfigure chooser
- `/deploy_to_docker --reuse` — rebuild + redeploy identical settings, no prompts
- `/deploy_to_docker --run` — build + full interactive reconfigure
- `/deploy_to_docker --build-only` — build image only

---

## Workflow

### Step 1: Resolve Image Tag
- `TARGET=runtime-current`, default tag `task-orchestrator:current`, data volume `mcp-task-data`.
- A non-`--` tag argument is used as-is; a tag with no `:` gets `task-orchestrator:` prepended; no arg → default.

### Step 2: Build Docker Image
```bash
docker build --target runtime-current -t <image-tag> .
```
Multi-stage build compiles from source — no prior `./gradlew build`.

### Step 3: Verify Image
```bash
docker images | grep task-orchestrator
```
Report image ID and size.

### Step 4: Determine Run Settings (detect → reuse or reconfigure)

**If `--build-only`:** skip to Step 5 — no container.

#### 4a. Detect current settings
Read what the existing container was last started with (this is the source of truth for a redeploy — run it **before** removing the container):
```bash
# REST env + debug
docker inspect mcp-task-orchestrator-http --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null \
  | grep -E 'API_ENABLED|API_AUTH_MODE|API_ALLOW_UNAUTHENTICATED|MCP_ALLOW_UNAUTHENTICATED|UPGRADE_BACKUP|API_TOKENS_PATH|LOG_LEVEL' || echo '(no existing container)'
# config mount present?
docker inspect mcp-task-orchestrator-http --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}' 2>/dev/null \
  | grep -q '/project/.taskorchestrator' && echo 'config-mount: floor' || echo 'config-mount: none'
```
Derive the **REST mode** from the env: `API_ENABLED=false` → **off**; `API_ENABLED=true` + `API_AUTH_MODE=none` → **unauthenticated**; `+ API_AUTH_MODE=bearer` → **bearer**. REST **off** over HTTP also requires `MCP_ALLOW_UNAUTHENTICATED=true`: a detected container with `API_ENABLED=false` but without it is flagged in the summary, because a 4.0 image refuses to start in that combination (`MCP_AUTH`; see [fleet deployment](../../current/docs/fleet-deployment.md)). Reuse then adds the missing flag.

If no container exists, fall back (in order) to: the persisted file `${HOME}/.taskorchestrator/deploy.env` (see 4d); else the **defaults** — HTTP transport, REST **off** (`-e API_ENABLED=false -e MCP_ALLOW_UNAUTHENTICATED=true`), **floor** config mount, loopback `127.0.0.1:3001`, debug off.

Build a one-line `DETECTED` summary, e.g. `HTTP · REST=unauthenticated (local) · config-mount=none · debug=off · 127.0.0.1:3001 · image=task-orchestrator:current`.

#### 4b. Chooser
- **If `--reuse`:** skip prompting — use the detected settings, go to 4d.
- **If `--run`/`--reconfigure`:** skip this chooser, go to 4c.
- **Otherwise (default):** present the detected summary and ask:
```
AskUserQuestion(questions: [{
  question: "Detected config: <DETECTED>. Reuse it, or reconfigure?",
  header: "Deploy config",
  multiSelect: false,
  options: [
    { label: "Reuse detected settings", description: "Redeploy with the settings shown above — no further prompts" },
    { label: "Reconfigure", description: "Choose transport / REST API mode / config mount" }
  ]
}])
```
Reuse → 4d. Reconfigure → 4c.

#### 4c. Reconfigure prompts

**Transport** (ask only on `--run`; the default/reconfigure path assumes **HTTP**, since `.mcp.json` uses HTTP):
```
AskUserQuestion(questions: [{
  question: "Which transport mode?", header: "Transport", multiSelect: false,
  options: [
    { label: "HTTP (Recommended)", description: "Serves /mcp on 127.0.0.1:3001, detached daemon — matches .mcp.json" },
    { label: "STDIO", description: "stdin/stdout, no port; interactive -i run (does not match the http .mcp.json)" }
  ]
}])
```
For **STDIO**, use the legacy interactive run (`docker run --rm -i -v mcp-task-data:/app/data [-v <pwd>/deploy/global-config/.taskorchestrator:/project/.taskorchestrator:ro -e AGENT_CONFIG_DIR=/project] [-e LOG_LEVEL=DEBUG] <image-tag>`) and skip the HTTP questions below.

For **HTTP**, ask:

**REST API mode** — pre-note the detected value as recommended:
```
AskUserQuestion(questions: [{
  question: "REST API mode? (the /api/v1 layer used by config-sync)", header: "REST API", multiSelect: false,
  options: [
    { label: "Off (MCP only)", description: "API_ENABLED=false + MCP_ALLOW_UNAUTHENTICATED=true — the /mcp endpoint only, with no credential check (the opt-in is required or the server will not start). Default for plain local MCP use; loopback-bound ONLY." },
    { label: "Unauthenticated (local)", description: "API_ENABLED=true + API_AUTH_MODE=none + API_ALLOW_UNAUTHENTICATED=true. Token-free config-sync; loopback-bound ONLY." },
    { label: "Bearer (token file)", description: "API_ENABLED=true + API_AUTH_MODE=bearer + a mounted api-tokens.yaml. For authed / shared setups; the same bearer also guards /mcp." }
  ]
}])
```
- If **Bearer**, ask for the host path to the token YAML (via the "Other" free-text answer), e.g. `~/.taskorchestrator-secrets/api-tokens.yaml`.
- If **Unauthenticated**, show this caveat before proceeding:
  > **SECURITY:** unauthenticated REST means anyone who can reach the port can read/write/delete config and data. This is only safe **loopback-bound** (`-p 127.0.0.1:3001:3001`). Never publish the port on `0.0.0.0`. (`/mcp` is already unauthenticated on the same server — this just matches that posture.)

**Config mount:**
```
AskUserQuestion(questions: [{
  question: "Mount the process-schema floor config as the server's global/fallback config?", header: "Config mount", multiSelect: false,
  options: [
    { label: "Floor config (recommended)", description: "Mount ./deploy/global-config/.taskorchestrator read-only as AGENT_CONFIG_DIR — the process-schema floor (agent-observation, session-retrospective, improvement-proposal, container, project, retrospective-trend). Project-specific schemas still flow in per-root via config-sync." },
    { label: "None (multi-project)", description: "No global mount. All schemas — including the process ones — flow in via the config-sync hook into the DB per root." }
  ]
}])
```

**Debug logging:** ask Yes/No (`LOG_LEVEL=DEBUG`).

#### 4d. Persist settings
Write the resolved settings so the next deploy reuses them even if the container is later removed:
```bash
mkdir -p "${HOME}/.taskorchestrator"
cat > "${HOME}/.taskorchestrator/deploy.env" <<EOF
# written by /deploy_to_docker — last-used deploy settings
IMAGE_TAG=<image-tag>
TRANSPORT=http
REST_MODE=<off|unauth|bearer>
TOKENS_HOST_PATH=<host path, bearer only>
CONFIG_MOUNT=<floor|none>
DEBUG=<true|false>
EOF
```

#### 4e. Assemble and run (HTTP)
Stop/remove the existing container (AFTER detection in 4a), then run with the resolved settings.
```bash
docker stop mcp-task-orchestrator-http 2>/dev/null || true
docker rm   mcp-task-orchestrator-http 2>/dev/null || true
```

Base command (compose the REST-mode / config-mount / debug fragments into it):
```
docker run -d --name mcp-task-orchestrator-http --restart unless-stopped \
  -v mcp-task-data:/app/data \
  -e MCP_TRANSPORT=http -e MCP_HTTP_HOST=0.0.0.0 -e MCP_HTTP_PORT=3001 \
  <REST-MODE fragment> <CONFIG-MOUNT fragment> <DEBUG fragment> \
  -p 127.0.0.1:3001:3001 <image-tag>
```

Verify running:
```bash
docker ps --filter name=mcp-task-orchestrator-http --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
docker logs --since 20s mcp-task-orchestrator-http 2>&1 | tail -8
# Wait for the readiness marker (the image has no HEALTHCHECK), at most 3 minutes, stopping early if the container is not running
ready=0
for _ in $(seq 60); do
  docker exec mcp-task-orchestrator-http test -f /tmp/mcp-task-orchestrator.ready 2>/dev/null && { ready=1; echo ready; break; }
  [ "$(docker inspect --format '{{.State.Running}}' mcp-task-orchestrator-http)" = true ] || { echo "container is not running"; docker logs mcp-task-orchestrator-http 2>&1 | tail -20; break; }
  sleep 3
done
[ "$ready" = 1 ] || echo "NOT READY: see the logs above or docker logs mcp-task-orchestrator-http"
```
`.mcp.json` should already hold the HTTP entry (do NOT rename the `mcp-task-orchestrator` key or add a duplicate):
```json
"mcp-task-orchestrator": { "type": "http", "url": "http://localhost:3001/mcp" }
```
In **bearer** mode the entry also carries the token as a header placeholder (never the token itself; Claude Code expands `${...}` from its environment), and the same bearer guards every mount:
```json
"mcp-task-orchestrator": { "type": "http", "url": "http://localhost:3001/mcp", "headers": { "Authorization": "Bearer ${TASK_ORCHESTRATOR_API_TOKEN}" } }
```
The director entry (setup registers it unless `--no-director`; in a project already set up, run `/task-orchestrator:start` and ask for it) points at the director mount; in bearer mode its `headers` carries the separate `${TASK_ORCHESTRATOR_DIRECTOR_TOKEN}` placeholder, not the orchestration entry's:
```json
"mcp-task-orchestrator-director": { "type": "http", "url": "http://localhost:3001/mcp/director" }
```

### Step 5: Summary
Report: image tag + ID; the resolved run config (transport, REST mode, config mount, debug, port); whether settings were reused or reconfigured; and — for HTTP — remind the user to run `/mcp reconnect mcp-task-orchestrator` then `/mcp` to verify. For `--build-only`, note no container was started.

If **unauthenticated** REST was selected, repeat the loopback-only SECURITY caveat in the summary.

---

## Notes
- **Reuse is the default:** detection reads the live container (`docker inspect`) first, then `${HOME}/.taskorchestrator/deploy.env`, then built-in defaults — so a redeploy keeps your last REST mode / mounts unless you Reconfigure.
- **REST API + config-sync:** the `config-sync` SessionStart hook needs the REST API **on** (`Unauthenticated` locally, or `Bearer`) **and** the client-side `TASK_ORCHESTRATOR_API_URL` env var - see the "config-sync" section of `runtime-config.md` for the full requirement and the silent-no-op failure mode. With REST `off`, only `/mcp` is served and config-sync no-ops regardless.
- **No local build needed:** the Dockerfile runs `./gradlew :current:jar` in a builder stage.
- **Persistence:** `mcp-task-data` volume persists the DB across runs.
- **HTTP:** detached (`-d`), `/mcp` served, container `mcp-task-orchestrator-http`, published loopback-only by default.
- **Upgrading a 3.x volume:** a 4.0 image on a volume that holds a 3.x database upgrades it irreversibly. `UPGRADE_BACKUP` (default `true`) first copies the file to `<db name>.pre-4.0.<UTC stamp>.bak` beside it and verifies the copy; `-e UPGRADE_BACKUP=false` skips the copy. Start ONE container for that first boot (a second concurrent first boot can race the copy), and keep a backup off the volume. Details: [fleet deployment, "Upgrading from 3.x"](../../current/docs/fleet-deployment.md).

## Troubleshooting
- **Build fails:** verify the Dockerfile exists at project root; check disk space.
- **Container won't start:** reconfigure with Debug logging; `docker logs mcp-task-orchestrator-http`. With REST **off**, a missing `MCP_ALLOW_UNAUTHENTICATED=true` fails startup as `MCP_AUTH`; a failed pre-upgrade copy (free space, a busy checkpoint, a failed verify, or a file already at the exact stamped name) fails startup as `UPGRADE_BACKUP` before any migration.
- **DB permission errors:** `docker run --rm -v mcp-task-data:/app/data --user root docker.io/library/amazoncorretto:25-al2023-headless chown -R 1001:1001 /app/data`.
- **Config not found:** use a config mount (not None) if you rely on the global fallback config; verify `deploy/global-config/.taskorchestrator/` exists.
