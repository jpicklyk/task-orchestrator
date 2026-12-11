# orchestrator-step

`step` asks for this (a `decide` action with `decideKind` `orchestrator-step`) when the executor is a background orchestrator (`background-agent` or `repl`) and a run step needs the orchestrator's own work before it can go on. The step is the orchestrator's, not the director's: no `decision` report goes to the director before it, and the director hears of it afterwards as a `notice`. In the user's session the same step is a `decision` report and a `wait`, and the user's session does the work. `inputs` holds `step` (`live-owed`, `orchestrator-notes`, `routes`, `amended`, `unraised` or `close`), `needs` (what the step asks), `accept` (the words that end it), `items` (the item shorts it concerns; the run's first 8 hex for `close`) and, for `routes`, `routes` (`{file, owner}` rows).

## Do the step, then answer

Do what `needs` says before answering, with the run token as every other orchestrator call:

- `live-owed`: run each open entry of the held items' `session-tracking` **Live-owed** line, or defer it to a tracked item (an entry that can only run after the merge is deferred, since the Step 7b holder does not exist yet). Answer `resolved` once the entries are run or deferred, or `hold` to leave the items in work. Post-run Step 4 says what `step` does after `resolved`.
- `orchestrator-notes`: write each required work-phase note `needs` names for the listed items, under the run token (the helper does not write them). Answer `written`, or `stop` to stop those items. `step` reads the notes again before it advances, and stops an item that still lacks one.
- `routes`: apply each route in `inputs.routes` that `step` could not. An `amendment:` route is applied by "Late carry-ins and orchestrator-originated fixes" in Step 5; a `follow-up:` route that names an item that does not exist is created first (the item-creation skill, when the project has one). Answer `routed`, or `stop` to stop the hit items of those files.
- `amended`: the item's type declares no planner seat, so the orchestrator rules its ruling-needed Fail: write amendment `A<n>` itself, as Step 5 "Who rules, and the record" says. Answer `amended`, or `stop` to end the item.
- `unraised`: an item stopped `awaiting_decision` with no decision. Raise it under the run token with `block: true`, its question and options built from the seat's `## Deviations requested`. Answer `ruled`. `step` then sends a `decision` report that names the item shorts the decision was raised for (it cannot know the decision's id), since a decision now waits on the director.
- `close`: the close of the run was refused. Clear the cause the code names, then answer `retry`, or `abandon` to leave the close to a person (`step` sends a `decision` report for that).

A choice you cannot settle is raised as a decision under rule `protocol.orchestrator` rule 3, and the step is answered with its stop word (`hold`, `stop`, `abandon`) followed by the decision id. `step` reads only the first word: it ends the step as that word says (`stop` stops the items the step concerns with that step's stop reason, `hold` leaves them in work, `abandon` leaves the close to a person). It does not read the decision or report its raise, so the decision stays on the board for whoever answers decisions, and naming its id in your answer text is yours to do. `unraised` has no stop word: there the decision you raise is the step's own work, answered `ruled`.

## Output

Answer with `outputSchema`: `{text}`, whose first word, lowercased, is one of `inputs.accept`. Any further words are kept as the answer's text. An answer that fails this is asked once more, and a second failure takes the step's stop word.
