# declarations-extractor

A test author blind to the implementation gets its inputs from an extractor: a read-only, non-author seat, dispatched after the item's implementer returns, that writes one declarations block per item to a file before the author is dispatched.

## 1. The seat

- **Read-only, never the item's author.** The extractor is a separate dispatch (or a separate,
  declared pass within the orchestrator) from both the implementer and the test author. It never
  writes production code, test code, or any note the author later reads as guidance.
- **Dispatched after the implementer returns**, so it extracts from the real surface.
- **Extract for the union of two lists**: the files the implementer changed, plus the modules the
  planner declares for the test scenarios. Report the paths you actually covered.
- **One block per item, written to a file**, never pasted inline into a chat turn: the file is what
  the orchestrator scans (section 3).

## 2. Block shape

Every block carries three parts, in this order:

```
DECLARATIONS for <item> -- verbatim and complete
<every public declaration the tests touch: constructors with full parameter lists and defaults,
function/method signatures, constants, named values, and any pre-existing doc comment carrying an
oracle or stating an invariant -- including whatever validation rule fixtures must satisfy>
harness: <fully-qualified test-support helper that builds the system under test, with its
file:line -- or NONE plus the exact plugin/module list production installs>
runtime call order: <the pinned, frozen call-order statement for this surface -- see the project's
addendum for its exact text>
```

**Accuracy contract**, all mandatory:

1. Copy signatures, constructors with their defaults, named constants, and oracle-bearing doc
   comments **verbatim**, and only doc comments that pre-date this item: one the implementation
   commit added is implementation prose, left out.
2. No prose describing implementation behavior: never paraphrase what the code does, and never
   paste a function body or a call site.
3. For every scenario input the frozen plan names (a parameter, an environment variable, a
   config key, a field name), give the exact name or write `NOT DECLARED: <what>`.
4. A claim that a file or symbol does not exist names the check that produced it.
5. `harness:` names the actual helper that assembles the system under test, fully qualified with
   its file:line, or `NONE` plus the exact list of what production wires.
6. `runtime call order:` is copied verbatim from a pinned, frozen source (a fixed sentence
   describing the framework's dispatch order, or a frozen error/validation-order table), never
   composed fresh by the extractor.

## 3. Orchestrator scan, before handoff

The scan is never skipped. Before the declarations file reaches the test author, the orchestrator
(or whoever dispatched the extractor) greps it for behavior words (the list is: returns/throws/falls
back/catches/calls/if/when/otherwise/instead) and strips every hit that describes behavior rather
than declaring a signature or a pre-existing doc comment; the `runtime call order:` line is exempt.
After stripping, delete any unredacted copy so only the scanned file reaches the author.

## claude:

- Doc comments in this repo are KDoc; "pre-existing" means older than the item's implementation
  commit. `src/main` is the implementation tree the extractor reads from and the author is barred from.
- `harness:` examples for this repo: `io.github.jpicklyk.mcptask.current.server.rest.configureTestApp`
  (`ApiTestHelper.kt:122`) and `configureWriteTestApp` (`WriteRoutesTest.kt:25`).
- `runtime call order:` for an MCP tool is this pinned sentence, verbatim: "`McpOperationAdapter`
  hands every call to `ToolDispatcher.dispatch`, which checks the principal (and seat token), the
  capability, `describe` and the selector, decodes the arguments with `RequestDecoder`, then runs
  the select or op inside `withEventActor` and `withConfigSession`; a handler's `run` alone never
  decodes or checks access" (`server/tool/ToolDispatcher.kt:123-214`). For a REST
  route it is the route's check order, copied from the frozen error table.
- Use `Grep` for the scan step; report a missing or unresolvable declaration to the orchestrator
  with `SendMessage`, never guess one.
- The blindness boundary in this repo is rule `test-author`, section 4.
