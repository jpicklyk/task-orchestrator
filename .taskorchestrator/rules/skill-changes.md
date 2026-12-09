# skill-changes

When the change creates or modifies a skill (a `SKILL.md` or a file it loads):

- The builder writes it with the `anthropic-skills:skill-creator` skill.
- The reviewer audits each changed skill with the same skill and records what it finds as review findings.

When the session does not list that skill, say so in the note you write.
