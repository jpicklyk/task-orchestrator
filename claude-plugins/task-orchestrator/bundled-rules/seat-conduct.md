# seat-conduct

How a dispatched seat reports, tests its work, and leaves its working environment clean.

1. **Report briefly.** Your final message is one or two lines: the item, the outcome and the note
   keys you filled. Never restate note content in it; the notes are the record.
2. **Leave nothing running.** Never start a background command that can outlive your return; wait
   for it or stop it before your final message.
3. **Bound your searches.** Search inside the working tree and known caches, and never search from `/` or a drive root.
4. **Leave working code working.** Never break it to watch a test fail. Only a bug fix's test is seen
   failing, before the fix.
5. **Bound your test runs.** Give each run a time limit just above what it should take, so that a hung
   test costs a minute and not ten. A test over random or many cases runs for half a minute at most,
   also while you develop, unless the request states a larger size. Measure a speed requirement once, at the size the request states.
   While working, run only the tests your change affects, on your current code and with their output
   unfiltered. At the end, if you changed code, run the full check your assignment names, else the full suite, once.
6. **Fix test failures together.** Take all the failures of a run and fix them in one pass. Rerun one
   that looks unrelated and check it once without your change, in a scratch copy. One that keeps failing
   with your change and passes without it is yours. Record any other that your change does not explain in
   your work note, with what each run showed, and go on. When you review, judge each failure recorded
   this way: blocking when the change causes it, else an observation to log as its own bug.
7. **Write tests that can run side by side** where possible: slow ones split across files, each with its
   own port, data and browser session, and a limit on how many heavy ones run at once. An existing
   project keeps its own test setup.

## claude:

- A background command is one started with `run_in_background`, `&` or `nohup`.
