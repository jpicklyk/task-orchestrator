@echo off
setlocal enabledelayedexpansion

REM Container image build script for MCP Task Orchestrator
REM Usage: [set CONTAINER_RUNTIME=docker|podman] scripts\docker-build.bat [tag] [--clean] [--no-cache]
REM   CONTAINER_RUNTIME selects the container runtime (default docker).

if not defined CONTAINER_RUNTIME set CONTAINER_RUNTIME=docker
set IMAGE_TAG=task-orchestrator:dev
set CLEAN=false
set NO_CACHE=

:parse_args
if "%~1"=="" goto :build
if "%~1"=="--clean" (
    set CLEAN=true
    shift
    goto :parse_args
)
if "%~1"=="--no-cache" (
    set NO_CACHE=--no-cache
    shift
    goto :parse_args
)
if "%~1"=="--help" goto :help
if "%~1"=="-h" goto :help
set IMAGE_TAG=%~1
shift
goto :parse_args

:help
echo Usage: scripts\docker-build.bat [tag] [--clean] [--no-cache]
echo.
echo Environment:
echo   CONTAINER_RUNTIME  Container runtime to use: docker or podman (default: docker)
echo.
echo Options:
echo   tag          Image tag (default: task-orchestrator:dev)
echo   --clean      Remove old image before building
echo   --no-cache   Build without layer cache
echo   --help       Show this help message
exit /b 0

:build
if "%CLEAN%"=="true" (
    echo Removing old image...
    %CONTAINER_RUNTIME% rmi %IMAGE_TAG% 2>nul
)

echo Building image: %IMAGE_TAG%
%CONTAINER_RUNTIME% build --target runtime-current %NO_CACHE% -t %IMAGE_TAG% .
if errorlevel 1 (
    echo ERROR: Image build failed for %IMAGE_TAG%
    exit /b 1
)
echo Built: %IMAGE_TAG%

:done
echo.
echo Build complete.
echo Run with: %CONTAINER_RUNTIME% run --rm -i -v mcp-task-data:/app/data %IMAGE_TAG%
