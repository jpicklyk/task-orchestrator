---
name: defining-project-terms
description: "Rules for a project's glossary and domain names. Use whenever a name is chosen or changed in a project that has a glossary: a class, type, module, field, config key, file or command; when asked what to call something or which of two words wins; when a GLOSSARY.md is written or edited; and when deciding whether a naming choice needs a decision record. Load it before proposing or applying a name, not after."
user-invocable: false
---

# Defining Project Terms

A glossary keeps people and agents who read only part of a project using its words the same way. Where the project documents its own glossary conventions, they take precedence over this skill.

## When it applies

- **A project with a glossary:** read it before naming anything in the domain (types, files, fields, notes, reports). Use its term and its In code name; never use a word an entry lists under Don't call it, in names, comments, tests, notes or the report. Existing code that still carries one is named in the report and left alone, unless the change already touches that code. If two words in a request point at one concept, use the glossary's word and say which you chose.
- **A concept the glossary lacks:** propose an entry only if it passes Does it earn an entry. Never coin a name silently. The owner approves it in review.
- **A project without a glossary:** do not suggest or create one. The file is created only when the owner agrees a first term that passes that test, in the same change as the code that needs it.

## Instructions-file lines

When a project's first glossary is created, the same change adds these lines to the project's agent instructions file (CLAUDE.md, or AGENTS.md on other hosts), which every session and subagent loads. Adapt the wording; keep every point:

```markdown
## Glossary

Domain terms are defined in [GLOSSARY.md](GLOSSARY.md).
- Use the glossary's term for a concept; never use a word an entry lists under Don't call it.
- Existing code that still carries such a word is named in the report and left alone, unless the change already touches that code.
- When a concept has no entry, propose one only if it passes Does it earn an entry; a plain word needs none. Never coin a name silently.
- Update the glossary in the same commit as the code that adds or renames a concept that earns an entry.
```

## Does it earn an entry

A term gets an entry only if at least one holds:

1. The project uses it differently from its everyday meaning.
2. Two words compete for it.
3. It has already caused confusion.

A word everyone reads the same way gets no entry: a glossary of obvious words buries the few that matter. Hard cases: [testing a term](references/testing-a-term.md).

## Entry format

One heading per term. The meaning is required; the other fields are used only when they say something:

- **Meaning**: what the term is, in terms a newcomer can apply, in as few words as keep it exact.
- **Distinct from**: the nearest neighbour and the line between them.
- **Don't call it**: words that must not be used for this thing. Old names go here after a rename.
- **In code**: the symbol or folder name.
- **Example**: the concrete case that settled the meaning.

A worked entry and the wording rules: [entry shape](references/entry-shape.md).

## Keeping it current

- A change that introduces a concept that earns an entry, or changes one the glossary holds, updates the glossary in the same commit.
- A word with two meanings gets two entries, never one with "also means": [testing a term](references/testing-a-term.md).
- One glossary is the default. Split by area only when one word is correct with different meanings in different areas: [multiple glossaries](references/multiple-glossaries.md).
- Record a decision when a reader without the reasoning would likely undo it: [decision records](references/decision-records.md).
