# Container runtime (Docker or Podman)

Commands in the skills that render them write `<runtime>` for the container runtime in use, `docker`
or `podman`: Podman's CLI takes the same arguments for every command a skill renders, so only the program name changes. A skill that renders commands says `<runtime>` where this file applies.

**Detect it; never ask before the recommended default.** The choice lives in the commands the skill renders and in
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

## Podman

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
  `host.docker.internal`. Add it to `MCP_ALLOWED_HOSTS` (see "Host allowlist" in `configure-server/references/runtime-config.md`) when a client container reaches the
  server through it.
- **Restart policy.** Podman applies `--restart unless-stopped` when the container exits while Podman is
  running (the policy is stored on the container; tested). The `podman-restart.service` user unit exists and is disabled
  by default, so surviving a reboot needs `systemctl --user enable --now podman-restart.service` (the enable step is
  not tested across a real reboot), which restarts the containers that have a restart policy at boot; a user unit
  only starts at your first login unless `loginctl enable-linger` is on (`loginctl show-user $USER -p Linger`), so
  enable it when the server must be up with nobody logged in. Or run the server as a systemd user service (a Quadlet `.container` file, or
  `podman generate systemd`) with lingering (`loginctl enable-linger`) so it starts without a login.
- **Compose (not tested).** `podman compose` (a wrapper over an installed compose provider) and `podman-compose` are
  expected to read the same compose file. Resource limits (`mem_limit`, `cpus`) are expected to apply rootless only
  when cgroup v2 delegation is set up for the user.
- **Windows and macOS (not tested).** Podman documents that it runs containers in a VM (`podman machine init`, then
  `podman machine start`); that VM mounts host paths differently from Linux, so a bind mount may need a path the
  machine shares.
- **Short image names.** Podman refuses a short image name such as `alpine` unless the host has a `registries.conf` that
  lists a search registry (the build failed on a stock install for that reason). Write images registry-qualified,
  `docker.io/library/alpine`; the Dockerfile and the commands in the configure-server skill do.
- **No `HEALTHCHECK`.** The image declares none, because Podman drops it from images it builds in the default OCI
  format; readiness is the `exec test -f` check (`configure-server/references/runtime-config.md`, "Readiness wait").
