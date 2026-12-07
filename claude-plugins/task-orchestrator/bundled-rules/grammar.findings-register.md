# grammar.findings-register

The format of the note whose purpose is findings-register: one register of findings per item, ending in one verdict.

1. **One line per finding.** `<id>: <finding>`, with no bullet and no indent.
2. **The id.** `B<n>` for a blocking finding, `O<n>` for an observation. `n` counts from 1 with no leading zero, and each id is written once.
3. **Lane prefix.** A finding that another review seat records in its own note carries that seat's name and a dot before the id: `docs.O1` for the seat `docs`, `reviewer.docs.O1` for the seat `reviewer.docs`. The ids of the register itself carry no prefix. Ids are unique per item.
4. **Citing.** A sibling note cites a finding by its id and never restates it.
5. **One verdict.** The register ends with exactly one line `Verdict: Pass`, `Verdict: Pass with observations` or `Verdict: Fail`. `Fail` when the register holds a blocking finding, `Pass with observations` when it holds only observations, `Pass` when it holds none.

## Examples

A register with blocking and observation findings:

```text
B1: the parser reads a bullet line as a finding; a line starting with a dash must not count
O1: the intro sentence repeats the key name
Verdict: Fail
```

A register of observations only, one of them lane-prefixed:

```text
O1: the example uses the same sha twice
docs.O1: the README row lists the export in a different order
Verdict: Pass with observations
```
