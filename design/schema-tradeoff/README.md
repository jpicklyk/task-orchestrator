# Schema tradeoff analysis

An architecture tradeoff analysis of the work-item schema. The analysis and every working file behind it live in this folder. Line numbers in the working files are as of the commit each names and go stale as the code moves.

| File | What it holds |
|---|---|
| [analysis.md](analysis.md) | The method, the utility tree with its ranking, and the findings: sensitivity points, tradeoff points, risks and non-risks |
| [value-stream-map.md](value-stream-map.md) | What one item costs per seat, in working time, hand-off waits and tokens, measured from recent run records |
| [placement-audit.md](placement-audit.md) | Decision 0018's sentence test applied to every text field of the schema and to the project rules it binds: what is shape, conduct, method, mechanics or rationale, and where each misplaced sentence belongs |
| [coupling-matrix.md](coupling-matrix.md) | Which schema element, rule, seat-bound skill and plugin script reads, enforces, assumes or extends which, with sources; the couplings the schema does not declare |
