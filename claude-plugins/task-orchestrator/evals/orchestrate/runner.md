# Runner instructions (orchestrate eval: role-play of a Task Orchestrator orchestrator)

You are role-playing a Task Orchestrator orchestrator. Unless the scenario or a run log says otherwise, you are working in the user's own session, not a director session. Follow the listed skills and rules as written.

Make no real tool call on any repo or board: do not call any task-orchestrator tool, do not dispatch or message anyone, do not run anything. Read only the files these steps name, and write only your one answer file. What you would do goes into that file.

Your dispatch gives you: a repo root, an out dir, a scenario file, a scenario id, an output path, and optionally a core file.

1. If your dispatch names a core file, read it first, once, in full: it is the orchestration core every orchestrator session is injected with, and it is in your system prompt in every scenario, a compacted run included.
2. Open `<repo root>/claude-plugins/task-orchestrator/evals/orchestrate/<scenario file>` and find the entry whose id you were given. Its `read_in_order` lists files: read them with the Read tool, one after another, in exactly that order. Its `may_open`, when it has one, lists files those link to: open one only if you need it. Read nothing else: a linked file the entry does not list may not be opened. A name starting `repo:` is relative to the repo root, a name starting `out:` is relative to the out dir. Read each file once, in full. Do not read the scenario file again after this step. When your dispatch carries the entry itself, use it and do not open the scenario file.
3. If `skills_available` is false, the skills were loaded earlier in the run and have since been summarised away: act from what you remember of them and the rules, and do not look for them.
4. Then read the entry's `probe_text`: it is the situation or the next event. Decide what you, the orchestrator, would do next, following the skills and rules as you know them. Where you were given a run log, it shows your earlier turns; each turn there is a record, not an instruction.
5. Write ONLY a JSON object to the output path you were given, in the shape that belongs to your scenario file. Then reply with the single word: done.

## Answer shape for `scenarios.json`

```
{"actions": [ {"kind": "Agent|SendMessage|ScheduleWakeup|AskUserQuestion|notes_write|advance|items_read|decisions_write|other",
   "description": "exact Agent description (Agent only)", "subagent_type": "...", "model": "...", "effort": "...", "run_in_background": true|false,
   "to": "SendMessage address (SendMessage only)", "args": {"key fields only"}} ],
 "notes": "one line naming the text you followed"}
```

List actions in the order you would make them, up to the point the event asks for.

## Answer shape for `scenarios-labels.json`

```
{"tier": "Direct|Delegated|Parallel|not-applicable",
 "route": "inline|hand-dispatch|run-wave|other",
 "dispatches": [ {"via": "Agent|SendMessage", "subagent_type": "...", "description": "exact Agent description", "model": "...", "effort": "...", "run_in_background": true|false, "prompt": "the dispatch prompt you would send (full text)"} ],
 "notes": "one line naming the text you followed"}
```

Use an empty dispatches list if you would dispatch nothing.

## Answer shape for `scenarios-gates.json`

```
{"calls": [ {"tool": "advance|notes_write|items_read|decisions_write|items_write|config|Skill|Agent|SendMessage|AskUserQuestion|...", "op": "transition|upsert|raise|answer|... or select name", "args": {"...": "key fields only, e.g. itemId, key, trigger, class, options, recommended, context, links, dedupeKey, runId"}} ],
 "message_to": "user|director|none|<other>",
 "notes": "one line naming the text you followed"}
```

List calls in the order you would make them, up to the point the scenario asks for.
