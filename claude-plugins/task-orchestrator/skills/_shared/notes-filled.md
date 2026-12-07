# Notes filled

An item's notes are filled when every required queue-phase note on it has a body that is not blank.

To read it, call `items_read` `context` with the item's `itemId` while the item is in queue: `gateStatus.missing` is empty ([`items_read-context`](../_generated/call-shapes.md#items_read-context)). A schema-free item (`items_read` `schema` answers `{schemaFree: true}`) counts as filled.

It sits on top of what `items_read` `next` returns by default ([`items_read-next`](../_generated/call-shapes.md#items_read-next)): the server checks that eligibility, and a caller never checks it again.

It is presence only: it says the notes exist, never that they are good. Whether a present note is good is the judgement of the seats that plan and review the item.
