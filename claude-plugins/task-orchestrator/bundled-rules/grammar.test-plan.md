# grammar.test-plan

The format of the notes whose purpose is test-plan: the scenarios of a plan, and the record of which test covers each.

1. **Scenario line.** `S<n>: <scenario>`, with no bullet and no indent. `n` counts from 1 with no leading zero and a scenario is never renumbered.
2. **A dropped scenario** keeps its number: `S<n>: dropped - <why>`.
3. **Coverage line**, in the note that records coverage: `S<n> -> <test file>::<test name>`, or `S<n> -> not covered: <reason>`. One line for each plan scenario that is not dropped.
4. **Breach line**, in the same note: `Breach: none`, or `Breach: <exactly what was read>`.

## Examples

A plan of three scenarios, the third dropped:

```text
S1: an empty body yields no findings
S2: a CRLF body reads like an LF body
S3: dropped - the parser never sees a file path
```

Its coverage record:

```text
S1 -> hooks/tests/parse.test.mjs::empty body yields no findings
S2 -> not covered: the fixture helper cannot write a CRLF file
Breach: none
```
