# trait-selection

Choose the item's traits before any dispatch. A trait pins the seats' dispatch profile, the notes the
gate asks for and the review lanes, so a missing trait is a missing gate. Each trait's
`applies_when` in `config` `effective` says when it applies.

1. **Send the whole list.** A `traits` update replaces the list and re-pins the item: send every
   trait the item carries (`items_write` `update`, or `traits` at item creation).
2. **Pass the resolved profile.** Pass the resolved profile's model and effort on every dispatch
   (`items_read` `context` or `schema`, `dispatchBySeat`); the trait decides the model, never the
   dispatching session.
3. **What config cannot say.** `needs-test-author` is never applied on Direct tier, and a `bug-fix`
   never carries it: its implementer writes the regression test first.
