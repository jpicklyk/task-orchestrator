### Plugin

- **Added: run-wave's post-run runs through the `step` helper.** The user session, a tier 2 orchestrator and a Code Mode orchestrator call `step` and carry out each batch it returns, instead of following the order of `references/post-run.md`; the file keeps what each step does, and each judgement `step` asks for lives in its own method file under `references/methods/`. Code Mode gains a recipe, R12, that runs a batch loop with no token entering the model's context.
