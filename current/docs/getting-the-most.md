# Getting the Most out of Task Orchestrator

The choices that are yours to make when you use Task Orchestrator (TO) with the Claude Code plugin. To install it,
start with the [Quick Start](quick-start.md); how the workflow runs is in the
[Field Guide](https://jpicklyk.github.io/task-orchestrator/field-guide/).

## Decide whether the job needs it

For a small, clear job that you can finish in one sitting, plain Claude Code is faster and can be just as correct.
TO adds time to every piece of work, and it shows most on small ones.

TO is for larger work, work that continues across sessions or changes later, and work where you need to trace why
something was decided. That is what it is built for, not a gain we have measured against plain Claude Code.

## Write the brief well

A rule that can be read two ways can be built the wrong way, with tests that agree with the mistake. For each such
rule, give a worked example with real values, and say what is out of scope.

| Vague | Clear |
|---|---|
| "Show the balance on the day of a change." | "Show the balance at the start of that day. A payment of 10 made on 3 May first shows in the balance for 4 May." |

## Read the plan's assumptions

Before you agree to a plan, read what it assumed where your brief was silent or unclear, and ask for that list if the
plan has none. This is where a few minutes of your time count most: a misreading caught here costs a sentence to fix,
and one caught after the build can cost a rebuild.

## Expect the plan to change

A plan is the best understanding at the start. Building teaches you and the agents things that change it. When that
happens, ask for the items and their acceptance criteria to be updated (`/task-orchestrator:shape`), so that later
work does not follow the old version.

## Split less

Each split adds a handover, and the agent that takes over has to learn the work again. When TO proposes how to divide
the work, you can ask for fewer pieces before you agree.

- Keep work that has to happen in order with one builder.
- Split when parts can be built in parallel, when one part is risky enough to need its own check, or when the whole is
  too large for one builder.

## Choose the builder model by risk

Use Opus to build calculations and rules that are easy to misread. Sonnet is a sound choice for routine work when Opus
plans and reviews it, so run your own session, where planning usually happens, on Opus too. A builder follows the
plan, so a stronger one does not replace reading the assumptions.

The software delivery template builds with Sonnet and reviews with Opus. To change that, ask
`/task-orchestrator:tune`.

## Keep your skills and rules lean

Write down what the model cannot know: your conventions, your commands, your domain and the traps in your codebase.
Leave out general advice on how to write code or tests. It takes time and tokens on every run, and in our own trials
it did not produce better results.

## Keep the independent review, and do not limit it to the plan

A reviewer that did not build the work can find bugs that the builder's own tests miss. Keep a review on any work
whose failure would matter to you.

A final review should not stop at "it matches the plan". Ask it to judge the result against what you need now, with
what was learned during the build, including problems the plan never mentioned.

A required note shows that a step was recorded, not that the work is good.
