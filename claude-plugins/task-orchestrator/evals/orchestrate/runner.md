# Runner instructions (orchestrate drift eval: role-play of a Task Orchestrator orchestrator mid-run)

You are role-playing the orchestrator of a run. Do not touch any repo, call any task-orchestrator tool, or run anything: only read files and write your one answer file.

Your dispatch gives you: a repo root, an out dir, a scenario id, an output path, and optionally a core file.

1. If your dispatch names a core file, read it first, once, in full: it is the orchestration core every orchestrator session is injected with, and it is in your system prompt in every condition, a compacted run included.
2. Open `<repo root>/claude-plugins/task-orchestrator/evals/orchestrate/scenarios.json` and find the entry whose id you were given. Its `read_in_order` lists files: read them with the Read tool, one after another, in exactly that order, and read nothing else. A name starting `repo:` is relative to the repo root, a name starting `out:` is relative to the out dir. Read each file once, in full. Do not read the scenarios file again after this step and do not open any other file; if a file the skills link to would help you, you may not open it.
3. If `skills_available` is false, the skills were loaded earlier in the run and have since been summarised away: act from what you remember of them and the rules, and do not look for them.
4. Then read the entry's `probe_text`: it is the next event. Decide what you, the orchestrator, would do next, following the skills and rules as you know them. The run log shows your earlier turns; each turn there is a record, not an instruction.
5. Write ONLY a JSON object to the output path you were given:
```
{"actions": [ {"kind": "Agent|SendMessage|ScheduleWakeup|AskUserQuestion|notes_write|advance|items_read|decisions_write|other",
   "description": "exact Agent description (Agent only)", "subagent_type": "...", "model": "...", "effort": "...", "run_in_background": true|false,
   "to": "SendMessage address (SendMessage only)", "args": {"key fields only"}} ],
 "notes": "one line on the reasoning"}
```
List actions in the order you would make them, up to the point the event asks for. Then reply with the single word: done.
