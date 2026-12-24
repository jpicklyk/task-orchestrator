# Getting the Most out of Task Orchestrator

The choices that are yours to make when you use Task Orchestrator (TO) with the Claude Code plugin. To install it,
start with the [Quick Start](quick-start.md); how the workflow runs is in the [Field
Guide](https://jpicklyk.github.io/task-orchestrator/field-guide/).

## Decide whether the job needs it

For a job with a clear brief that you can finish in one sitting, plain Claude Code is usually the better choice, even
when the job is a whole small application. TO adds planning, records and review, so it takes much longer. In our own
trials its result passed no more tests than plain Claude Code running on Opus, though its reviews did find real bugs
the tests missed.

Size alone is not the reason to use TO. Use it for work that continues across sessions or changes later, work divided
between agents, work where you need to trace why something was decided, and work that must have a recorded review.
That is what it is built for, not a gain we have measured against plain Claude Code.

## Write the brief well

The plan, its acceptance criteria and any review all start from what you wrote. A rule that can be read two ways can
be built the wrong way, with tests that agree with the mistake. For each such rule, give a worked example with real
values, and say what is out of scope.

| Vague | Clear |
|---|---|
| "Show the balance on the day of a change." | "Show the balance at the start of that day. A payment of 10 made on 3 May first shows in the balance for 4 May." |

## Read the plan's assumptions

Before you agree to a plan, read what it assumed where your words were silent or could be read two ways. Where an
assumption would change what you get, ask for both readings with an example, and ask for the list if a plan shows
none. A few minutes here are well spent: a misreading caught now costs a sentence to fix, and one caught after the
build costs a fix and another check, or a rebuild.

## Expect the plan to change

A plan is the best understanding at the start. Building teaches you and the agents things that change it. When that
happens, ask for the items and their acceptance criteria to be updated (`/task-orchestrator:shape`), so that later
work does not follow the old version.

## Use fewer, larger items

Each extra item adds a handover, and the agent that takes over has to learn the work again. When TO proposes its
breakdown, you can ask for fewer items before you agree.

- Keep work whose parts build on each other as one item, so that one agent builds it. Divide it only when the first
  part has to be released and watched, when its result decides the rest, or when your project sets a size limit.
- Use separate items for parts that need nothing from each other, when they can be built in parallel, one is risky
  enough to need its own check, or together they are too large for one agent.

## Choose the building model by risk

Use Opus for the agent that builds (the implementer) when the work has calculations or rules that are easy to misread.
Sonnet is a sound choice for routine work when Opus plans and reviews it, so run your own session, where planning
usually happens, on Opus too. An implementer follows the plan, so a stronger model does not replace reading the
assumptions.

The software delivery template builds with Sonnet and reviews with Opus. It sets the model per item type, so changing
it there changes every item of that type. To use Opus only for risky work, ask `/task-orchestrator:tune` for a way to
mark those items.

## Keep your skills and rules lean

Write down what the model cannot know: your conventions, your commands, your domain and the traps in your codebase.
Leave out general advice on how to write code or tests. It takes time and tokens on every run, and in our own trials
implementers did about as well without it. If your setup lists engineering method skills for the implementer, you can
ask `/task-orchestrator:tune` to remove them.

## Keep the independent review

A reviewer that did not build the work can find bugs that the implementer's own tests miss. Not every change gets one:
a bug fix or a small change can finish without. When a change handles money, can lose data or controls access, or when
later parts build on it, ask for a separate agent to review it, or ask `/task-orchestrator:tune` to add a review.

Do not let the review stop at the plan. Before it starts, have what changed during the build recorded on the items.
Then ask for the work to be judged against what you asked for and what was learned while building: following a plan
that turned out wrong is a finding, and a sound, recorded departure from it is not.

A required note shows that a step was recorded, not that the work is good.
