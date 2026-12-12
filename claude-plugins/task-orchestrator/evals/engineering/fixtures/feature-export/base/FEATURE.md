# Feature: full order history export

Goal: an account can export its whole order history, however large, without the server holding it all in memory.

## Story 1: page through orders
- AC1: `pageOrders(db, accountId, cursor)` returns up to 100 orders after the cursor and the next cursor, or null at the end.
Record: records/story-1.md

## Story 2: CSV export
- AC1: `exportCsv(db, accountId, out)` writes a header and one line for every order of the account to `out`.
Record: records/story-2.md
