### Breaking Changes

- **Plugin: the skills `implementation-standards` and `self-review` are gone.** A project whose config still lists one of them in a seat's `skills:` must take the name out: the skill gate refuses that seat's first edit when a skill it lists is not installed.

### Changed

- **Plugin: Builders load no engineering skills in the software delivery templates.** The implementer seats of `software-delivery-engineering` bind no method skill, and the implementation note no longer asks for a self-review line. The reviewer seats keep their skills. An existing project keeps its own config until it applies the template again.
- **Plugin: Work that has to be built in order is planned as one story.** `breakdown` and `decomposing-work` no longer divide a new application into a chain of stories. It is still split when it is too big for one builder or a part needs its own review, and acceptance criteria cite the request instead of restating or extending it.
- **Plugin: Builders never break working code to watch a test fail.** The bundled rule `seat-conduct` says so; a bug fix still starts from a failing test.
- **Plugin: `test-authoring` and `designing-modules` load only when they are named.** Their descriptions no longer invite every builder to load them. A project that binds one to a seat still gets it.
- **Plugin: Shorter review, planning and writing skills.** `review-method`, `feature-review`, `planning-standards`, `writing-documentation` and `writing-pull-requests` keep the instructions that changed results in their evals; the reference files of `review-method` and `planning-standards` are gone.
- **Plugin: Acceptance criteria carry a worked example for each calculation.** The planner works small numbers through the request's own words, choosing inputs where another plausible reading would give a different result.
- **Plugin: Builders bound every test run.** The bundled rule `seat-conduct` asks for a time limit on each run, and a speed requirement is measured once.
- **Plugin: An assumption that changes what users get is shown before the build.** `shape` puts it apart from the rest of the plan, with the other reading and an example where the two differ, and a planner seat reports it to the orchestrator.
- **Plugin: The review is no longer limited by the plan.** The reviewer judges the finished work against what the user asked for and what was learned while building. Work that follows a wrong plan is a finding, and a sound departure from the plan is not. The goal note now starts with the request in the user's own words.
