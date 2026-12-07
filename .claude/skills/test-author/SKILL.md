---
name: test-author
description: This codebase's supplement to the shipped test-authoring skill, for planning and writing tests blind to the implementation. Holds the tool-ban list, the probes and harness gaps specific to this repo, the full-wiring method for server tests, the claim-fixture instance, the Kotlin, JUnit and MockK forbidden-pattern examples, and the note formats of the temporal-only mode.
user-invocable: false
---

# Test Authoring Supplement for This Codebase

The method is the shipped `test-authoring` skill (scenarios and oracles, blindness, probes,
forbidden patterns, vacuous negative assertions, fixtures by construction). The conduct is the
served rules `test-author` and `forbidden-test-patterns`. What each note records is its guidance
(`items_read` `schema`, `fields` `["guidance"]`). This file holds only what those lack for this
codebase.

---

## Blindness: tool ban

- **Tool ban.** The ban covers `Read`, `Grep`, `sed`, `cat`, `head`, `Glob` preview and every
  `git diff`, `git show` and `git log -p` form except `git diff --name-only`.
- **Search.** `items_read` `search` is scoped by `itemId`.
- **Changed files.** Names only: `git diff --name-only`, or the File ownership rows of the dispatch contract.

---

## Can this assertion fail

The manifest carries no mandatory per-scenario "what wrong behavior" line: an assertion that cannot
name a bug it would catch is strengthened or marked not covered in the form rule `grammar.test-plan` gives (`test-authoring`
`references/forbidden-patterns.md`, "Ask whether it can fail").

---

## Probes

Besides the shipped probe list, try encoded or UNC-style variants of a path or identifier
(`\\server\share\...`, `\\?\C:\...`). A platform-bound probe names the CI image it must be proven on.

---

## Harness gaps

The Ktor `testApplication` harness merges repeated HTTP headers into one comma-joined value and
sends no default `Host` header. A scenario that depends on raw multi-valued or missing-header
behavior needs a harness that preserves that shape (a real engine over a raw socket, or an
equivalent), not `testApplication` as-is.

---

## Full wiring

A test that drives a hand-built stand-in for a component, with inputs the author arranged, can
pass without proving the real production wiring works. Assert through the public entry points
production traffic uses, wired the way the running system wires them:

1. **Public entry points.** Call the entry point an external caller would use: the tool's real
   execution method built from the real composition root, the real routing layer with its real
   middleware installed in the real order, or a public service or resolver method. Never an
   internal helper reached only by pre-arranging its inputs by hand.
2. **No hand-built replica of the wiring.** Never build a stripped-down, parallel execution
   context, route table or service graph "for testing" that skips steps the real composition
   performs (middleware order, content negotiation, dependency construction). A replica that
   diverges can pass while the real system fails, or fail while it succeeds; either way the
   verdict means nothing.
3. **Build from the real composition root.** Where one canonical place assembles a component for
   production, tests use that assembly path (fresh per test, or a fixture that itself uses it),
   not the component's internals wired piece by piece.
4. **Prefer the slower, real path.** Speed is not a reason to bypass the real wiring.

In this codebase: MCP-tool tests call the tool's `execute` method built from the real composition
entry point that assembles the production tool-execution context; REST-route tests install the
real route-registration function with the same content-negotiation and middleware setup
production uses, in the same order; service-layer tests call the public service or resolver
methods, never internal helpers reached with pre-arranged fixture state. A hand-built replica of
the tool-execution context or the route table is out of bounds even for convenience.

---

## Forbidden patterns: Kotlin examples

Before/after examples for this codebase are in `references/forbidden-patterns.md`. Claim-fixture
instance: a claim built with `claimedAt = Instant.now()` and a past `claimExpiresAt` is rejected by
`WorkItem.validate()` (through `ClaimState.orderingViolations`, `model/claim/ClaimState.kt`); derive
`claimedAt = claimExpiresAt.minus(ttl)`.

---

## Test manifest

A later pass rewrites the note in full, ending with a final `Amendments:` list.

---

## Degraded mode: one agent in both seats

Rule `test-author` section 4 holds the conduct; the separation that remains is in the shipped
`test-authoring` skill's `references/blindness.md`, "Same-author work". Note formats for it:

- `test-manifest` first line is exactly `independence: temporal-only` (the waiver line,
  `manage-schemas` `references/config-format.md`, "The `independence: temporal-only` waiver"),
  followed by `identity: <principal, seat> (temporal-only, same agent as implementer)`.
- `test-independence-audit` records the verdict as `independent-degraded`, never `independent`.
