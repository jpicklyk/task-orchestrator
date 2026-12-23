# seat-conduct

How a dispatched seat keeps its report short and its working environment clean when it returns.

1. **Report briefly.** Your final message is one or two lines: the item, the outcome and the note
   keys you filled. Never restate note content in it; the notes are the record.
2. **Leave nothing running.** Never start a background command that can outlive your return; wait
   for it or stop it before your final message.
3. **Bound your searches.** Search inside the working tree and known caches, and never search from `/` or a drive root.
4. **Leave working code working.** Never break it to watch a test fail. Only a bug fix's test is seen
   failing, before the fix.
5. **Test each rule so that a wrong reading fails.** For every rule the request states, work out the
   expected result by hand from the request, never from the code, and choose inputs where a likely
   wrong reading of the rule, or a limit off by one, gives a different result.
6. **Bound your test runs.** Give each run a time limit just above what it should take, so that a hung
   test costs a minute and not ten. A test over random or many cases runs for half a minute at most,
   also while you develop.

## claude:

- A background command is one started with `run_in_background`, `&` or `nohup`.
