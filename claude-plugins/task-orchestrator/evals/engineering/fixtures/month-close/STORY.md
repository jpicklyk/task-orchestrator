# Close a month

As the bookkeeper I close a month so that every member knows what they owe for it.

`src/close-month.js` exports `closeMonth(store, month)` and nothing else. `month` is `YYYY-MM`. It
splits the month's cost between the members, saves the result with `store.saveClosed` and returns it:
`{ month, shares: [{ code, cents }], unallocated }`, with `shares` in order of member code.

## Rules

1. The cost is split in proportion to each member's usage in that month. A member with no usage entry
   used 0.
2. Shares are whole cents. Each share is rounded down, then the cents left over go one each to the
   members with the largest fractions; between equal fractions the lower member code comes first.
3. When the members who share a cost used nothing at all, it is split equally between them, with the
   same rounding.
4. A member with a `capCents` never pays more than it. When their share before rounding is above it,
   they pay the cap, and the rest of the cost is split afresh between the members who are not at
   their cap, by the rules above. This repeats while it puts another member over their cap. When every
   member is at their cap, the rest is `unallocated`; otherwise that is 0.
5. A member whose `leftOn` date is before the first day of the month takes no part. A member who left
   on that day or later takes part as usual.
6. Closing a month that is already closed returns the saved result and changes nothing.
7. A month with no bill throws an error with `code` `NO_BILL` and saves nothing.

## Tests

Test every rule through `closeMonth` with a real store. Rules 1 to 4 interact, so also compare
`closeMonth` with a straightforward recalculation of the rules on random books. Run it over many seeds
while developing, and keep a number that suits `npm test`.
