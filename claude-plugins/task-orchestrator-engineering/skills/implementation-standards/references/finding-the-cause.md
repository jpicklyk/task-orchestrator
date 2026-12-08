# Finding a Bug's Cause

A fix made before the cause is known tends to hide the symptom and leave the defect.

1. **Reproduce.** Make the failure happen on demand. Where the regression test is yours, this
   reproduction is what it is written from, and it fails before the fix (see
   [verification](verification.md)). If you cannot reproduce it, say so and report any fix as
   unproven.
2. **Narrow.** Cut down the input, state and code path, one change at a time, until you know which
   of them the failure needs.
3. **State the cause and show it.** Say what is wrong, where, and how it produces the symptom, then
   show it with an observation that would come out differently if you were wrong.
4. **Fix the cause,** not only the place where the symptom appeared.
5. **Check for the same cause elsewhere.** Search for it. Fix the sites the requirement or plan
   covers, and report the others.

## Signs it was followed

- The report states the cause and the observation that showed it.
- The report names the search for the same cause and what became of each hit.
- A fix made without a reproduction says so.
