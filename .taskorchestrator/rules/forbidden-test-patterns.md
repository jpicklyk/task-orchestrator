# forbidden-test-patterns

Each pattern below gives a green test without verifying behaviour. Declare every instance in your authored tests, with its justification, in the test record; an undeclared instance found in review is a blocking finding. The definitions and before/after shapes are in the `test-authoring` skill's `references/forbidden-patterns.md`, under the same numbers.

1. **Skip guard on a behavioural condition.** Never guard a precondition that describes the state under test with an environment-skip mechanism (`assumeTrue`, `Assumptions`): assert it, so a broken setup fails loudly. A skip is only for a genuine environment limit (OS-specific behaviour, an unprovisioned external service), kept apart from the behavioural test.
2. **Disjunctive escape.** Never write an assertion with an `||` branch that accepts "did nothing" as well as the intended result. A genuine produces-nothing case gets its own scenario and oracle.
3. **Oracle from the implementation.** Never derive an expected value by recomputing the code's own formula or by pasting what it returned. The oracle is an external definition, with the literal expected values written in.
4. **Assert-not-null only.** Never let a not-null or non-empty check stand in for the exact value, size or contents.
5. **Mock-order only.** Never let the only assertion be that mocked calls happened in some order: also assert the returned value or resulting state, and the arguments a mock was called with.
6. **Catch-swallowed assertion.** Never put an assertion inside a `try` whose `catch` logs or ignores the exception. Check preconditions before it, and assert an expected exception with a typed exception-expectation construct, never a bare catch.

## claude:

- Kotlin/JUnit5: pattern 1's platform guard is `@EnabledOnOs`; pattern 6's typed construct is `assertThrows<SpecificExceptionType> { ... }`. This codebase's before/after blocks are in `.claude/skills/test-author/references/forbidden-patterns.md`.
