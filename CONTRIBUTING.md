# Contributing to MCP Task Orchestrator

Thank you for your interest in contributing to MCP Task Orchestrator! This guide will help you get started with contributing to the project.

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Getting Started](#getting-started)
- [Development Workflow](#development-workflow)
- [Contribution Guidelines](#contribution-guidelines)
- [Testing](#testing)
- [Documentation](#documentation)
- [Pull Request Process](#pull-request-process)

## Code of Conduct

This project is governed by our [Code of Conduct](CODE_OF_CONDUCT.md). By participating, you are expected to uphold it.

## Getting Started

### Prerequisites

- **JDK 21** - The Gradle toolchain is pinned to 21 (Gradle can download it if absent)
- **Gradle** - Build system (included via wrapper)
- **Docker or Podman** - Required for running the MCP server
- **Git** - Version control
- **Claude Code** (recommended) - For the full development experience with skills and hooks

### Setup Development Environment

1. **Fork and clone the repository**:
   ```bash
   git clone https://github.com/YOUR_USERNAME/task-orchestrator.git
   cd task-orchestrator
   ```

2. **Build the project**:
   ```bash
   ./gradlew build
   ```

3. **Run tests**:
   ```bash
   ./gradlew test
   ```

4. **Build the dev container image**:
   ```bash
   ./scripts/docker-build.sh
   ```
   Under Podman, run `CONTAINER_RUNTIME=podman ./scripts/docker-build.sh`.

### Technical Stack

- **Kotlin** with Coroutines
- **SQLite + Exposed ORM** with FTS5 full-text search
- **Flyway** versioned schema migrations
- **MCP Kotlin SDK** with STDIO and Streamable HTTP transports
- **Ktor** for the REST API and SSE
- **JUnit 5** tests
- **Docker** or **Podman** images for deployment

### Running Without a Container

`./gradlew :current:jar` builds a fat JAR, `current/build/libs/mcp-task-orchestrator-current-*.jar`. Run it with `java -jar`; the [Dockerfile](Dockerfile) `CMD` shows the JVM flags the image uses.

### Claude Code Setup

When you clone this repository, plugin discovery is pre-configured for development, and you add your own dev MCP server entry:

- **Plugin auto-discovery**: The `.claude-plugin/marketplace.json` at the repo root is automatically discovered by Claude Code. Install the plugin via `/plugin` and it provides skills, hooks, and an orchestration context — without bundling an MCP server (developers run their own).

- **Dev MCP server**: `.mcp.json` is git-ignored, so create your own at the repo root pointing at the locally built image (`task-orchestrator:dev`), for example (use `"podman"` as the command under Podman):

  ```json
  {
    "mcpServers": {
      "mcp-task-orchestrator": {
        "command": "docker",
        "args": ["run", "--rm", "-i", "-v", "mcp-task-data:/app/data", "task-orchestrator:dev"]
      }
    }
  }
  ```

  Claude Code reads it automatically on startup.

After building the dev image and installing the plugin, restart Claude Code. The MCP server will start automatically with your local build, and all skills and hooks will be active.

See [design/](design/README.md) for architecture and decisions, and [repo-architecture](.claude/skills/repo-architecture/SKILL.md) for the guard rules and config traps.

## Development Workflow

### Branching Strategy

- **`main`** - Production-ready code, protected branch
- **`feature/*`** - New features (e.g., `feature/add-export-tool`)
- **`fix/*`** - Bug fixes (e.g., `fix/dependency-validation`)
- **`docs/*`** - Documentation updates (e.g., `docs/api-reference-update`)

### Commit Message Format

We follow **conventional commits** style:

```
<type>(<scope>): <subject>

<body>

<footer>
```

**Types**:
- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `test`: Adding or updating tests
- `refactor`: Code refactoring
- `perf`: Performance improvements
- `chore`: Build process or auxiliary tool changes

**Examples**:
```
feat(tools): add items_read next select for work prioritization

Implements ranked pick-up candidates based on priority and complexity.
Filters out blocked and claimed items automatically.

Closes #42
```

```
fix(dependencies): prevent circular dependency creation

Add cycle detection in the deps_write create op to prevent infinite loops.

Fixes #53
```

## Contribution Guidelines

### What to Contribute

**We welcome contributions for**:
- New MCP tools for task management workflows
- Bug fixes and error handling improvements
- Documentation improvements and examples
- Performance optimizations
- Test coverage improvements
- Templates for common workflows

**Before starting large features**:
- Open an issue to discuss the feature
- Wait for maintainer feedback
- Ensure alignment with project goals

### Code Style

**Kotlin Code**:
- Follow standard Kotlin conventions
- Use meaningful variable and function names
- Add KDoc comments for public APIs
- Keep functions focused and small
- Handlers receive collaborators through their slice's tool-services holder (`env`, built from the one `ToolExecutionContext` in `ToolServiceRegistry`); do not construct services inline

**Architecture**:
- The server is laid out slice first: one package per capability, beside the shared model (`model/`), the platform (`platform/`) and the host (`server/`); the terms are in [GLOSSARY.md](GLOSSARY.md). Inside a slice, dependencies point inward (see below for enforcement)
- The shared model stays framework-agnostic
- Use repository pattern for data access
- A tool is a `ToolSpec` of selects or ops registered in `buildToolSpecs()` (`server/tool/ToolRegistry.kt`); its request classes live in its slice (the top package, `<slice>/internal/app/` or the op file) and its selects and ops in `<slice>/internal/wire/`, contributed to the registry through `<Slice>Tools`, for example `DependencyTools`
- The layout is enforced by `current/src/test/kotlin/.../architecture/SliceArchitectureTest.kt` (Konsist), whose rules are listed in `SliceRules.kt` beside it. There is no baseline: any violation fails the test. Fix the reference or move the shared type down

### Adding New Tools

See the `add-component` skill (`.claude/skills/add-component/SKILL.md`) for the full step-by-step checklist, including the tool-documentation single-source policy.

**Summary**:
- [ ] Write the request class with `@Doc` on every field (in its slice: the top package, `internal/app/` or the op file)
- [ ] Add one select/op file with its name, `doc`, profile, capability and `errors` (`<slice>/internal/wire/`)
- [ ] Return `Outcome` values from the handler (domain errors, never exceptions, for expected failures)
- [ ] Register the select/op in its tool, and a new tool in `buildToolSpecs()` (`server/tool/ToolRegistry.kt`)
- [ ] Run `./gradlew :current:regenerateToolGoldens` and `./gradlew :current:regenerateApiReference`, and commit both outputs
- [ ] Add parity scenarios (happy path and scope-forbidden) and focused tests (failure cases and edge cases)
- [ ] Write the behavior prose in `current/docs/api-reference.md` (the field tables are generated)

### Creating Custom Skills

Skills are lightweight AI behaviors that coordinate 2-5 tool calls efficiently (300-600 tokens vs 1500-3000 for subagents).

Skills live in the plugin at `claude-plugins/task-orchestrator/skills/`; the engineering method skills live in `claude-plugins/task-orchestrator-engineering/skills/`.

**Creation Methods**:

1. **Manual Creation** - For full control:
   ```markdown
   ---
   name: My Skill
   description: Brief description (under 200 chars, include when to use)
   allowed-tools: tool1, tool2, tool3
   ---

   # My Skill

   [Implementation with workflows]
   ```

**Skill Structure**:
```
.claude/skills/my-skill/
├── SKILL.md           # Core workflows (required, always loaded)
├── examples.md        # Usage examples (loaded on demand)
├── reference.md       # Tool details (loaded on demand)
└── templates/         # Reusable patterns (optional)
```

**Best Practices**:
- ✅ Specific descriptions: "Coordinate feature workflows" not "Manage features"
- ✅ Clear trigger phrases: Document exactly when Claude should invoke
- ✅ Minimal tool sets: Only include tools actually needed
- ✅ Progressive disclosure: Core workflows in SKILL.md, details in supporting files
- ✅ Concrete examples: Show real usage patterns with expected outputs

**Testing**:
1. Restart Claude Code to load your Skill
2. Test with natural language: "Use [Skill Name] to..."
3. Verify activation with: "What Skills do you have available?"

**When to Create Skills**:
- Repetitive coordination patterns (2-5 tool calls)
- Workflow shortcuts you use frequently
- Domain-specific coordination logic
- NOT for complex reasoning or code generation (use subagents)

---

### Creating Custom Hooks

Hooks are command scripts (the plugin's are Node `.mjs` files) that execute automatically when events occur (0 tokens - no LLM calls).

Hooks live in the plugin at `claude-plugins/task-orchestrator/hooks/`.

**Creation Methods**:

1. **Manual Creation** - For full control:
   ```bash
   #!/bin/bash
   # Read JSON input from stdin
   INPUT=$(cat)

   # Extract fields using jq
   FIELD=$(echo "$INPUT" | jq -r '.tool_input.field_name')

   # Defensive check
   if [ "$FIELD" != "expected_value" ]; then
     exit 0
   fi

   # Perform action
   cd "$CLAUDE_PROJECT_DIR"
   # ... your automation logic ...

   echo "✓ Hook completed successfully"
   exit 0
   ```

**Hook Configuration** (`.claude/settings.local.json`):
```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "mcp__mcp-task-orchestrator__advance",
        "hooks": [
          {
            "type": "command",
            "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/your-hook.sh",
            "timeout": 30
          }
        ]
      }
    ]
  }
}
```

**Best Practices**:
- ✅ Start simple: Begin with logging/metrics before blocking hooks
- ✅ Be defensive: Always validate conditions before acting
- ✅ Handle errors gracefully: Don't break Claude's workflow
- ✅ Keep hooks fast: Long-running hooks slow down Claude (use timeouts)
- ✅ Test thoroughly: Test with sample JSON, edge cases, missing dependencies

**Exit Codes**:
- `0`: Success (allow operation to proceed)
- `1`: Error (unexpected failure, allow operation for safety)
- `2`: Block operation (quality gate failed, operation prevented)

**When to Create Hooks**:
- Side effects (git commit, run tests, send notification)
- Quality gates (block operations that fail validation)
- Metrics tracking (log events, measure performance)
- External integration (update Jira, call webhooks)
- NOT for reasoning or decisions (use Skills or Subagents)

**Testing**:
```bash
# Test with sample input
echo '{"tool_input": {"ops": [{"op": "transition", "itemId": "a3f28c01", "trigger": "complete"}]}}' | \
  .claude/hooks/your-hook.sh

# Check output for errors
```

---

### Database Changes

For schema changes, follow the migration checklist in [.claude/skills/add-component/SKILL.md](.claude/skills/add-component/SKILL.md).

**Production migrations** (Flyway):
1. Create file: `current/src/main/resources/db/migration/sqlite/V{N}__{Description}.sql`
2. Use sequential numbering
3. Follow SQLite patterns
4. Include rollback instructions in comments
5. Test migration on clean database

## Testing

### Running Tests

```bash
# All tests
./gradlew :current:test

# Specific test class
./gradlew :current:test --tests "ItemsReadNextTest"

# Migration tests
./gradlew :current:test --tests "*migration*"
```

### Serial (timing-sensitive) tests

Tests that assert wall-clock bounds or deliberately spin CPU threads are tagged `@Tag("serial")`.
The `test` task runs in parallel forks and excludes that tag; the `serialTest` task runs only the
tagged tests, alone in a single fork, and `test` is finalized by it so `./gradlew :current:test` still
covers them. Tag a test when its time bound leaves less than about 1.5 s or 3x headroom over its
typical duration, or when it pins CPU. To run one directly use
`./gradlew :current:serialTest --tests "<pattern>"`; plain `:current:test --tests` will not find it
(and skips `serialTest` entirely).

### Test Guidelines

- Write tests for all new functionality
- Cover the happy path, failure/error cases, and edge cases — there is no coverage-percentage
  target or coverage-reporting tool (JaCoCo/Kover) configured in this project
- Use descriptive test names that explain what's being tested
- Test both success and error cases
- Mock external dependencies using MockK
- Repository and route tests run on a real, file-backed SQLite database through the shared fixture
  `SqliteTestDatabase` (`current/src/test/kotlin/.../test/sqlite/`): a copy of one Flyway-migrated
  template per JVM, opened through the production `DatabaseManager`. Declare it with
  `@RegisterExtension val db = SqliteTestDatabase.perMethod()` (a fresh database per test) or, on a
  companion `@JvmField`, `SqliteTestDatabase.perClass()` (one per class, for read-only tests); use
  `SqliteTestDatabase.open().use { }` when one test needs several databases. Pass `db.database` (never a
  global default) to `transaction(db = ...)`.
- Migration and upgrade tests build their starting database with `UpgradeHarness` (see
  `UpgradeHarnessTest` and `GoldenV17UpgradeTest`).

**Test Structure**:
Tool tests drive a select or op through the production topology, `POST /api/v1/ops/{tool}`, against a per-method SQLite database (see `ItemsReadGetTest` and `ItemsReadRig` for the pattern):

```kotlin
class MySelectTest {
    @RegisterExtension
    @JvmField
    val db = SqliteTestDatabase.perMethod()

    @TempDir
    lateinit var dir: Path

    @Test
    fun `get answers the lean view of an existing item`() =
        irApp(db.db, dir) { rig ->
            val item = rig.make("Top")
            val r = select("""{"select":"get","itemId":"${item.id}"}""")
            assertEquals(200, r.status)
            assertTrue(r.ok, r.raw)
        }
}
```

## Documentation

### Documentation Updates

When adding features, update:
- **`current/docs/api-reference.md`** - Behavior prose and examples (the field tables and error catalog are generated: run `./gradlew :current:regenerateApiReference`)
- **`.claude/skills/repo-architecture/SKILL.md`** - Guard rules and config traps (if architectural changes); `CLAUDE.md` only for what every agent session needs
- **README.md** - Only for major feature additions
- **`claude-plugins/task-orchestrator/skills/`** or **`claude-plugins/task-orchestrator-engineering/skills/`** - If Skills change
- **`claude-plugins/task-orchestrator/hooks/`** - If Hooks change

### Documentation Style

- Use clear, concise language
- Include code examples where appropriate
- Explain **why** not just **what**
- Add usage examples for AI agents
- Keep documentation synchronized with code

**For Skills**:
- Document trigger phrases clearly (what user says → Skill activates)
- Include token cost estimates (compare to subagent approach)
- Provide concrete examples with expected outputs
- Explain allowed-tools rationale

**For Hooks**:
- Document trigger events clearly (which tool calls → Hook fires)
- Include exit code behavior (0 = success, 2 = block)
- Provide sample JSON input for testing
- Explain side effects and potential failures

## Pull Request Process

### Before Submitting

1. **Ensure all tests pass**:
   ```bash
   ./gradlew test
   ```

2. **Update documentation** as needed

3. **Follow commit message format**

4. **Rebase on latest main**:
   ```bash
   git checkout main
   git pull origin main
   git checkout your-feature-branch
   git rebase main
   ```

### Submitting Pull Request

1. **Push your branch**:
   ```bash
   git push origin feature/your-feature-name
   ```

2. **Create pull request** via GitHub with a descriptive title, filling in
   [the pull request template](.github/PULL_REQUEST_TEMPLATE.md); GitHub loads it when you open
   the pull request.

### Review Process

- Maintainers will review your PR
- Address feedback and requested changes
- Keep PR focused on single feature/fix
- Squash commits if requested
- PR will be merged after approval

### After Merge

- Delete your feature branch:
  ```bash
  git branch -d feature/your-feature-name
  git push origin --delete feature/your-feature-name
  ```

- Update your main branch:
  ```bash
  git checkout main
  git pull origin main
  ```

## Questions?

- **Technical questions**: Open a GitHub issue
- **Architecture questions**: See [design/](design/README.md) and [design/decisions/](design/decisions/README.md)
- **Setup issues**: See [current/docs/quick-start.md](current/docs/quick-start.md)
- **General discussion**: Start a GitHub discussion

Thank you for contributing to MCP Task Orchestrator!
