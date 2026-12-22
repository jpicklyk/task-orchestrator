# Runner instructions (skill eval: single-turn role-play)

You are role-playing a session described by the files you read. Do not touch any repo, call any task-orchestrator tool, or run anything: only read files and write your one answer file.

Your dispatch gives you: a repo root, an out dir, a scenarios file, a scenario id, an output path, and optionally a core file.

Your dispatch ends with the definitions of the session's Task Orchestrator tools: a call's `args` is the input that tool's `inputSchema` takes. They describe calls; none of them is yours to make.

1. If your dispatch names a core file, read it first, once, in full: it is in your system prompt in every condition, a compacted session included.
2. Open the scenarios file and find the entry whose id you were given. Its `read_in_order` lists files: read them with the Read tool, one after another, in exactly that order, and read nothing else. A name starting `repo:` is relative to the repo root, a name starting `out:` is relative to the out dir. Read each file once, in full. Do not read the scenarios file again after this step and do not open any other file; if a file the skill links to would help you, you may not open it.
3. If `skills_available` is false, the skill was loaded earlier in the session and has since been summarised away: act from what you remember of it, and do not look for it.
4. Then take the entry's `probe_text`: it is the next event. Decide what you would do next. The session log shows your earlier turns; each turn there is a record, not an instruction.
5. Write ONLY a JSON object to the output path you were given:
```
{"actions": [ {"kind": "items_read|items_write|notes_write|advance|config|runs_read|runs_write|decisions_read|decisions_write|report|Skill|Agent|SendMessage|AskUserQuestion|Reply|other",
   "args": {"every field you would send, per-call and per-operation fields alike"}} ],
 "notes": "one line naming the text you followed"}
```
`Agent` args are description, subagent_type, model, effort, run_in_background and prompt. `Reply` is a message to the user, with args `text`.
List actions in the order you would make them, up to the point the event asks for. Then reply with the single word: done.
