# Reshaping existing work

Read the items first. Show what you would change, item by item, and write only what the user confirms.

## Reorder

Order among siblings is `rank` (smaller comes first) when the schema answer's `features` lists it, else `priority`. Add a `blocks` edge only when one item cannot start without the other.

```to-call
{"tool": "items_write", "op": "update", "args": {"id": "4b7d0e19", "rank": 10}}
```

## Defer

Give it a later `rank`, or move it with `parentId` to a later container the user names. Never `block` it: a deferred item is not waiting on anything.

## Drop

Cancel it, so the record stays. For a whole subtree, `complete_tree` with the `cancel` trigger.

```to-call
{"tool": "advance", "op": "transition", "args": {"itemId": "4b7d0e19", "trigger": "cancel"}}
```

```to-call
{"tool": "items_write", "op": "complete_tree", "args": {"rootId": "4b7d0e19", "trigger": "cancel", "includeRoot": true}}
```

## Re-plan after a ruling

1. Find the item that holds the ruling: the one with a note whose `purpose` is `ruling` in the served schema, else the item the user names.
2. Gather what the ruling may change: the holder's subtree, plus the items that link to the holder (`linked_from` hits). A link to one of its notes is not among them.

```to-call
{"tool": "items_read", "select": "list", "args": {"ancestorId": "4b7d0e19"}}
```

```to-call
{"tool": "items_read", "select": "related", "args": {"itemId": "4b7d0e19", "limit": 50}}
```

3. Show each candidate with what the ruling changes in it, or that nothing changes. Ask the user which to change and end the turn.
4. Write only the confirmed changes. New or divided items follow the skill's agree-then-write step with a new plan slug: an adopted plan is frozen.
