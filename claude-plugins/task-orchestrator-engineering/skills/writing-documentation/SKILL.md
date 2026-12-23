---
name: writing-documentation
description: "What a document holds and what it leaves to the code. Use whenever a README, an architecture or contributor guide, user documentation, a docs page or an agent instruction file (CLAUDE.md, AGENTS.md) is written, rewritten, trimmed, updated or fixed, including when a code change leaves a document out of date (update the docs, fix the README), and before opening a pull request whose change a document describes."
user-invocable: false
---

# Writing Documentation

The project's own conventions for documents take precedence.

- Keep what the code cannot say: why, invariants, traps, how to run and verify, a user's tasks, and a coarse map of modules by name.
- Cut what a reader with the code and a search finds in a minute: a file-by-file tour, a list of functions, an overview of the tree in an agent file.
- Never copy a count, default, limit, version or inventory: point at the file or symbol that defines it.
- When a section's subject is gone, delete the section and add no note that it was removed. History belongs in the changelog.
