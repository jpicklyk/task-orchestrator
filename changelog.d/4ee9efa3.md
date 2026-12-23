### Changed

- **Plugin: Builders load no engineering skills in the software delivery templates.** The implementer seats of `software-delivery-engineering` bind no method skill, and the implementation note no longer asks for a self-review line. The reviewer seats keep their skills. An existing project keeps its own config until it applies the template again.
- **Plugin: Work that has to be built in order is planned as one story.** `breakdown` and `decomposing-work` no longer divide a new application into a chain of stories, and acceptance criteria cite the request instead of restating or extending it.
- **Plugin: Builders never break working code to watch a test fail.** The bundled rule `seat-conduct` says so; a bug fix still starts from a failing test.
- **Plugin: `implementation-standards`, `self-review`, `test-authoring` and `designing-modules` load only when they are named.** Their descriptions no longer invite every builder to load them. A project that binds one to a seat still gets it.
- **Plugin: Shorter review, planning and writing skills.** `review-method`, `feature-review`, `planning-standards`, `writing-documentation` and `writing-pull-requests` keep the instructions that changed results in their evals; the reference files of `review-method` and `planning-standards` are gone.
- **Plugin: Acceptance criteria carry a worked example for each calculation.** The planner works small numbers through the request's own words, choosing inputs where another plausible reading would give a different result.
- **Plugin: Builders check a calculation against a second, simple version of it and bound every test run.** Both are new lines in the bundled rule `seat-conduct`: expected results come from the request and not from the code, and each run gets a time limit.
