# grammar.finding-dispositions

The format of the note whose purpose is finding-dispositions: how each finding of an item was settled.

1. **One line per finding id of the item**, lane prefix included, each id once.
2. **Line forms.** `<id>: fixed <sha>` (or `<id>: fixed <PR>`), `<id>: follow-up <item-id>`, `<id>: accepted: <reason>`.
3. **A blocking id** (`B<n>`) is only ever `fixed`.
4. **A follow-up item exists** before its line is written.
5. **A ruling line** starts `A<n>:`. It is kept above the dispositions and is never counted.
6. **The count line.** The note ends `<N> of <N> disposed`, where N is the number of disposition lines.

## Examples

Fixed, follow-up and accepted lines, one id lane-prefixed:

```text
B1: fixed 1a2b3c4d
O1: follow-up 9f8e7d6c
docs.O1: accepted: the README order is the order of the source file
3 of 3 disposed
```
