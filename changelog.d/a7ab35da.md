### Added

- **Podman works as an alternative to Docker.** The scripts under `scripts/` take a `CONTAINER_RUNTIME` variable (`docker` or `podman`), the `configure-server` skill picks the runtime and renders its commands, mounts get `:Z` where SELinux is enforcing, the director guard allows `podman ps`, and the fleet guide has a Podman section. Rootless named volumes and `:ro` bind mounts were verified on Podman 6.2.1; compose was not.

### Changed

- **The image no longer declares a `HEALTHCHECK`.** Podman drops it from OCI-format builds, so it never worked there. The readiness marker is unchanged: check it with `<docker|podman> exec <container> test -f /tmp/mcp-task-orchestrator.ready` instead of `docker inspect ... .State.Health.Status`. An orchestrator that used the image health status needs its own probe running that command.
