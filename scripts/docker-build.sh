#!/usr/bin/env bash
set -euo pipefail

# Container image build script for MCP Task Orchestrator
# Usage: [CONTAINER_RUNTIME=docker|podman] ./scripts/docker-build.sh [tag] [--clean] [--no-cache]
#   CONTAINER_RUNTIME selects the container runtime (default docker).
#
# Examples:
#   ./scripts/docker-build.sh                          # Build with default tag (task-orchestrator:dev)
#   ./scripts/docker-build.sh task-orchestrator:v3.0   # Build with custom tag
#   ./scripts/docker-build.sh --clean                  # Remove old image first
#   ./scripts/docker-build.sh --no-cache               # Build without build cache

CONTAINER_RUNTIME="${CONTAINER_RUNTIME:-docker}"
TAG="task-orchestrator:dev"
CLEAN=false
NO_CACHE_FLAG=""

for arg in "$@"; do
    case "$arg" in
        --clean)    CLEAN=true ;;
        --no-cache) NO_CACHE_FLAG="--no-cache" ;;
        --help|-h)
            echo "Usage: ./scripts/docker-build.sh [tag] [--clean] [--no-cache]"
            echo ""
            echo "Environment:"
            echo "  CONTAINER_RUNTIME  Container runtime to use: docker or podman (default: docker)"
            echo ""
            echo "Options:"
            echo "  tag          Image tag (default: task-orchestrator:dev)"
            echo "  --clean      Remove old image before building"
            echo "  --no-cache   Build without layer cache"
            echo "  --help       Show this help message"
            exit 0
            ;;
        -*)
            echo "Unknown option: $arg"
            exit 1
            ;;
        *)  TAG="$arg" ;;
    esac
done

if [ "$CLEAN" = true ]; then
    echo "Removing old image..."
    "$CONTAINER_RUNTIME" rmi "${TAG}" 2>/dev/null || true
fi

echo "Building image: ${TAG}"
"$CONTAINER_RUNTIME" build --target runtime-current $NO_CACHE_FLAG -t "${TAG}" .
echo "Built: ${TAG}"

echo ""
echo "Build complete."
echo "Run with: ${CONTAINER_RUNTIME} run --rm -i -v mcp-task-data:/app/data ${TAG}"
