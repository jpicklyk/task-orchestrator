### Added

- **Podman can be used as an alternative to Docker.** The scripts under `scripts/` take a `CONTAINER_RUNTIME` variable (`docker` or `podman`), the `configure-server` skill detects the runtime and renders its commands, the director guard allows `podman ps`, and the fleet guide has a Podman section. Only a rootless named volume and a `:ro` bind mount were tested, on Podman 6.2.1; SELinux labels (`:Z`/`:z`), writable bind mounts, restart policy and Quadlet, `podman machine`, `host.containers.internal` and compose are written from Podman's documented behaviour and were not tested.

### Breaking Changes

- **The image no longer declares a `HEALTHCHECK`.** Podman drops a `HEALTHCHECK` from images it builds in its default OCI format, so the image cannot rely on one. The readiness marker is unchanged: check it with `<docker|podman> exec <container> test -f /tmp/mcp-task-orchestrator.ready` instead of `docker inspect ... .State.Health.Status`. Docker users who relied on `docker ps` showing `healthy`, or on compose `condition: service_healthy`, need that exec command as their own probe (for example a compose `healthcheck` running it).
