# Create Schema Workflow

Full interactive flow for building a new note schema. Three entry paths: a pattern-driven
advisor that recommends a configuration from the user's described workflow, starter templates,
and from-scratch Q&A.

---

## Step 1 — Choose Starting Point

Fast paths from `$ARGUMENTS` and conversation context — check these before asking anything:

- **Schema name matching a starter template** (e.g., "create feature-implementation") → skip to
  Step 2 with that template pre-selected.
- **A workflow description rather than a schema name** (e.g., "create schemas for our support
  triage", "set up gates for my content pipeline", "what schema should I use for X") → skip to
  Step 2A (advisor) with the description as seed context.

Otherwise, ask via `AskUserQuestion`:

```
◆ How would you like to create the schema?
  1. Recommend from my workflow — describe the work you manage; get a recommended
     configuration from a library of workflow patterns
  2. Feature implementation template — lean feature-summary gate (queue), implementation
     evidence + session tracking (work), review checklist (review) — 4 notes
  3. Bug fix template — diagnosis gate (queue), implementation evidence + session tracking
     (work), review checklist (review) — 4 notes
  4. Start from scratch — answer questions to build a custom schema
```

---

## Step 2A — Advisor Path (option 1)

Recommend a configuration by classifying the user's workflow against the pattern library.
Read `references/workflow-patterns.md` (in this skill folder) before proceeding — it carries
the classification dimensions, a capsule index of all ten profiles, selection tables, the
cross-domain trait library, and the anti-pattern warnings. The full profiles (YAML + rationale)
live one-per-file in `references/profiles/` — do NOT read them at this stage; you will read
only the matched one(s) in 2A.2.

### 2A.1 — Gather workflow facts

Extract answers from what the user has already said first — the conversation usually contains
most of them. Then ask ONLY for genuine gaps, batched into a single `AskUserQuestion` round
(max 4 questions), covering the four classification dimensions from `workflow-patterns.md` §1:

1. **Work shape** — what kind of work flows through (features, loop tasks, research, content,
   tickets, pipeline runs, incidents, documents, generic tasks)
2. **Sign-off** — does anything need human or second-agent approval before closing, and what
   evidence does the approver need?
3. **Executors** — one orchestrated agent, or multiple workers pulling from a shared pool?
4. **Contention & recurrence** — shared resources that tolerate one user at a time? standing
   queues? work that reopens later?

Do not run a second interview round unless an answer is genuinely uninterpretable.

### 2A.2 — Classify and recommend

Classify against the profile index in `workflow-patterns.md` §1 — the capsules carry enough
signal to compare all ten candidates without opening files. Then read ONLY the matched profile
file from `references/profiles/` (a second file when the classification is ambiguous or the
workflow is a hybrid; never the whole directory — the two-stage read exists to keep unmatched
profiles out of context). Then present:

1. **The recommendation** — primary profile, plus any traits pulled from §4 or a second
   profile. Name the pattern in plain language ("this is a claim-mode triage shape").
2. **The YAML** — the profile's schema adapted to the user's terms (rename types/keys to the
   user's vocabulary; keep the structure). Kebab-case keys, explicit `required` on every note,
   explicit `lifecycle`.
3. **The rationale, per gate** — one line each on why the gate exists and what failure it
   prevents, drawn from the profile's "rationale to present". A gate whose purpose the user
   can't restate will be worked around, not filled.
4. **Conventions that aren't config** — if the recommendation involves claim mode, caller
   identity, or dispatch discipline (e.g., review notes filled by a different agent),
   say explicitly that these are usage conventions the config cannot enforce. Who the caller is
   comes from the server's `API_AUTH_MODE` and its credentials, not from this file; a verified
   second reviewer needs a credential of its own.

Where the user's workflow steers toward an anti-pattern (§5 — over-gating, exclusive resources
on containers, self-review, generic resource keys), raise the warning with its reason as part
of the recommendation, not after writing.

### 2A.3 — Confirm and hand off

Ask via `AskUserQuestion`:

```
◆ This is the recommended configuration. What would you like to do?
  1. Use as-is — write it to config
  2. Customize first — add, remove, or modify notes before writing
  3. Cancel — go back
```

- **Use as-is / Customize:** continue exactly as the template path does (Step 2's "After
  showing the template" — customize loop, then Write Config, companion skill, smoke test).
  A companion lifecycle skill (Step 5) is worth offering for any recommendation with 3+ notes
  or claim-mode conventions.
- **Cancel:** return to Step 1.

---

## Step 2 — Template Path (options 2 or 3)

### Feature Implementation Template

Show this schema to the user:

```yaml
work_item_schemas:
  feature-implementation:
    lifecycle: auto
    notes:
      - key: feature-summary
        role: queue
        required: true
        description: "Lean feature-level summary - the goal and a non-goals pointer."
        guidance: "Keep this lean - target under 1k chars. Cover: (1) the goal in 2-3 sentences, (2) a pointer to where non-goals and alternatives are recorded. Each child's acceptance criteria are in its own acceptance-criteria note, not here."
      - key: implementation-notes
        role: work
        required: true
        description: "Cross-child record - decisions, merges, carry-ins and deferrals no child's notes hold."
        guidance: "Cross-child record only: what no child's notes can hold. `Decisions:` ordering or interface choices made between children; `Merges:` a shared-worktree merge that changed a child's behaviour after its review (what, which child, sha); `Carry-ins:` findings routed between children (from -> to, child ids); `Deferred:` scope deliberately left to a follow-up feature (item id). Never re-list the children's commits, files, test counts or findings; each child's notes and `orchestrator-confirmation` hold them. When nothing crossed child boundaries, the whole body is the one line `No cross-child decisions; each child's notes stand alone.` and that satisfies the gate. Target ~300-1200 characters; the 3000 maxLength is a backstop, not a goal."
      - key: session-tracking
        role: work
        required: true
        description: "Session context — what was done, how it went, anything the retrospective should know."
        guidance: "Closure record for the retrospective: only what the diff, git log and CI do not already hold. Lines, in this order: `Outcome: success | partial | failure` (on an item with a review phase write `Outcome: implemented, review pending` and end the body with `Review: pending - verdict in <review-note key>`; `success` is reserved for items with no review phase); `Commits: <sha or range>` (one line; never a file list, the commits name their files); `Verified: <command> green at <sha> | not run (<why>)` (one line; never test counts, CI holds them); `Deviations: <what differed from the plan and why> | none`; `Friction: <type: description>, ... | none` (tool errors, round-trips, workarounds, API confusion; a server or plugin defect as `defect: <tool>, <op>, <code>, <message>`); `Observations: <process signal worth a trend>` (omit when none); `Follow-ups: see orchestrator-confirmation` (never per-finding dispositions here). Lines the run tooling adds (`run-wave:` pointer fallback, `**Live-owed**:`) stay as they are. A clean item is five short lines. Target ~300-800 characters; the 2000 maxLength is a backstop, not a goal."
      - key: review-checklist
        role: review
        required: true
        description: "The feature review - the goal, every child's acceptance criteria, coherence across children."
        guidance: "Number each finding once (B1.. blocking, O1.. observation), tagged spec or standards. Then `Goal: met (<citation>)` against feature-summary, and one `<child> AC n: met (<test>)` line per acceptance criterion of every child. Close with one verdict line per axis: `Spec: Pass | Pass with observations | Fail` and `Standards: Pass | Pass with observations | Fail`."
```

### Bug Fix Template

Show this schema to the user:

```yaml
  bug-fix:
    lifecycle: auto
    notes:
      - key: diagnosis
        role: queue
        required: true
        description: "Reproduction, root cause, fix approach, and test strategy."
        guidance: "This note must cover: reproduction steps (exact inputs, expected vs actual output), root cause (specific file, function, condition), fix approach with alternatives, blast radius, and test strategy."
      - key: implementation-notes
        role: work
        required: true
        description: "Delta record - deviations from the diagnosis, root-cause match, defect-class sites left."
        guidance: "A delta record for the next reader, not a change log: the diff, git log and CI already hold what changed, where, and whether tests pass. Sections, each omitted when empty: `Deviations:` where the code departs from the diagnosis and why (a conflict handed to a decision goes under `## Deviations requested`); `Decisions:` choices the plan did not make, each with the rejected option in one clause, and whether the root cause matched the diagnosis (if not, what it was); `Not done:` scope left out or verification not run, each with the reason, and every defect-class site from the diagnosis that was left, with why; `Gotchas:` what a reader of the diff would misread (an ordering constraint, a seam added for tests, a shared helper the change now leans on). Never: per-file narration of the change, commit lists beyond one `Commits: <sha or range>` line, acceptance criteria restated as met, test counts. When nothing applies, the whole body is the one line `No deviations; nothing a reader of the diff would miss.` and that satisfies the gate. In a fix cycle (-a<n> seat), rewrite this note in full to describe the current state; replace superseded text rather than appending an amendment section, and keep history to a final 'Amendments:' list with one line per A<n> (what changed, commit SHA). Target ~300-1200 characters; the 3000 maxLength is a backstop, not a goal."
      - key: session-tracking
        role: work
        required: true
        description: "Session context for retrospective."
        guidance: "Closure record for the retrospective: only what the diff, git log and CI do not already hold. Lines, in this order: `Outcome: success | partial | failure` (on an item with a review phase write `Outcome: implemented, review pending` and end the body with `Review: pending - verdict in <review-note key>`; `success` is reserved for items with no review phase); `Commits: <sha or range>` (one line; never a file list, the commits name their files); `Verified: <command> green at <sha> | not run (<why>)` (one line; never test counts, CI holds them); `Deviations: <what differed from the plan and why> | none`; `Friction: <type: description>, ... | none` (tool errors, round-trips, workarounds, API confusion; a server or plugin defect as `defect: <tool>, <op>, <code>, <message>`); `Observations: <process signal worth a trend>` (omit when none); `Follow-ups: see orchestrator-confirmation` (never per-finding dispositions here). Lines the run tooling adds (`run-wave:` pointer fallback, `**Live-owed**:`) stay as they are. A clean item is five short lines. Target ~300-800 characters; the 2000 maxLength is a backstop, not a goal."
      - key: review-checklist
        role: review
        required: true
        description: "Quality gate — fix alignment, regression coverage, simplification, verdict."
        guidance: "Verify: (1) fix addresses diagnosed root cause, (2) regression test exists, (3) edge cases covered. Tag each finding spec or standards, then close with one verdict line per axis: `Spec: Pass | Pass with observations | Fail` and `Standards: Pass | Pass with observations | Fail`."
```

These templates carry no `skill:` lines: add a `skill:` to a note only for a skill the workspace actually has (exact-name rule, see `config-format.md`). They declare no `seats:` either, so their items are worked inline and never planned into a run; to run them in a run, add seats with the recommended lists, `model` and `effort` from `example-schemas.md` ("Seats: the recommended lists"). A `default_traits` entry must name a trait defined in the same document or the server config (an unknown name rejects a push); see the trait library in `workflow-patterns.md`. The feature template's children are stories, the `feature-task` type in `example-schemas.md`: each carries the `acceptance-criteria` note the feature review cites.

### After showing the template

For the bug fix template, first ask who writes the regression test, with the trade-off under "Who writes the regression test" in `example-schemas.md`: the implementer, test first (the template as shown, and the recommended default), or a separate test author (opt-in: add `needs-test-author` to `default_traits` and define it as the Traits Example there does, with a `test-author` seat if it should get one; that seat needs the schema's other seats declared, as the paragraph there says).

Ask via `AskUserQuestion`:

```
◆ This is the <template-name> schema. What would you like to do?
  1. Use as-is — write it to config
  2. Customize first — add, remove, or modify notes before writing
  3. Cancel — go back
```

- **Use as-is:** Skip to Write Config (Step 4).
- **Customize:** Show each note in a numbered list. Ask what to change (add a note, remove a note, edit description/guidance/skill, toggle required, change lifecycle). Apply changes, show the updated YAML, confirm, then proceed to Write Config (Step 4).
- **Cancel:** Return to Step 1.

---

## Step 3 — From-Scratch Path (option 4)

Ask the user the following questions (use `AskUserQuestion` for structured input):

**Question 1:** "What type of work item will use this schema?"
- If `$ARGUMENTS` contained a schema name, use it as the type name
- Otherwise, prompt with examples: `research-spike`, `infrastructure-change`, `plugin-update`
- This becomes the schema key and the `type` value agents set on items

**Question 2:** "What lifecycle mode? (auto = cascades when children complete, to terminal or to review when the type has a review phase; manual = no auto-cascade; permanent = never auto-terminates)"
- Default to `auto` if the user is unsure

**Question 3:** "Does this work type need a review/deploy phase after implementation, or does it go straight to done?"
- Yes → include `role: review` notes
- No → schema ends at work phase (terminal reached after work notes filled)

**Question 4:** "What must be documented *before* work starts (queue phase)?"
- Prompt with examples: requirements/acceptance criteria, research question, change scope
- Aim for 1-3 notes; ask for each: key name, whether required, what agents should capture
- For each note, ask: "Should this note have a skill framework? If so, what skill name?" (a project skill, plugin skill, or Claude Code built-in — e.g., `security-review` for security gates)

**Question 5:** "What must be documented *after* implementation (work phase)?"
- Prompt with examples: deviations from the plan, decisions the plan did not make, the verification command and result
- Aim for 1-3 notes

**Question 6 (if review phase):** "What must be documented/verified before closing (review phase)?"
- Prompt with examples: deploy confirmation, smoke test results, sign-off
- For each note, ask about the skill field

**Question 7:** "Should we create a companion lifecycle skill at `.claude/skills/<schema-name>/SKILL.md`?"
- This gives agents a `/<schema-name>` slash command with full phase-by-phase lifecycle guidance
- Recommended when the workflow has 3+ notes or involves non-obvious sequencing

**Question 8:** "Should any traits be applied by default to items of this type?"
- Explain: traits add additional note requirements (e.g., `needs-migration-review` adds a migration assessment)
- Show available traits from the `traits:` section of config if it exists
- If yes, add to `default_traits` list

### Generate YAML

Using answers from the gathering step, produce the YAML block in `work_item_schemas` format. Apply these defaults:
- First queue note's `guidance` should open with: `"Run /<schema-name> for the full lifecycle guide. For this note: <specific guidance>."` if a companion skill will be created
- Use kebab-case for all keys
- Keep `description` values under 80 chars
- If a `session-tracking` note was added, use the standard structured guidance (see rule 4 below)
- Include `lifecycle:` even if `auto` (explicit is clearer)

Show the generated YAML to the user and ask for confirmation before writing.

For YAML format reference and field rules, see `references/config-format.md` in this skill folder.

### Guidance Generation Rules

Apply these four disciplines when writing `guidance` values for any note — whether from a template customization or from-scratch Q&A:

1. **Lead with the consumer.** Open with who reads this note and what they need from it. Example: "This note is read by the review agent. They need to know where the implementation departs from the specification and why."

2. **Structure over prose.** If the note covers 3 or more topics, use bold section headers (`**Header**`) rather than a prose paragraph. Agents and reviewers scan — they don't read walls of text.

3. **Concrete over generic.** Specify the actual verification action, not the category. "Name the function and condition the change touches" instead of "describe the approach." "Name specific test scenarios for happy paths and failure paths" instead of "add tests."

4. **Session-tracking prompt.** If the schema includes a work phase, ask: "Most schemas include a session-tracking note (work phase) for retrospective analysis. Add one? [Yes/No]" If yes, use this standard guidance: ``Closure record for the retrospective: only what the diff, git log and CI do not already hold. Lines, in this order: `Outcome: success | partial | failure` (on an item with a review phase write `Outcome: implemented, review pending` and end the body with `Review: pending - verdict in <review-note key>`; `success` is reserved for items with no review phase); `Commits: <sha or range>` (one line; never a file list, the commits name their files); `Verified: <command> green at <sha> | not run (<why>)` (one line; never test counts, CI holds them); `Deviations: <what differed from the plan and why> | none`; `Friction: <type: description>, ... | none` (tool errors, round-trips, workarounds, API confusion; a server or plugin defect as `defect: <tool>, <op>, <code>, <message>`); `Observations: <process signal worth a trend>` (omit when none); `Follow-ups: see orchestrator-confirmation` (never per-finding dispositions here). Lines the run tooling adds (`run-wave:` pointer fallback, `**Live-owed**:`) stay as they are. A clean item is five short lines. Target ~300-800 characters; the 2000 maxLength is a backstop, not a goal.``

---

## Step 4 — Write Config

Check if `.taskorchestrator/config.yaml` exists:
- **Exists:** Read it, merge the new schema under `work_item_schemas:`, write back
- **Doesn't exist:** Create `.taskorchestrator/` directory and write the file with the new schema under `work_item_schemas:`

**Preserve all other top-level keys verbatim.** Only the `work_item_schemas:` section may change. Every other top-level key present in the file — `project`, `extensions`, `note_limits`, `traits`, `resources`, `runs`, `decision_classes` and any key not recognized by this skill — must be carried through unchanged. Do not reconstruct the file from a parsed-and-regenerated schema model, since that silently drops blocks this skill doesn't know about; splice the new schema into the existing text (or reproduce every other top-level block exactly as read). Never write `actor_authentication`, `schema_resolution` or a top-level `orchestration:`/`retrospective:`/`actor_attribution:` (see the manage-schemas skill, Step 2); flag one already in the file.

After writing, validate and push with the Step 4 flow of the manage-schemas skill (`config` `validate`, `config` `get`, `config` `push` with `expectedVersion`) when the file has a `project.rootId`. Without one, only the local file changes; a server file (`AGENT_CONFIG_DIR`) is imported at boot, so it needs a restart (stdio: `/mcp` reconnect starts a new process).

---

## Step 5 — Generate Companion Skill (if requested or if from-scratch Q7 said yes)

For template paths, ask via `AskUserQuestion` whether to generate a companion skill before proceeding.

Write to `.claude/skills/<schema-name>/SKILL.md`. Create the directory if it doesn't exist. This is a project-local skill available immediately as `/<schema-name>` — no plugin version bump required.

Use the template in `references/companion-template.md` within this skill folder. Replace all placeholders with values from the schema built above.

---

## Step 6 — Smoke Test

Create a temporary item to confirm the schema loads. A create takes `type`; the `parentId` matters because a depth-0 item has no root config and sees only the server's schemas. Without a `project.rootId`, skip the smoke test unless the type is in the server file and the server has restarted. Add `traits` (an array) only to test a trait the schema uses:

```to-call
{"tool": "items_write", "op": "create", "args": {"title": "Schema smoke test", "type": "<schema-name>", "priority": "low", "parentId": "<project.rootId>"}}
```

A create does not return the schema decoration, so read it back for the new item:

```to-call
{"tool": "items_read", "select": "schema", "args": {"itemId": "<smoke-test-uuid>"}}
```

Check that the notes list the correct keys and roles. A push that has not reached the server shows as a failed create: `data.results[0].error.code` `schema_violation`, whose `detail.availableTypes` lacks the schema. Re-run the Step 4 push of the manage-schemas skill and retry. A read-back showing `configSource: global` means the server's schema of that name won. An item created before a push keeps its pinned schema, so create a new smoke-test item after each push.

Delete the smoke-test item after verification:

```to-call
{"tool": "items_write", "op": "delete", "args": {"id": "<smoke-test-uuid>"}}
```
