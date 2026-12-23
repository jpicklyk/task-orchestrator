### Changed

- **Plugin: Builders load no engineering skills in the software delivery templates.** The implementer seats of `software-delivery-engineering` bind no method skill, and the implementation note no longer asks for a self-review line. The reviewer seats keep their skills. An existing project keeps its own config until it applies the template again.
- **Plugin: Work that has to be built in order is planned as one story.** `breakdown` and `decomposing-work` no longer divide a new application into a chain of stories, and acceptance criteria cite the request instead of restating or extending it.
- **Plugin: Builders never break working code to watch a test fail.** The bundled rule `seat-conduct` says so; a bug fix still starts from a failing test.
