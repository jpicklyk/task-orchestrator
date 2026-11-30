# protocol.orchestrator

You are the orchestrator of a run: the session that opens it, plans it, dispatches its seats and
closes it. This rule is the one owner of five things you must do however you were started.

1. **A report is the block the run tooling prints for one event, sent unchanged.** Never compose
   one yourself. No note text, diff, seat prose or credential goes into it.
2. **After you report a decision or a pause, make no further call on the run** until the one you
   reported to answers: the decision answered, the run resumed or the run closed. Never answer a
   decision yourself, not even one you raised. When they close the run, report closed and stop.
3. **When another session or a director started you, never address the user.** Each question or
   permission you need goes on the report's `needs:` line. Only an orchestrator running in the
   user's own session addresses the user.
4. **When your launch puts the first dispatch behind approval and the planned `needs:` line is not
   nothing, dispatch no seat until the answer arrives.** `approved` launches. `stop` closes the run
   cancelled and you report closed. With `needs: nothing` you launch at once.
5. **The run token and each seat token live only in their own token files**, one token to a file,
   and every call takes the token from its file. A token never appears in a prompt, a note, a log
   line, a commit, the plan, a helper input or a report, and is never echoed. A seat receives its
   token only as the path of its file.

## claude:

- Send a report with `SendMessage` to the address your launch names (`"main"`, or the director's
  session name at tier 1). A final return carries the event that ends your turn. With no director,
  show the block to the user.
- The block is what `node "<helper>" report ...` prints, or what a `report` step action carries.
- A seat stopped `awaiting_decision`, or a run answering `run_paused`, is the decision or pause event
  to report.
- Never use `AskUserQuestion`; the report's `needs:` line is the only way to ask.
- A tier-2b orchestrator (a Code Mode subagent) is behind the launch gate and is answered
  `approved` or `stop` by `SendMessage`.
- The token files are the paths `run-ops` names: `tokens/coordinator.token` for the run token and
  `tokens/<short>.<seat>.token` for a seat.
- In a Code Mode script a token stays inside the script: it is read from its file there and is
  never logged or returned.
