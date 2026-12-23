---
name: planning-standards
description: "Sets the bar for planning a software change before any code is written: testable acceptance criteria, real alternatives, resolved decisions, non-goals, blast radius, risk flags, test strategy, architecture fit and reuse before build. Use when writing or checking a plan, specification, task scope or bug diagnosis for a code change."
user-invocable: false
---

# Planning Standards

A plan is worth the thinking it forces before code exists: every sentence prevents a mistake or forces a decision. Size it to the change; a small one needs only its goal, its criteria and what it leaves out.

- **Acceptance criteria** are numbered, observable results a stranger could check with a yes or no. They ask for nothing the request does not.
- **Open choices** are settled before work starts, or the plan is cut at the point where a measurement settles them. State the assumptions, and what must not change.
- **Non-goals:** what a reader would expect and will not get.
- **One real alternative** and the trade-off that rejected it, when the change has one.
- **What the change reaches:** search for everything that uses, tests, lists or documents what changes, and name each hit. "Nothing else uses it" names its search.
- **Risks:** the one or two concrete failures most likely to happen.
- **A bug** gets its reproduction, its shown cause, every other place with the same cause, and the test that fails before the fix.
- A claim about what the code does names the file and line that prove it.
